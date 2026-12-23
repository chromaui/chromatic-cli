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

// TODO: refactor this function
// eslint-disable-next-line complexity
const getBuildInfo = async (event: typeof context, workingDirectory: string) => {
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
      const branch = await getCurrentBranch(workingDirectory);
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
    case 'deployment_status':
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
// eslint-disable-next-line complexity
async function run() {
  const workingDirectory = getInput('workingDir') || getInput('workingDirectory');
  const { sha, branch, slug, mergeCommit } =
    (await getBuildInfo(context, path.resolve(process.cwd(), workingDirectory || ''))) || {};
  if (!sha || !branch || !slug) return;

  try {
    const mergeQueue = context.eventName === 'merge_group';
    const inputs = readActionInputs((name, multiline) =>
      multiline ? getMultilineInput(name) : getInput(name)
    );
    // The environment takes these inputs as typed; the flags parse them as JSON.
    const shaInput = getInput('chromaticSha');
    const branchName = getInput('branchName');
    const repositorySlug = getInput('repositorySlug');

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

    // The input or the config file can set it, so the warning reads the resolved options, which the
    // first step's context has.
    let warnedOnce = false;
    const warnInMergeQueue = ({ options }: Pick<Context, 'options'>) => {
      if (warnedOnce || !mergeQueue || options.exitZeroOnChanges !== true) return;
      warnedOnce = true;
      warning(
        '`exitZeroOnChanges` is set to `true`, but you are running in a GitHub merge queue. Changes will not cause this build to fail. Consider removing this flag for merge queue runs to catch unexpected changes.'
      );
    };

    const output = await runNode({
      options: {
        inAction: true,
        experimental_onTaskStart: warnInMergeQueue,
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
    if (error_.message) error(error_.message);
    if (error_.stack) error(error_.stack);
    if (error_.description) error(error_.description);

    setFailed(error_.message);
    process.exitCode = settleActionFailure(error_, 'action');
  }
}

allowPnpRuntime();
run()
  .catch((runError) => {
    error(runError);
    setFailed(runError.message);
    process.exitCode = settleActionFailure(runError, 'action-crash');
  })
  // The Action is bundled as CommonJS (action/register.cjs), which has no top-level await.
  // eslint-disable-next-line unicorn/prefer-top-level-await
  .finally(() => Sentry.flush(2500).finally(() => process.exit()));
