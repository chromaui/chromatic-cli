import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  context: { eventName: 'push', payload: {} as Record<string, any>, sha: '', ref: '' },
  inputs: {},
  runNode: vi.fn(),
  setFailed: vi.fn(),
}));

vi.mock('@actions/core', () => ({
  error: vi.fn(),
  getInput: (name: string) => mocks.inputs[name] ?? '',
  getMultilineInput: () => [],
  setFailed: mocks.setFailed,
  setOutput: vi.fn(),
  warning: vi.fn(),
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

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('CHROMATIC_SHA', undefined);
  vi.stubEnv('CHROMATIC_BRANCH', undefined);
  vi.stubEnv('CHROMATIC_SLUG', undefined);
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
  Object.assign(mocks.context, { payload: {}, sha: commit, ref: 'refs/heads/master' });
});

afterEach(() => {
  process.chdir(originalCwd);
  vi.unstubAllEnvs();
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
