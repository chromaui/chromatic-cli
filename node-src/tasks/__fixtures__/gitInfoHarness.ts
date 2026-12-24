/**
 * The mocked getters, inputs and deps `node-src/tasks/gitInfo.*.test.ts` files share to run the
 * gitInfo step. Importing it registers the hook that sets the getters' default answers before each
 * test. A test file mocks the modules these come from itself, so they are those mocks.
 */
import { beforeEach, expect, vi } from 'vitest';

import * as git from '../../git';
import { GitTimeout, openRepository } from '../../git';
import { getBaselineBuilds as getBaselineBuildsUnmocked } from '../../lib/baselines/getBaselineBuilds';
import { getChangedFilesWithReplacement as getChangedFilesWithReplacementUnmocked } from '../../lib/baselines/getChangedFilesWithReplacement';
import { getParentCommits as getParentCommitsUnmocked } from '../../lib/baselines/getParentCommits';
import * as getCommitInfo from '../../lib/getCommitAndBranch';
import { getHasRouter as getHasRouterUnmocked } from '../../lib/getHasRouter';
import TestLogger from '../../lib/testLogger';
import { GitInfoDeps, GitInfoInput } from '../gitInfo';

// Helper that `expect`s a result kind and asserts on the kind to type narrow the result,
// allowing later lines to access other result properties without casting
export function expectKind<
  R extends { kind: 'continue' | 'partial' | 'skip' | 'skip-self' },
  K extends R['kind'],
>(result: R, kind: K): asserts result is Extract<R, { kind: K }> {
  expect(result.kind).toBe(kind);
}

// Helper that narrows a discriminated `phase` field on a partial result output.
export function expectPhase<O extends { phase: string }, P extends O['phase']>(
  output: O,
  phase: P
): asserts output is Extract<O, { phase: P }> {
  expect(output.phase).toBe(phase);
}

export const getCommitAndBranch = vi.mocked(getCommitInfo.default);
export const getChangedFilesWithReplacement = vi.mocked(getChangedFilesWithReplacementUnmocked);
export const getSlug = vi.mocked(git.getSlug);
const getVersion = vi.mocked(git.getVersion);
export const getUserEmail = vi.mocked(git.getUserEmail);
const getRepositoryCreationDate = vi.mocked(git.getRepositoryCreationDate);
const getRepositoryRoot = vi.mocked(git.getRepositoryRoot);
const getStorybookCreationDate = vi.mocked(git.getStorybookCreationDate);
const getNumberOfCommitters = vi.mocked(git.getNumberOfCommitters);
const getCommittedFileCount = vi.mocked(git.getCommittedFileCount);
const getUncommittedHash = vi.mocked(git.getUncommittedHash);
export const getCloneDepth = vi.mocked(git.getCloneDepth);
export const getCloneFilter = vi.mocked(git.getCloneFilter);
export const getShallowBoundaryCommits = vi.mocked(git.getShallowBoundaryCommits);
export const getBaselineBuilds = vi.mocked(getBaselineBuildsUnmocked);
export const getParentCommits = vi.mocked(getParentCommitsUnmocked);
const getHasRouter = vi.mocked(getHasRouterUnmocked);

export const log = new TestLogger();

export const commitInfo = {
  commit: '123asdf',
  committedAt: 1_640_131_292,
  committerName: 'Gert Hengeveld',
  committerEmail: 'gert@chromatic.com',
  branch: 'something',
  slug: undefined,
  isTravisPrBuild: false,
  fromCI: false,
  ciService: undefined,
};

export const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };

export const buildDeps = (overrides: Partial<GitInfoDeps> = {}): GitInfoDeps => ({
  log,
  client: client as any,
  repository: openRepository({ log, timeout: GitTimeout.default() }),
  options: {} as any,
  runtime: {} as any,
  packageJson: {},
  report: vi.fn(),
  ...overrides,
});

export const buildInput = (overrides: Partial<GitInfoInput> = {}): GitInfoInput => ({
  fromCI: false,
  interactive: false,
  isLocalBuild: false,
  onlyChanged: false,
  turboSnapByDefault: false,
  ...overrides,
});

beforeEach(() => {
  getCommitAndBranch.mockResolvedValue(commitInfo);
  getUncommittedHash.mockResolvedValue('abc123');
  getParentCommits.mockResolvedValue({ ancestorCommits: ['asd2344'], visitedCommits: [] });
  getBaselineBuilds.mockResolvedValue([]);
  getChangedFilesWithReplacement.mockResolvedValue({ changedFiles: [] });
  getVersion.mockResolvedValue('Git v1.0.0');
  getUserEmail.mockResolvedValue('user@email.com');
  getSlug.mockResolvedValue('user/repo');
  getRepositoryCreationDate.mockResolvedValue(new Date('2024-11-01'));
  getRepositoryRoot.mockResolvedValue('/path/to/project');
  getStorybookCreationDate.mockResolvedValue(new Date('2025-11-01'));
  getNumberOfCommitters.mockResolvedValue(17);
  getCommittedFileCount.mockResolvedValue(100);
  getHasRouter.mockReturnValue(true);
  getCloneDepth.mockResolvedValue('full');
  getCloneFilter.mockResolvedValue('full');
  getShallowBoundaryCommits.mockResolvedValue([]);

  client.runQuery.mockReturnValue({ app: { isOnboarding: false } });
});
