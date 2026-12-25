import { describe, expect, it, vi } from 'vitest';

import {
  buildDeps,
  buildInput,
  expectKind,
  getCloneDepth,
  getCloneFilter,
  getShallowBoundaryCommits,
} from './__fixtures__/gitInfoHarness';
import { gitInfoStep } from './gitInfo';

const gatherGitInfo = gitInfoStep.run;

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(() => 'fake-sentry-id'),
}));
vi.mock('../lib/getCommitAndBranch');
// The getters gatherGitInfo calls, so their answers come from the mocks.
vi.mock('../git', async (importOriginal) => ({
  ...(await importOriginal()),
  assertRepository: vi.fn(),
  getCloneDepth: vi.fn(),
  getCloneFilter: vi.fn(),
  getCommittedFileCount: vi.fn(),
  getNumberOfCommitters: vi.fn(),
  getRepositoryCreationDate: vi.fn(),
  getRepositoryRoot: vi.fn(),
  getShallowBoundaryCommits: vi.fn(),
  getSlug: vi.fn(),
  getStorybookCreationDate: vi.fn(),
  getUncommittedHash: vi.fn(),
  getUserEmail: vi.fn(),
  getVersion: vi.fn(),
}));
vi.mock('../lib/baselines/getParentCommits');
vi.mock('../lib/baselines/getBaselineBuilds');
vi.mock('../lib/baselines/getChangedFilesWithReplacement');
vi.mock('../lib/getHasRouter');

describe('gatherGitInfo clone detection', () => {
  it('sets cloneDepth and cloneFilter to full for a standard clone', async () => {
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git).toMatchObject({ cloneDepth: 'full', cloneFilter: 'full' });
    expect(result.output.git.shallowBoundaryCommits).toBeUndefined();
  });

  it('sets cloneDepth to shallow and populates shallowBoundaryCommits', async () => {
    getCloneDepth.mockResolvedValue('shallow');
    getShallowBoundaryCommits.mockResolvedValue(['abc1234', 'def5678']);
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git).toMatchObject({
      cloneDepth: 'shallow',
      shallowBoundaryCommits: ['abc1234', 'def5678'],
    });
  });

  it('does not fetch shallowBoundaryCommits for a full clone', async () => {
    getCloneDepth.mockResolvedValue('full');
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(getShallowBoundaryCommits).not.toHaveBeenCalled();
    expect(result.output.git.shallowBoundaryCommits).toBeUndefined();
  });

  it('sets cloneFilter to blobless', async () => {
    getCloneFilter.mockResolvedValue('blobless');
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.cloneFilter).toBe('blobless');
  });

  it('sets cloneFilter to treeless', async () => {
    getCloneFilter.mockResolvedValue('treeless');
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.cloneFilter).toBe('treeless');
  });

  it('continues without a clone depth, and reads no shallow boundary', async () => {
    getCloneDepth.mockResolvedValue(undefined);
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.cloneDepth).toBeUndefined();
    expect(result.output.git.shallowBoundaryCommits).toBeUndefined();
    expect(getShallowBoundaryCommits).not.toHaveBeenCalled();
  });

  it('continues without shallow boundary commits', async () => {
    getCloneDepth.mockResolvedValue('shallow');
    getShallowBoundaryCommits.mockResolvedValue(undefined);
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.shallowBoundaryCommits).toBeUndefined();
  });
});
