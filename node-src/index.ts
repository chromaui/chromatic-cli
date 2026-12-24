import 'any-observable/register/zen';

import { v4 as uuid } from 'uuid';

import { setupContext } from './context';
import {
  endRunWithoutPackageJson,
  presentBuildFailure,
  recordBuildOutcome,
  reportToSentry,
  settleBuildFailure,
  settleOptionsFailure,
} from './failure';
import {
  assertRepository,
  DEFAULT_GIT_TIMEOUT_SECONDS,
  getBranch,
  getCloneDepth,
  getCloneFilter,
  getCommit,
  getRepositoryRoot,
  getSlug,
  getUncommittedHash,
  getUserEmail,
  GitTimeout,
  openRepository,
} from './git';
import checkForUpdates from './lib/checkForUpdates';
import checkNodeVersion from './lib/checkNodeVersion';
import checkPackageJson from './lib/checkPackageJson';
import { isE2EBuild } from './lib/e2eUtils';
import { emailHash } from './lib/emailHash';
import getCommitAndBranch from './lib/getCommitAndBranch';
import getEnvironment from './lib/getEnvironment';
import getRunOutput, { Output } from './lib/getRunOutput';
import { createLogger } from './lib/log';
import parseArguments from './lib/parseArguments';
import { getPatchBuildRestorePoint } from './lib/patchBuildRestorePoint';
import { readNearestPackageJson } from './lib/readNearestPackageJson';
import { uploadMetadataFiles } from './lib/uploadMetadataFiles';
import { getSecrets } from './lib/utilities';
import {
  removeChromaticDiagnostics,
  writeChromaticDiagnostics,
} from './lib/writeChromaticDiagnostics';
import {
  decideBranchOptions,
  DEFAULT_DIAGNOSTICS_FILE,
  requireProjectToken,
  resolveOptions,
} from './options';
import { intro as clackIntro } from './renderer';
import { runSteps } from './renderer/steps';
import { withBuildScriptName } from './storybook';
import { authStep } from './tasks/auth';
import { buildStep } from './tasks/build';
import { gitInfoStep } from './tasks/gitInfo';
import { initializeStep } from './tasks/initialize';
import { prepareStep } from './tasks/prepare';
import { prepareWorkspaceStep } from './tasks/prepareWorkspace';
import { reportStep } from './tasks/report';
import { runRestoreWorkspace } from './tasks/restoreWorkspace';
import { snapshotStep } from './tasks/snapshot';
import { storybookInfoStep } from './tasks/storybookInfo';
import { uploadStep } from './tasks/upload';
import { verifyStep } from './tasks/verify';
import {
  CloneDepth,
  CloneFilter,
  Context,
  Flags,
  InitialContext,
  Options,
  PublicContext,
} from './types';
import intro from './ui/messages/info/intro';
import skipNoProjectToken from './ui/messages/warnings/skipNoProjectToken';

export type {
  Configuration,
  PublicContext as Context,
  Flags,
  InitialContext,
  Options,
  TaskName,
} from './types';

/**
 * Entry point for the CLI, GitHub Action, and Node API
 *
 * @param args The arguments set by the environment in which the CLI is running (CLI, GitHub Action,
 * or Node API)
 * @param args.argv The list of arguments passed.
 * @param args.flags Any flags that were passed.
 * @param args.options Any options that were passed.
 *
 * @returns An object with details from the result of the new build.
 */
export async function run({
  argv = [],
  flags,
  options: extraOptions,
}: {
  argv?: string[];
  flags?: Flags;
  options?: Partial<Options>;
}): Promise<Partial<Output>> {
  const config = {
    ...parseArguments(argv),
    ...(flags && { flags }),
    ...(extraOptions && { extraOptions }),
  };
  const {
    sessionId = uuid(),
    env: environment = getEnvironment(),
    log = createLogger(config.flags, config.extraOptions),
  } = extraOptions || {};

  checkNodeVersion(log, config.pkg.engines.node);

  const packageInfo = await readNearestPackageJson();
  if (!packageInfo) return endRunWithoutPackageJson(log);

  const { path: packagePath, packageJson } = packageInfo;
  const ctx: InitialContext = {
    ...config,
    packagePath,
    packageJson,
    env: environment,
    log,
    sessionId,
  };

  await runAll(ctx);

  return getRunOutput(ctx);
}

/**
 * Run the build for a context the caller prepared. `run` calls it after reading package.json; it is
 * also exported from `chromatic/node`, which tests use to pass a context directly.
 *
 * @param initialContext The context set when executing the CLI.
 *
 * @returns A promise that resolves when the run ends, also when a step failed. It rejects when
 * `experimental_onTaskError` throws while an options failure is settled, which also follows a build
 * failure whose `experimental_onTaskError` threw.
 */
export async function runAll(initialContext: InitialContext) {
  const ctx = await startRun(initialContext);
  if (!ctx) return;

  // Run these in parallel. Only an experimental_onTaskError that throws rejects them, which then
  // settles as an options failure and calls it again (CAP-6324).
  await Promise.all([runBuild(ctx), checkForUpdates(ctx)]).catch((error) => {
    reportToSentry(error);
    settleOptionsFailure(initialContext, error);
  });

  if (shouldWriteDiagnosticsFile(ctx)) {
    // Ensure we set the diagnostic file output location (in the case of `uploadMetadata` but no
    // diagnostic file was set)
    ctx.options.diagnosticsFile ??= DEFAULT_DIAGNOSTICS_FILE;
    await writeChromaticDiagnostics(ctx);
  }

  if (shouldUploadMetadata(ctx)) {
    if (ctx.options.uploadMetadata === undefined && isTurboSnapEnabled(ctx)) {
      ctx.log.info('Uploading metadata files automatically because TurboSnap was enabled');
    }
    await uploadMetadataFiles(ctx);
  }

  cleanupTemporaryFiles(ctx);

  if (!isE2EBuild(ctx.options) && [0, 1].includes(ctx.exitCode)) {
    await checkPackageJson(ctx);
  }
}

/**
 * Read the config file and options, print the intro, and open the repository the build runs in.
 *
 * @param initialContext The context set when executing the CLI. It becomes the run's `Context`.
 *
 * @returns The run's context, or undefined when the run ends here: it was skipped without a project
 * token, or its options failed, which this settles.
 */
async function startRun(initialContext: InitialContext): Promise<Context | undefined> {
  try {
    initialContext = await setupContext(
      initialContext,
      initialContext.extraOptions?.configFile || initialContext.flags.configFile
    );

    const { argv, flags, configuration, env: environment, log } = initialContext;
    const overrides = initialContext.extraOptions;
    const input = { argv, flags, configuration, env: environment, overrides, log };
    const { options: partialOptions } = resolveOptions(input);
    printIntro(initialContext, partialOptions);

    if (await shouldSkipWithoutProjectToken(initialContext, partialOptions)) {
      initialContext.log.warn(skipNoProjectToken());
      recordBuildOutcome(initialContext, 'OK');
      return;
    }

    requireProjectToken(partialOptions);
    const ctx = initialContext as Context;
    ctx.options = withBuildScriptName(ctx, partialOptions);
    ctx.runtime = { forceRebuild: ctx.options.forceRebuild };
    const gitTimeout = GitTimeout.fromOptions(ctx.options);
    ctx.repository = openRepository({ log: ctx.log, timeout: gitTimeout });
    if (gitTimeout !== GitTimeout.default()) {
      ctx.log.debug(
        `git timeout was set to ${gitTimeout / 1000}, which is different than the default ${DEFAULT_GIT_TIMEOUT_SECONDS} seconds`
      );
    }
    ctx.log.setSecrets(getSecrets(ctx));
    ctx.log.setLogFile(ctx.options.logFile);

    recordBuildOutcome(ctx, 'OK');
    return ctx;
  } catch (err) {
    settleOptionsFailure(initialContext, err);
    return;
  }
}

function printIntro(ctx: InitialContext, partialOptions: Partial<Options>) {
  if (partialOptions.interactive) {
    clackIntro(ctx);
    ctx.log.file(intro(ctx)); // noop if file logging not enabled
  } else {
    ctx.log.info(intro(ctx));
  }
}

/**
 * Remove the log and diagnostics files we wrote during the run, unless they were explicitly
 * configured (or persisted via --debug). This avoids leaving behind files we only created to
 * upload as metadata.
 *
 * @param ctx The context set when executing the CLI.
 */
function cleanupTemporaryFiles(ctx: Context) {
  if (ctx.options.logFile && !ctx.options.persistLogFile) {
    ctx.log.removeLogFile();
  }
  if (ctx.options.diagnosticsFile && !ctx.options.persistDiagnosticsFile) {
    removeChromaticDiagnostics(ctx);
  }
}

function shouldWriteDiagnosticsFile(ctx: Context): boolean {
  return !!ctx.options.diagnosticsFile || shouldUploadMetadata(ctx);
}

/**
 * Decide whether to upload metadata files: never for a build without a Storybook URL, then as
 * --upload-metadata or --no-upload-metadata says, and otherwise when TurboSnap was enabled.
 *
 * @param ctx The context set when executing the CLI.
 *
 * @returns True if metadata files should be uploaded.
 */
export function shouldUploadMetadata(ctx: PublicContext): boolean {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- The public Context types build as always set, but a run that fails before it announces a build has none.
  if (!ctx.build?.storybookUrl) {
    return false;
  }

  return ctx.options.uploadMetadata ?? isTurboSnapEnabled(ctx);
}

function isTurboSnapEnabled(ctx: PublicContext): boolean {
  return !!ctx.turboSnap;
}

async function shouldSkipWithoutProjectToken(
  ctx: InitialContext,
  partialOptions: Partial<Options>
) {
  if (!partialOptions.skip) {
    return false;
  }

  const hasProjectCredentials =
    !!partialOptions.projectToken || !!(partialOptions.projectId && partialOptions.userToken);
  if (hasProjectCredentials) {
    return false;
  }

  const branch = await getBranchForSkip(ctx, partialOptions);
  if (!branch) {
    return false;
  }

  return decideBranchOptions(partialOptions, branch).skip;
}

async function getBranchForSkip(ctx: InitialContext, partialOptions: Partial<Options>) {
  try {
    const repository = openRepository({
      log: ctx.log,
      timeout: GitTimeout.fromOptions(partialOptions),
    });
    const { branch } = await getCommitAndBranch(
      { log: ctx.log, repository },
      {
        branchName: partialOptions.branchName,
        patchBaseRef: partialOptions.patchBaseRef,
        ci: partialOptions.fromCI,
      }
    );

    return branch;
  } catch (err) {
    ctx.log.debug('Failed to determine branch while handling --skip without a project token', err);
    return false;
  }
}

async function runBuild(ctx: Context) {
  try {
    try {
      if (ctx.options.interactive) {
        // Hold log messages until the pipeline finishes; the `finally` below flushes them.
        ctx.log.queue();
      }
      await runSteps(ctx, [
        prepareWorkspaceStep,
        authStep,
        gitInfoStep,
        storybookInfoStep,
        initializeStep,
        buildStep,
        prepareStep,
        uploadStep,
        verifyStep,
        snapshotStep,
        reportStep,
      ]);
      ctx.log.debug('Tasks completed');
    } catch (err) {
      // Here, so Sentry groups a failure that isn't an `Error` by this stack, as it always has.
      reportToSentry(err);
      throw settleBuildFailure(ctx, err);
    } finally {
      const restorePoint = getPatchBuildRestorePoint(ctx);
      if (restorePoint) {
        try {
          // Always restore the original branch, even if the pipeline above failed partway
          // through or set ctx.skip — called directly rather than through the render pipeline so
          // it can't itself be short-circuited by ctx.skip.
          await runRestoreWorkspace(ctx, restorePoint);
        } catch (restoreError) {
          // Never let a restore failure mask the original pipeline error, but the user does need
          // to know their workspace may still be checked out on the merge base commit.
          reportToSentry(restoreError);
          ctx.log.error(
            `Failed to restore your workspace to its original branch: ${restoreError.message}`
          );
        }
      }

      ctx.log.flush();

      try {
        await ctx.analytics?.shutdown();
      } catch (error) {
        // Analytics shutdown should never crash the CLI, but we want to know about it
        reportToSentry(error);
      }
    }
  } catch (error) {
    presentBuildFailure(ctx, error);
  }
}

export interface GitInfo {
  slug: string;
  branch: string;
  commit: string;
  committedAt: number;
  committerEmail: string;
  committerName: string;
  uncommittedHash: string;
  userEmail: string;
  userEmailHash: string;
  repositoryRootDir: string;
  // TODO: On the next major release, make this optional, and have `getGitInfo` resolve with it
  // undefined when git can't tell whether the clone is shallow, as the build already does.
  cloneDepth: CloneDepth;
  cloneFilter: CloneFilter;
}

/**
 * Parse git information from the local repository.
 *
 * Although this function may not be used directly in this project, it can be used externally (such
 * as https://github.com/chromaui/addon-visual-tests).
 *
 * @param deps The context set when executing the CLI. Its `options.gitTimeout` (milliseconds), when
 * set, applies to every git command.
 *
 * @returns Any git information we were able to gather.
 */
export async function getGitInfo(
  deps: Pick<Context, 'log'> & { options?: { gitTimeout?: number } }
): Promise<GitInfo> {
  // Callers of this public API may pass only a logger; git then runs with the default timeout.
  const repository = openRepository({
    log: deps.log,
    timeout: GitTimeout.fromPublicOptions(deps.options),
  });
  await assertRepository(repository);
  const slug = (await getSlug(repository)) ?? '';
  const branch = await getBranch(repository);
  const commit = await getCommit(repository);
  const userEmail = (await getUserEmail(repository)) || '';
  const rootPath = await getRepositoryRoot(repository);
  const uncommittedHash = (await getUncommittedHash(repository)) ?? '';
  const cloneDepth = await getCloneDepth(repository);
  // `GitInfo.cloneDepth` promises a value until the next major release, so this still rejects.
  if (!cloneDepth) {
    throw new Error('Failed to detect clone depth with `git rev-parse --is-shallow-repository`');
  }
  const cloneFilter = await getCloneFilter(repository);

  const [ownerName, repoName, ...rest] = slug ? slug.split('/') : [];
  const isValidSlug = !!ownerName && !!repoName && rest.length === 0;

  return {
    slug: isValidSlug ? slug : '',
    branch,
    ...commit,
    uncommittedHash,
    userEmail,
    userEmailHash: emailHash(userEmail),
    repositoryRootDir: rootPath,
    cloneDepth,
    cloneFilter,
  };
}

export { getConfiguration } from './lib/getConfiguration';
export { createLogger } from './lib/log';
export { type Logger } from './lib/log';
export { share, type ShareOptions, type ShareOutput } from './share';
