import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  context: { eventName: 'push', payload: {} as Record<string, any>, sha: '', ref: '' },
  inputs: {},
  error: vi.fn(),
  runNode: vi.fn(),
  setFailed: vi.fn(),
  setOutput: vi.fn(),
  warning: vi.fn(),
}));

vi.mock('@actions/core', () => ({
  error: mocks.error,
  getInput: (name: string) => mocks.inputs[name] ?? '',
  getMultilineInput: () => [],
  setFailed: mocks.setFailed,
  setOutput: mocks.setOutput,
  warning: mocks.warning,
}));
vi.mock('@actions/github', () => ({ context: mocks.context }));
vi.mock('@sentry/node', () => ({ captureException: vi.fn(), flush: () => Promise.resolve() }));
vi.mock('../node-src/errorMonitoring', () => ({}));
vi.mock('../node-src/lib/installedPackages', () => ({ allowPnpRuntime: vi.fn() }));
vi.mock('../node-src', () => ({ run: mocks.runNode }));

const git = (cwd: string, ...arguments_: string[]) =>
  execFileSync('git', arguments_, { cwd, encoding: 'utf8' }).trim();

let checkout: string;
let commit: string;
const originalCwd = process.cwd();
// log.ts adds an unhandledRejection listener each time a test imports it anew.
let rejectionListeners: Set<NodeJS.UnhandledRejectionListener>;

beforeEach(() => {
  vi.resetModules();
  rejectionListeners = new Set(process.listeners('unhandledRejection'));
  vi.stubEnv('CHROMATIC_SHA', undefined);
  vi.stubEnv('CHROMATIC_BRANCH', undefined);
  vi.stubEnv('CHROMATIC_SLUG', undefined);
  vi.stubEnv('CHROMATIC_PULL_REQUEST_SHA', undefined);
  vi.stubEnv('GITHUB_REPOSITORY', 'my-org/my-app');
  vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  mocks.runNode.mockResolvedValue({ code: 0 });

  // The job runs outside a git repository, with the project checked out into site/
  const workspace = mkdtempSync(path.join(tmpdir(), 'action-push-'));
  checkout = path.join(workspace, 'site');
  mkdirSync(checkout);
  git(checkout, 'init', '-q', '-b', 'my-feature');
  git(
    checkout,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'one'
  );
  commit = git(checkout, 'rev-parse', 'HEAD');
  process.chdir(workspace);
  mocks.inputs = { workingDir: 'site' };

  // What nektos/act provides for a push without an event file
  Object.assign(mocks.context, {
    eventName: 'push',
    payload: {},
    sha: commit,
    ref: 'refs/heads/master',
  });
});

afterEach(() => {
  process.chdir(originalCwd);
  process.exitCode = undefined;
  for (const listener of process.listeners('unhandledRejection')) {
    if (!rejectionListeners.has(listener)) process.off('unhandledRejection', listener);
  }
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const runAction = async () => {
  await import('./main');
  await vi.waitFor(() => expect(process.exit).toHaveBeenCalled());
};

it('builds the branch in the payload when a push payload has a ref', async () => {
  mocks.context.payload = {
    ref: 'refs/heads/from-payload',
    after: 'abc123',
    repository: { full_name: 'my-org/from-payload' },
  };

  await runAction();

  expect(mocks.setFailed).not.toHaveBeenCalled();
  expect(mocks.runNode).toHaveBeenCalled();
  expect(process.env.CHROMATIC_BRANCH).toBe('from-payload');
  expect(process.env.CHROMATIC_SHA).toBe('abc123');
  expect(process.env.CHROMATIC_SLUG).toBe('my-org/from-payload');
});

it('builds the checked-out branch when a push payload has no ref', async () => {
  await runAction();

  expect(mocks.setFailed).not.toHaveBeenCalled();
  expect(mocks.runNode).toHaveBeenCalled();
  expect(process.env.CHROMATIC_BRANCH).toBe('my-feature');
  expect(process.env.CHROMATIC_SHA).toBe(commit);
  expect(process.env.CHROMATIC_SLUG).toBe('my-org/my-app');
});

it('builds the commit and repository a push payload without a ref still names', async () => {
  mocks.context.payload = {
    after: 'payload-sha',
    repository: { full_name: 'my-org/from-payload' },
  };

  await runAction();

  expect(mocks.setFailed).not.toHaveBeenCalled();
  expect(process.env.CHROMATIC_BRANCH).toBe('my-feature');
  expect(process.env.CHROMATIC_SHA).toBe('payload-sha');
  expect(process.env.CHROMATIC_SLUG).toBe('my-org/from-payload');
});

it('builds the checked-out branch when a tag has the same name', async () => {
  git(checkout, '-c', 'tag.gpgSign=false', 'tag', 'my-feature');

  await runAction();

  expect(mocks.runNode).toHaveBeenCalled();
  expect(process.env.CHROMATIC_BRANCH).toBe('my-feature');
});

it('fails without a build when a push payload has no ref and no branch is checked out', async () => {
  git(checkout, 'checkout', '-q', '--detach');

  await runAction();

  expect(mocks.runNode).not.toHaveBeenCalled();
  expect(mocks.setFailed).toHaveBeenCalledWith(expect.stringContaining('branch: missing'));
});

// Each value differs from the workflow's own ref, commit and GITHUB_REPOSITORY, so a reader that
// takes one from the wrong place fails.
const repository = { full_name: 'my-org/from-payload' };
const pullRequest = {
  pull_request: {
    head: { sha: 'head-sha', ref: 'pr-branch', repo: { full_name: 'my-fork/my-app' } },
  },
};
const fromHead = { sha: 'head-sha', branch: 'pr-branch', slug: 'my-fork/my-app' };
const fromEvent = { sha: 'event-sha', branch: 'workflow-branch', slug: 'my-org/from-payload' };

it.each([
  ['pull_request', pullRequest, fromHead, 'event-sha'],
  ['pull_request_review', pullRequest, fromHead, 'event-sha'],
  ['pull_request_target', pullRequest, fromHead, 'event-sha'],
  [
    'push',
    { ref: 'refs/heads/pushed-branch', after: 'push-sha', repository },
    { ...fromEvent, sha: 'push-sha', branch: 'pushed-branch' },
    undefined,
  ],
  [
    'workflow_run',
    { workflow_run: { head_sha: 'run-sha', head_branch: 'refs/heads/run-branch' }, repository },
    { ...fromEvent, sha: 'run-sha', branch: 'run-branch' },
    undefined,
  ],
  ['workflow_dispatch', { repository }, fromEvent, undefined],
  ['issue_comment', { repository }, fromEvent, undefined],
  ['schedule', { repository }, fromEvent, undefined],
  // The release and merge queue branches keep any refs/heads/ prefix.
  [
    'release',
    { release: { target_commitish: 'refs/heads/release-branch' }, repository },
    { ...fromEvent, branch: 'refs/heads/release-branch' },
    undefined,
  ],
  [
    'merge_group',
    {
      merge_group: { head_sha: 'queue-sha', head_ref: 'refs/heads/gh-readonly-queue/main/pr-1' },
      repository,
    },
    { ...fromEvent, sha: 'queue-sha', branch: 'refs/heads/gh-readonly-queue/main/pr-1' },
    undefined,
  ],
])(
  'builds the commit, branch and repository a %s event names',
  async (eventName, payload, build, pullRequestSha) => {
    Object.assign(mocks.context, {
      eventName,
      payload,
      sha: 'event-sha',
      ref: 'refs/heads/workflow-branch',
    });

    await runAction();

    expect(mocks.setFailed).not.toHaveBeenCalled();
    expect(mocks.runNode).toHaveBeenCalled();
    expect(process.env).toMatchObject({
      CHROMATIC_SHA: build.sha,
      CHROMATIC_BRANCH: build.branch,
      CHROMATIC_SLUG: build.slug,
    });
    // A push or other non-PR event sets no pull request SHA, which toMatchObject can't express.
    expect(process.env.CHROMATIC_PULL_REQUEST_SHA).toBe(pullRequestSha);
  }
);

it.each(['deployment', 'constructor'])(
  'fails without a build on a %s event, which it does not support',
  async (eventName) => {
    mocks.context.eventName = eventName;

    await runAction();

    expect(mocks.runNode).not.toHaveBeenCalled();
    expect(mocks.setFailed).toHaveBeenCalledWith(
      `${eventName} event is not supported in this action`
    );
  }
);

// CAP-6399: an event missing the commit, branch or repository skips the build without a message.
it('exits without a build or a message when the event has no repository', async () => {
  Object.assign(mocks.context, { eventName: 'workflow_dispatch', payload: {} });

  await runAction();

  expect(mocks.runNode).not.toHaveBeenCalled();
  expect(mocks.setFailed).not.toHaveBeenCalled();
  expect(process.exitCode).toBeUndefined();
});

it('crashes when a pull request event has no pull request', async () => {
  mocks.context.eventName = 'pull_request';

  await runAction();

  expect(mocks.runNode).not.toHaveBeenCalled();
  expect(mocks.setFailed).toHaveBeenCalledWith(expect.stringContaining("reading 'sha'"));
  expect(process.exitCode).toBe(1);
});

it('builds the commit, branch and repository the inputs override', async () => {
  vi.stubEnv('CHROMATIC_SHA', 'env-sha');
  mocks.inputs = {
    workingDir: 'site',
    chromaticSha: 'input-sha',
    branchName: 'input-branch',
    repositorySlug: 'input-org/input-app',
  };

  await runAction();

  expect(mocks.warning).toHaveBeenCalledWith('Chromatic sha was overridden by user to: input-sha');
  expect(process.env).toMatchObject({
    CHROMATIC_SHA: 'input-sha',
    CHROMATIC_BRANCH: 'input-branch',
    CHROMATIC_SLUG: 'input-org/input-app',
    CHROMATIC_ACTION: 'true',
  });
});

it('keeps a CHROMATIC_SHA the environment sets over the event commit', async () => {
  vi.stubEnv('CHROMATIC_SHA', 'env-sha');

  await runAction();

  expect(mocks.warning).not.toHaveBeenCalled();
  expect(process.env.CHROMATIC_SHA).toBe('env-sha');
});

it('runs the build in the working directory with the Action options', async () => {
  mocks.inputs = { workingDirectory: 'site' };

  await runAction();

  expect(process.cwd()).toBe(realpathSync(checkout));
  expect(mocks.runNode).toHaveBeenCalledWith({
    options: { inAction: true, experimental_onTaskStart: expect.any(Function) },
    flags: expect.objectContaining({ interactive: false }),
  });
});

it('sets every output and fails the step on a non-zero exit code', async () => {
  mocks.runNode.mockResolvedValue({
    code: 1,
    buildUrl: 'https://example.com/build',
    changeCount: 2,
  });

  await runAction();

  expect(mocks.setOutput.mock.calls).toEqual([
    ['code', '1'],
    ['buildUrl', 'https://example.com/build'],
    ['changeCount', '2'],
  ]);
  expect(mocks.setFailed).toHaveBeenCalledWith('non-zero exit code');
  expect(process.exitCode).toBe(1);
});

it('reports the error and exits 1 when the build throws', async () => {
  mocks.runNode.mockRejectedValue(
    Object.assign(new Error('build broke'), { stack: 'the stack', description: 'more detail' })
  );

  await runAction();

  expect(mocks.error.mock.calls).toEqual([['build broke'], ['the stack'], ['more detail']]);
  expect(mocks.setFailed).toHaveBeenCalledWith('build broke');
  expect(process.exitCode).toBe(1);
});

it.each([
  ['merge_group', true, 1],
  ['merge_group', false, 0],
  ['push', true, 0],
])(
  'on a %s event with exitZeroOnChanges %s, warns %i times',
  async (eventName, exitZeroOnChanges, warnings) => {
    Object.assign(mocks.context, {
      eventName,
      payload: {
        ref: 'refs/heads/my-feature',
        merge_group: { head_sha: 'queue-sha', head_ref: 'gh-readonly-queue/main/pr-1' },
        repository,
      },
    });
    mocks.runNode.mockImplementation(async ({ options }) => {
      options.experimental_onTaskStart({ options: { exitZeroOnChanges } });
      options.experimental_onTaskStart({ options: { exitZeroOnChanges } });
      return { code: 0 };
    });

    await runAction();

    expect(mocks.warning).toHaveBeenCalledTimes(warnings);
  }
);
