import '../node-src/errorMonitoring';

import { error, getInput, getMultilineInput, setFailed, setOutput, warning } from '@actions/core';
import { context } from '@actions/github';
import * as Sentry from '@sentry/node';
import path from 'path';

import { type Context, run as runNode } from '../node-src';
import { settleActionFailure } from '../node-src/failure';
import { getBranch, GitTimeout, openRepository } from '../node-src/git';
import { allowPnpRuntime } from '../node-src/lib/installedPackages';
import { createLogger } from '../node-src/lib/log';
import { inActionFlagOrder, readActionInputs } from '../node-src/options';

// The checkout's branch, or undefined on a detached HEAD or when git fails. The Action hasn't read
// its config yet, so git gets the default timeout.
const getCurrentBranch = async (cwd: string) => {
  const repository = openRepository({ log: createLogger(), timeout: GitTimeout.default(), cwd });
  const branch = await getBranch(repository).catch(() => undefined);
  return branch === 'HEAD' ? undefined : branch;
};

// What a build runs against. A value the event leaves out is undefined, and run() then skips the build.
interface BuildInfo {
  sha?: string;
  branch?: string;
  slug?: string;
  mergeCommit?: string;
}

type GitHubEvent = typeof context;

const stripBranchPrefix = (reference: string) => reference.replace('refs/heads/', '');

const readPullRequestEvent = (event: GitHubEvent): BuildInfo => {
  const { head } = (event.payload.pull_request as any) || {};
  return {
    sha: head.sha,
    branch: head.ref,
    slug: head.repo.full_name,
    mergeCommit: event.sha,
  };
};

// nektos/act sends an empty push payload unless given an event file. Use the checkout's branch rather
// than act's GITHUB_REF, which guesses `master` on a commit no branch points to, and the GITHUB_SHA
// and GITHUB_REPOSITORY act sets from the checkout.
const readPushEventFromCheckout = async (
  event: GitHubEvent,
  workingDirectory: string
): Promise<BuildInfo | undefined> => {
  const sha = event.payload.after || event.sha;
  const branch = await getCurrentBranch(workingDirectory);
  const slug = event.payload.repository?.full_name || process.env.GITHUB_REPOSITORY;
  if (!sha || !branch || !slug) {
    setFailed(
      `This push event has no ref, and the Action couldn't work out the build's commit, branch, or repository (commit: ${sha || 'missing'}, branch: ${branch || 'missing'}, repository: ${slug || 'missing'}). The branch comes from git in ${workingDirectory}. If you run the Action outside GitHub, such as with act, check out a branch there with git installed, or pass an event file with ref, after, and repository.`
    );
    return;
  }
  return { sha, branch, slug };
};

const readPushEvent = (event: GitHubEvent, workingDirectory: string) => {
  const { after, ref, repository } = event.payload;
  if (!ref) return readPushEventFromCheckout(event, workingDirectory);
  return { sha: after, branch: stripBranchPrefix(ref), slug: repository?.full_name };
};

const readWorkflowRunEvent = (event: GitHubEvent): BuildInfo => {
  const { head_sha, head_branch } = event.payload.workflow_run;
  return {
    sha: head_sha,
    branch: stripBranchPrefix(head_branch),
    slug: event.payload.repository?.full_name,
  };
};

// Events that run on the workflow's own ref, such as a manual dispatch, a comment, or a schedule.
const readEventOnWorkflowBranch = (event: GitHubEvent): BuildInfo => ({
  sha: event.sha,
  branch: stripBranchPrefix(event.ref),
  slug: event.payload.repository?.full_name,
});

const readReleaseEvent = (event: GitHubEvent): BuildInfo => ({
  sha: event.sha,
  branch: event.payload.release.target_commitish,
  slug: event.payload.repository?.full_name,
});

const readMergeGroupEvent = (event: GitHubEvent): BuildInfo => {
  const { head_sha, head_ref } = event.payload.merge_group;
  return { sha: head_sha, branch: head_ref, slug: event.payload.repository?.full_name };
};

// A Map rather than an object, so an event named after an Object.prototype member, such as
// constructor, still reads as unsupported.
const buildInfoReaders = new Map<
  string,
  (event: GitHubEvent, workingDirectory: string) => BuildInfo | Promise<BuildInfo | undefined>
>([
  ['pull_request', readPullRequestEvent],
  ['pull_request_review', readPullRequestEvent],
  ['pull_request_target', readPullRequestEvent],
  ['push', readPushEvent],
  ['workflow_run', readWorkflowRunEvent],
  ['workflow_dispatch', readEventOnWorkflowBranch],
  ['issue_comment', readEventOnWorkflowBranch],
  ['schedule', readEventOnWorkflowBranch],
  ['release', readReleaseEvent],
  ['merge_group', readMergeGroupEvent],
]);

const getBuildInfo = async (event: GitHubEvent, workingDirectory: string) => {
  const readBuildInfo = buildInfoReaders.get(event.eventName);
  if (!readBuildInfo) {
    setFailed(`${event.eventName} event is not supported in this action`);
    return;
  }
  return readBuildInfo(event, workingDirectory);
};

// The inputs override what the event names. The environment takes these inputs as typed; the flags
// parse them as JSON.
const setBuildEnvironment = ({
  sha,
  branch,
  slug,
  mergeCommit,
}: BuildInfo & { sha: string; branch: string; slug: string }) => {
  const shaInput = getInput('chromaticSha');
  if (shaInput) {
    warning(`Chromatic sha was overridden by user to: ${shaInput}`);
  }

  process.env.CHROMATIC_SHA = shaInput || process.env.CHROMATIC_SHA || sha;
  process.env.CHROMATIC_ACTION = 'true';
  process.env.CHROMATIC_BRANCH = getInput('branchName') || branch;
  process.env.CHROMATIC_SLUG = getInput('repositorySlug') || slug;
  if (mergeCommit) {
    process.env.CHROMATIC_PULL_REQUEST_SHA = mergeCommit;
  }
};

// The input or the config file can set it, so the warning reads the resolved options, which the
// first step's context has.
const warnOnceInMergeQueueWhenExitZeroOnChanges = () => {
  const mergeQueue = context.eventName === 'merge_group';
  let warnedOnce = false;
  return ({ options }: Pick<Context, 'options'>) => {
    if (warnedOnce || !mergeQueue || options.exitZeroOnChanges !== true) return;
    warnedOnce = true;
    warning(
      '`exitZeroOnChanges` is set to `true`, but you are running in a GitHub merge queue. Changes will not cause this build to fail. Consider removing this flag for merge queue runs to catch unexpected changes.'
    );
  };
};

const failActionOnError = (error_: any) => {
  if (error_.message) error(error_.message);
  if (error_.stack) error(error_.stack);
  if (error_.description) error(error_.description);

  setFailed(error_.message);
  process.exitCode = settleActionFailure(error_, 'action');
};

async function run() {
  const workingDirectory = path.resolve(
    process.cwd(),
    getInput('workingDir') || getInput('workingDirectory') || ''
  );
  const { sha, branch, slug, mergeCommit } = (await getBuildInfo(context, workingDirectory)) || {};
  if (!sha || !branch || !slug) return;

  try {
    const inputs = readActionInputs((name, multiline) =>
      multiline ? getMultilineInput(name) : getInput(name)
    );
    setBuildEnvironment({ sha, branch, slug, mergeCommit });
    process.chdir(workingDirectory);

    const output = await runNode({
      options: {
        inAction: true,
        experimental_onTaskStart: warnOnceInMergeQueueWhenExitZeroOnChanges(),
      },
      flags: inActionFlagOrder({ ...inputs, interactive: false }),
    });

    for (const [key, value] of Object.entries(output)) setOutput(key, String(value));

    if (output.code !== 0) {
      setFailed('non-zero exit code');
    }

    // Set the exit code instead of exiting, so the Sentry flush below can send queued events.
    process.exitCode = output.code;
  } catch (error_) {
    failActionOnError(error_);
  }
}

allowPnpRuntime();
run()
  .catch((runError) => {
    error(runError);
    setFailed(runError.message);
    process.exitCode = settleActionFailure(runError, 'action-crash');
  })
  // eslint-disable-next-line unicorn/prefer-top-level-await -- the Action is bundled as CommonJS (action/register.cjs), which has no top-level await
  .finally(() => Sentry.flush(2500).finally(() => process.exit()));
