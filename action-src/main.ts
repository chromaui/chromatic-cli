import '../node-src/errorMonitoring';

import { error, getInput, getMultilineInput, setFailed, setOutput, warning } from '@actions/core';
import { context } from '@actions/github';
import * as Sentry from '@sentry/node';
import { execFileSync } from 'child_process';
import path from 'path';

import { run as runNode } from '../node-src';
import { allowPnpRuntime } from '../node-src/lib/installedPackages';

const maybe = (a: string | string[], b: any = undefined) => {
  if (!a) {
    return b;
  }

  if (Array.isArray(a)) {
    return a;
  }

  try {
    return JSON.parse(a);
  } catch {
    return a;
  }
};

const getCurrentBranch = (cwd: string) => {
  try {
    // Fails on a detached HEAD. Unlike `git branch --show-current`, works before Git 2.22.
    // `--short` would print `heads/<branch>` when a tag has the same name, so strip the prefix.
    const reference = execFileSync('git', ['symbolic-ref', '--quiet', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return reference.trim().replace(/^refs\/heads\//, '');
  } catch {
    return undefined;
  }
};

// TODO: refactor this function
// eslint-disable-next-line complexity
const getBuildInfo = (event: typeof context, workingDirectory: string) => {
  switch (event.eventName) {
    case 'pull_request':
    case 'pull_request_review':
    case 'pull_request_target': {
      const { head } = (event.payload.pull_request as any) || {};
      return {
        sha: head.sha,
        branch: head.ref,
        slug: head.repo.full_name,
        mergeCommit: event.sha,
      };
    }
    case 'push': {
      const { after, ref, repository } = event.payload;
      if (ref) {
        return {
          sha: after,
          branch: ref.replace('refs/heads/', ''),
          slug: repository?.full_name,
        };
      }

      // nektos/act sends an empty push payload unless given an event file. Use the checkout's
      // branch rather than act's GITHUB_REF, which guesses `master` on a commit no branch points
      // to, and the GITHUB_SHA and GITHUB_REPOSITORY act sets from the checkout.
      const sha = after || event.sha;
      const branch = getCurrentBranch(workingDirectory);
      const slug = repository?.full_name || process.env.GITHUB_REPOSITORY;
      if (!sha || !branch || !slug) {
        setFailed(
          `This push event has no ref, and the Action couldn't work out the build's commit, branch, or repository (commit: ${sha || 'missing'}, branch: ${branch || 'missing'}, repository: ${slug || 'missing'}). The branch comes from git in ${workingDirectory}. If you run the Action outside GitHub, such as with act, check out a branch there with git installed, or pass an event file with ref, after, and repository.`
        );
        return;
      }
      return { sha, branch, slug };
    }
    case 'workflow_run': {
      const { repository } = event.payload;
      const { head_sha, head_branch } = event.payload.workflow_run;

      return {
        sha: head_sha,
        branch: head_branch.replace('refs/heads/', ''),
        slug: repository?.full_name,
      };
    }
    case 'workflow_dispatch':
    case 'issue_comment': {
      return {
        sha: event.sha,
        branch: event.ref.replace('refs/heads/', ''),
        slug: event.payload.repository?.full_name,
      };
    }
    case 'schedule':
      return {
        sha: event.sha,
        branch: event.ref.replace('refs/heads/', ''),
        slug: event.payload.repository?.full_name,
      };
    case 'release': {
      return {
        sha: event.sha,
        branch: event.payload.release.target_commitish,
        slug: event.payload.repository?.full_name,
      };
    }
    case 'merge_group': {
      const { head_sha, head_ref } = event.payload.merge_group;
      return {
        sha: head_sha,
        branch: head_ref,
        slug: event.payload.repository?.full_name,
      };
    }
    default: {
      setFailed(`${event.eventName} event is not supported in this action`);
      return;
    }
  }
};

// TODO: refactor this function
// eslint-disable-next-line complexity, max-statements
async function run() {
  const workingDirectory = getInput('workingDir') || getInput('workingDirectory');
  const { sha, branch, slug, mergeCommit } =
    getBuildInfo(context, path.resolve(process.cwd(), workingDirectory || '')) || {};
  if (!sha || !branch || !slug) return;

  try {
    // Remember to keep this list in sync with ../action.yml
    const autoAcceptChanges = getInput('autoAcceptChanges');
    const branchName = getInput('branchName');
    const buildScriptName = getInput('buildScriptName');
    const buildCommand = getInput('buildCommand');
    const configFile = getInput('configFile');
    const cypress = getInput('cypress');
    const debug = getInput('debug');
    const diagnosticsFile = getInput('diagnosticsFile');
    const dryRun = getInput('dryRun');
    const exitOnceUploaded = getInput('exitOnceUploaded');
    const exitZeroOnChanges = getInput('exitZeroOnChanges');
    const externals = getMultilineInput('externals');
    const fileHashing = getInput('fileHashing');
    const forceRebuild = getInput('forceRebuild');
    const ignoreLastBuildOnBranch = getInput('ignoreLastBuildOnBranch');
    const logFile = getInput('logFile');
    const logLevel = getInput('logLevel');
    const logPrefix = getInput('logPrefix');
    const onlyChanged = getInput('onlyChanged');
    const onlyStoryFiles = getMultilineInput('onlyStoryFiles');
    const onlyStoryNames = getMultilineInput('onlyStoryNames');
    const outputDirectory = getInput('outputDir');
    const playwright = getInput('playwright');
    const preserveMissing = getInput('preserveMissing');
    const projectToken = getInput('projectToken');
    const repositorySlug = getInput('repositorySlug');
    const shaInput = getInput('chromaticSha');
    const skip = getInput('skip');
    const skipUpdateCheck = getInput('skipUpdateCheck');
    const storybookBaseDirectory = getInput('storybookBaseDir');
    const storybookBuildDirectory = getInput('storybookBuildDir');
    const storybookConfigDirectory = getInput('storybookConfigDir');
    const storybookLogFile = getInput('storybookLogFile');
    const traceChanged = getInput('traceChanged');
    const untraced = getMultilineInput('untraced');
    const uploadMetadata = getInput('uploadMetadata');
    const vitest = getInput('vitest');
    const zip = getInput('zip');
    const junitReport = getInput('junitReport');

    if (shaInput) {
      warning(`Chromatic sha was overridden by user to: ${shaInput}`);
    }

    process.env.CHROMATIC_SHA = shaInput || process.env.CHROMATIC_SHA || sha;
    process.env.CHROMATIC_ACTION = 'true';
    process.env.CHROMATIC_BRANCH = branchName || branch;
    process.env.CHROMATIC_SLUG = repositorySlug || slug;
    if (mergeCommit) {
      process.env.CHROMATIC_PULL_REQUEST_SHA = mergeCommit;
    }

    process.chdir(path.resolve(process.cwd(), workingDirectory || ''));

    const isMergeQueueBuild = context.eventName === 'merge_group';
    if (isMergeQueueBuild && exitZeroOnChanges === 'true') {
      warning(
        '`exitZeroOnChanges` is set to `true`, but you are running in a GitHub merge queue. Changes will not cause this build to fail. Consider removing this flag for merge queue runs to catch unexpected changes.'
      );
    }

    const output = await runNode({
      options: {
        inAction: true,
      },
      flags: {
        autoAcceptChanges: maybe(autoAcceptChanges),
        branchName: maybe(branchName),
        buildScriptName: maybe(buildScriptName),
        buildCommand: maybe(buildCommand),
        configFile: maybe(configFile),
        cypress: maybe(cypress),
        debug: maybe(debug),
        diagnosticsFile: maybe(diagnosticsFile),
        dryRun: maybe(dryRun),
        exitOnceUploaded: maybe(exitOnceUploaded),
        exitZeroOnChanges: maybe(exitZeroOnChanges, !isMergeQueueBuild),
        externals: maybe(externals),
        fileHashing: maybe(fileHashing, true),
        forceRebuild: maybe(forceRebuild),
        ignoreLastBuildOnBranch: maybe(ignoreLastBuildOnBranch),
        interactive: false,
        logFile: maybe(logFile),
        logLevel: maybe(logLevel),
        logPrefix: maybe(logPrefix),
        onlyChanged: maybe(onlyChanged),
        onlyStoryFiles: maybe(onlyStoryFiles),
        onlyStoryNames: maybe(onlyStoryNames),
        outputDir: maybe(outputDirectory),
        playwright: maybe(playwright),
        preserveMissing: maybe(preserveMissing),
        projectToken: maybe(projectToken),
        repositorySlug: maybe(repositorySlug),
        skip: maybe(skip),
        skipUpdateCheck: maybe(skipUpdateCheck, false),
        storybookBaseDir: maybe(storybookBaseDirectory),
        storybookBuildDir: maybe(storybookBuildDirectory),
        storybookConfigDir: maybe(storybookConfigDirectory),
        storybookLogFile: maybe(storybookLogFile),
        traceChanged: maybe(traceChanged),
        untraced: maybe(untraced),
        uploadMetadata: maybe(uploadMetadata),
        vitest: maybe(vitest),
        zip: maybe(zip, false),
        junitReport: maybe(junitReport),
      },
    });

    for (const [key, value] of Object.entries(output)) setOutput(key, String(value));

    if (output.code !== 0) {
      setFailed('non-zero exit code');
    }

    // Set the exit code instead of exiting, so the Sentry flush below can send queued events.
    process.exitCode = output.code;
  } catch (error_) {
    if (error_.message) error(error_.message);
    if (error_.stack) error(error_.stack);
    if (error_.description) error(error_.description);

    setFailed(error_.message);
    process.exitCode = 1;
  }
}

allowPnpRuntime();
run()
  .catch((runError) => {
    error(runError);
    setFailed(runError.message);
    Sentry.captureException(runError);
  })
  // The Action is bundled as CommonJS (action/register.cjs), which has no top-level await.
  // eslint-disable-next-line unicorn/prefer-top-level-await
  .finally(() => Sentry.flush(2500).finally(() => process.exit()));
