import 'any-observable/register/zen';

import * as Sentry from '@sentry/node';
import { v4 as uuid } from 'uuid';

import { setupContext } from './context';
import {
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
import { HTTPClientError } from './io/httpClient';
import checkForUpdates from './lib/checkForUpdates';
import checkNodeVersion from './lib/checkNodeVersion';
import checkPackageJson from './lib/checkPackageJson';
import { isE2EBuild } from './lib/e2eUtils';
import { emailHash } from './lib/emailHash';
import getCommitAndBranch from './lib/getCommitAndBranch';
import getEnvironment from './lib/getEnvironment';
import getOptions, { DEFAULT_DIAGNOSTICS_FILE, getPartialOptions } from './lib/getOptions';
import getRunOutput, { Output } from './lib/getRunOutput';
import { createLogger } from './lib/log';
import matchesBranch from './lib/matchesBranch';
import parseArguments from './lib/parseArguments';
import { getPatchBuildRestorePoint } from './lib/patchBuildRestorePoint';
import { readNearestPackageJson } from './lib/readNearestPackageJson';
import { exitCodes, setExitCode, TaskFailure } from './lib/setExitCode';
import { getTaskTitle } from './lib/tasks';
import { uploadMetadataFiles } from './lib/uploadMetadataFiles';
import { getSecrets, rewriteErrorMessage } from './lib/utilities';
import {
  removeChromaticDiagnostics,
  writeChromaticDiagnostics,
} from './lib/writeChromaticDiagnostics';
import { intro as clackIntro } from './renderer';
import { runSteps } from './renderer/steps';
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
import { CloneDepth, CloneFilter, Context, Flags, Options, PublicContext } from './types';
import buildCanceled from './ui/messages/errors/buildCanceled';
import fatalError from './ui/messages/errors/fatalError';
import fetchError from './ui/messages/errors/fetchError';
import graphqlError from './ui/messages/errors/graphqlError';
import missingStories from './ui/messages/errors/missingStories';
import noPackageJson from './ui/messages/errors/noPackageJson';
import runtimeError from './ui/messages/errors/runtimeError';
import taskError from './ui/messages/errors/taskError';
import intro from './ui/messages/info/intro';
import skipNoProjectToken from './ui/messages/warnings/skipNoProjectToken';

// Make keys of `T` outside of `R` optional.
type AtLeast<T, R extends keyof T> = Partial<T> & Pick<T, R>;

export type { Configuration, PublicContext as Context, Flags, Options, TaskName } from './types';

export type InitialContext = Omit<
  AtLeast<
    PublicContext,
    | 'argv'
    | 'flags'
    | 'help'
    | 'pkg'
    | 'extraOptions'
    | 'packagePath'
    | 'packageJson'
    | 'env'
    | 'log'
    | 'sessionId'
  >,
  'options' | 'runtime'
>;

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

  checkNodeVersion(log, config.pkg.engines?.node);

  const packageInfo = await readNearestPackageJson();
  if (!packageInfo) {
    log.error(noPackageJson());
    process.exit(253);
  }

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
 * Entry point for testing only (typically invoked via `run` above)
 *
 * @param initialContext The context set when executing the CLI.
 *
 * @returns A promise that resolves when all steps are completed.
 */
// TODO: refactor this function
// eslint-disable-next-line complexity, max-statements
export async function runAll(initialContext: InitialContext) {
  const onError = (err: Error | Error[]) => {
    initialContext.log.info('');
    initialContext.log.error(fatalError(initialContext, [err].flat()));
    initialContext.extraOptions?.experimental_onTaskError?.(initialContext, {
      formattedError: fatalError(initialContext, [err].flat()),
      originalError: err,
    });
    setExitCode(initialContext, exitCodes.INVALID_OPTIONS, true);
  };

  let ctx: Context;
  try {
    initialContext = await setupContext(
      initialContext,
      initialContext.extraOptions?.configFile || initialContext.flags.configFile
    );

    const partialOptions = getPartialOptions(initialContext);
    if (partialOptions.interactive) {
      clackIntro(initialContext);
      initialContext.log.file(intro(initialContext)); // noop if file logging not enabled
    } else {
      initialContext.log.info(intro(initialContext));
    }

    if (await shouldSkipWithoutProjectToken(initialContext, partialOptions)) {
      initialContext.log.warn(skipNoProjectToken());
      setExitCode(initialContext, exitCodes.OK);
      return;
    }

    ctx = initialContext as Context;
    ctx.options = getOptions(ctx, partialOptions);
    ctx.runtime = { forceRebuild: ctx.options.forceRebuild };
    ctx.repository = openRepository({
      log: ctx.log,
      timeout: GitTimeout.fromOptions(ctx.options),
    });
    ctx.log.setSecrets(getSecrets(ctx));
    ctx.log.setLogFile(ctx.options.logFile);

    setExitCode(ctx, exitCodes.OK);
  } catch (err) {
    return onError(err);
  }

  // Run these in parallel; neither should ever reject
  await Promise.all([runBuild(ctx), checkForUpdates(ctx)]).catch((error) => {
    Sentry.captureException(error);
    onError(error);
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
 * Decide whether to upload metadata files. An explicit --upload-metadata /
 * --no-upload-metadata always wins. Otherwise we default to uploading when
 * TurboSnap was enabled.
 *
 * @param ctx The context set when executing the CLI.
 *
 * @returns True if metadata files should be uploaded.
 */
export function shouldUploadMetadata(ctx: PublicContext): boolean {
  // Don't upload if we don't have a valid URL to S3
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

  if (!matchesBranch(branch, partialOptions.skip)) {
    return false;
  }

  return true;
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

// TODO: refactor this function (remove max-lines from file when we do)
// eslint-disable-next-line complexity, max-statements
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
      Sentry.captureException(err);
      const task = { title: getTaskTitle(ctx) };
      // For HTTP status errors, keep a nonzero exit code a step already set and let the abort handler run
      if (
        err instanceof HTTPClientError &&
        !ctx.exitCode &&
        !ctx.options.experimental_abortSignal?.aborted
      ) {
        setExitCode(ctx, exitCodes.FETCH_ERROR);
        throw rewriteErrorMessage(
          err,
          fetchError(task, { response: err.response, statusCode: err.response.status })
        );
      }
      if (err.code === 'ECONNREFUSED') {
        setExitCode(ctx, exitCodes.FETCH_ERROR);
        throw rewriteErrorMessage(err, fetchError(task, err));
      }
      if (err.name === 'GraphQLError') {
        setExitCode(ctx, exitCodes.GRAPHQL_ERROR);
        throw rewriteErrorMessage(err, graphqlError(task, err));
      }
      if (err.message.startsWith('Cannot run a build with no stories')) {
        setExitCode(ctx, exitCodes.BUILD_NO_STORIES);
        throw rewriteErrorMessage(err, missingStories(ctx));
      }
      if (ctx.options.experimental_abortSignal?.aborted) {
        setExitCode(ctx, exitCodes.BUILD_WAS_CANCELED, true);
        throw rewriteErrorMessage(err, buildCanceled());
      }
      throw rewriteErrorMessage(err, taskError(task, err));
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
          Sentry.captureException(restoreError);
          ctx.log.error(
            `Failed to restore your workspace to its original branch: ${restoreError.message}`
          );
        }
      }

      // Handle potential runtime errors from JSDOM
      const { runtimeErrors, runtimeWarnings } = ctx;
      if (
        (runtimeErrors && runtimeErrors.length > 0) ||
        (runtimeWarnings && runtimeWarnings.length > 0)
      ) {
        ctx.log.info('');
        ctx.log.error(runtimeError(ctx));
      }

      ctx.log.flush();

      try {
        await ctx.analytics?.shutdown();
      } catch (error) {
        // Analytics shutdown should never crash the CLI, but we want to know about it
        Sentry.captureException(error);
      }
    }
  } catch (error) {
    // Set the fallback before formatting, so the debug block shows the code the process exits with.
    // A TaskFailure thrown outside `runTask` brings its own exit code.
    if (!ctx.exitCode) {
      setExitCode(ctx, error instanceof TaskFailure ? error.exitCode : exitCodes.UNKNOWN_ERROR);
    }
    const formattedError = fatalError(ctx, error);

    ctx.options.experimental_onTaskError?.(ctx, {
      formattedError,
      originalError: error,
    });

    if (!ctx.userError) {
      ctx.log.info('');
      ctx.log.error(formattedError);
    }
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
  // Outside a repository, the first command to fail is `git rev-parse --abbrev-ref HEAD`, the last
  // way `branch` tries, so it names that command.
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
