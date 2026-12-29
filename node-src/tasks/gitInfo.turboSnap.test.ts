import * as Sentry from '@sentry/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AncestorMissingError, GitCommandError } from '../git';
import TestLogger from '../lib/testLogger';
import {
  BaselineDirtyError,
  NetworkError,
  ReplacementFailedError,
} from '../lib/turbosnap/v1/errors';
import replacedBuild from '../ui/messages/info/replacedBuild';
import isRebuild from '../ui/messages/warnings/isRebuild';
import {
  buildDeps,
  buildInput,
  client,
  commitInfo,
  expectKind,
  getBaselineBuilds,
  getChangedFilesWithReplacement,
  getCommitAndBranch,
  getParentCommits,
  getSlug,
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

describe('invalidChangedFiles bail detail', () => {
  beforeEach(() => {
    getBaselineBuilds.mockResolvedValue([{ commit: '012qwes' } as any]);
  });

  const cases: { name: string; err: Error; subreason: string }[] = [
    {
      name: 'AncestorMissingError',
      err: new AncestorMissingError('012qwes'),
      subreason: 'ancestorMissing',
    },
    {
      name: 'BaselineDirtyError',
      err: new BaselineDirtyError('012qwes'),
      subreason: 'baselineDirty',
    },
    { name: 'NetworkError', err: new NetworkError(), subreason: 'networkError' },
    {
      name: 'ReplacementFailedError',
      err: new ReplacementFailedError(),
      subreason: 'replacementFailed',
    },
    {
      name: 'GitCommandError',
      err: new GitCommandError('git diff'),
      subreason: 'gitCommandFailed',
    },
  ];

  it.each(cases)('classifies $name into $subreason', async ({ err, subreason }) => {
    getChangedFilesWithReplacement.mockRejectedValueOnce(err);

    const result = await gatherGitInfo(buildDeps(), buildInput({ onlyChanged: true }));
    expectKind(result, 'continue');

    expect(result.output.turboSnap?.bailReason).toEqual({
      invalidChangedFiles: true,
      bailSubreason: subreason,
    });
    expect(result.output.git.changedFiles).toBeUndefined();
    expect(result.output.git.replacementBuildIds).toBeUndefined();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('leaves bailSubreason undefined for a generic error', async () => {
    getChangedFilesWithReplacement.mockRejectedValueOnce(new Error('something else'));

    const result = await gatherGitInfo(
      buildDeps(),
      buildInput({ onlyChanged: true, turboSnapByDefault: true })
    );
    expectKind(result, 'continue');

    expect(result.output.turboSnap?.bailReason).toEqual({ invalidChangedFiles: true });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});

// A rerun: the build's commit is its own only parent.
const atOwnParent = () =>
  getParentCommits.mockResolvedValue({
    ancestorCommits: [commitInfo.commit],
    visitedCommits: [],
  });
const replacement = (id: string, commit: string) => ({
  id,
  number: 9,
  commit,
  uncommittedHash: '',
  isLocalBuild: false,
});

describe('gatherGitInfo reruns and TurboSnap baselines', () => {
  it('keeps the slug CI names and asks git for none', async () => {
    getCommitAndBranch.mockResolvedValue({ ...commitInfo, slug: 'ci-owner/ci-repo' });
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.slug).toBe('ci-owner/ci-repo');
    expect(getSlug).not.toHaveBeenCalled();
  });

  it('reruns nothing at its own parent commit when the index has no build there', async () => {
    atOwnParent();
    client.runQuery.mockReturnValue({ app: { isOnboarding: false, lastBuild: null } });
    const result = await gatherGitInfo(buildDeps(), buildInput({ onlyChanged: true }));
    expectKind(result, 'continue');
    expect(result.output.rebuildForBuildId).toBeUndefined();
    expect(result.output.turboSnap).toEqual({});
    expect(getBaselineBuilds).toHaveBeenCalled();
  });

  it('reruns a build that did not pass, with TurboSnap off for the rerun', async () => {
    atOwnParent();
    client.runQuery.mockReturnValue({
      app: { isOnboarding: false, lastBuild: { id: 'failed', status: 'FAILED' } },
    });
    const deps = buildDeps({ log: new TestLogger() });
    const result = await gatherGitInfo(deps, buildInput({ onlyChanged: true }));
    expectKind(result, 'continue');
    const { rebuildForBuildId, setForceRebuild, turboSnap, build } = result.output;
    expect({ rebuildForBuildId, setForceRebuild, turboSnap, build }).toEqual({
      rebuildForBuildId: 'failed',
      setForceRebuild: false,
      turboSnap: { bailReason: { rebuild: true } },
      build: undefined,
    });
    expect(deps.log.warn).toHaveBeenCalledWith(isRebuild());
    expect(getBaselineBuilds).not.toHaveBeenCalled();
  });

  it('reruns a passed build on an onboarding project and forces the rebuild', async () => {
    atOwnParent();
    client.runQuery.mockReturnValue({
      app: { isOnboarding: true, lastBuild: { id: 'passed', status: 'PASSED' } },
    });
    const deps = buildDeps({ log: new TestLogger() });
    const result = await gatherGitInfo(deps, buildInput());
    expectKind(result, 'continue');
    expect(result.output.rebuildForBuildId).toBe('passed');
    expect(result.output.setForceRebuild).toBe(true);
    expect(result.output.turboSnap).toBeUndefined();
    expect(deps.log.info).not.toHaveBeenCalled();
  });

  it('bails TurboSnap without an ancestor build, before looking for baselines', async () => {
    getParentCommits.mockResolvedValue({ ancestorCommits: [], visitedCommits: [] });
    const deps = buildDeps({ log: new TestLogger() });
    const result = await gatherGitInfo(
      deps,
      buildInput({ onlyChanged: true, turboSnapByDefault: true })
    );
    expectKind(result, 'continue');
    expect(result.output.turboSnap).toEqual({
      byDefault: true,
      bailReason: { noAncestorBuild: true },
    });
    expect(result.output.build).toBeUndefined();
    expect(deps.log.warn).not.toHaveBeenCalled();
    expect(getBaselineBuilds).not.toHaveBeenCalled();
  });

  it('diffs the newest baseline first and tracks package files at the commit each diff started from', async () => {
    getBaselineBuilds.mockResolvedValue([
      { id: 'older', commit: 'c-older', committedAt: 1 },
      { id: 'newer', commit: 'c-newer', committedAt: 2 },
    ] as any);
    getChangedFilesWithReplacement.mockImplementation(async (_deps, build) =>
      build.id === 'older'
        ? { changedFiles: ['package.json', 'src/a.ts', 'packages/x/package.json'] }
        : { changedFiles: ['yarn.lock', 'src/b.ts'], replacementBuild: replacement('r', 'c-r') }
    );
    const result = await gatherGitInfo(
      buildDeps(),
      buildInput({ onlyChanged: true, untraced: ['packages/x/**'] })
    );
    expectKind(result, 'continue');
    const { baselineCommits, changedFiles, packageMetadataChanges, replacementBuildIds } =
      result.output.git;
    expect({ baselineCommits, changedFiles, packageMetadataChanges, replacementBuildIds }).toEqual({
      baselineCommits: ['c-older', 'c-newer'],
      changedFiles: [
        'yarn.lock',
        'src/b.ts',
        'package.json',
        'src/a.ts',
        'packages/x/package.json',
      ],
      packageMetadataChanges: [
        { changedFiles: ['yarn.lock'], commit: 'c-r' },
        { changedFiles: ['package.json'], commit: 'c-older' },
      ],
      replacementBuildIds: [['newer', 'r']],
    });
    expect(result.output.build).toMatchObject({ id: 'newer' });
  });

  it('keeps the changed files when no --externals glob matches them', async () => {
    getBaselineBuilds.mockResolvedValue([{ commit: '012qwes' } as any]);
    getChangedFilesWithReplacement.mockResolvedValue({ changedFiles: ['lib/utils.js'] });
    const result = await gatherGitInfo(
      buildDeps(),
      buildInput({ onlyChanged: true, externals: ['**/*.scss'] })
    );
    expectKind(result, 'continue');
    expect(result.output.git.changedFiles).toEqual(['lib/utils.js']);
    expect(result.output.turboSnap).toEqual({});
  });

  it('bails on the first --externals glob that matches', async () => {
    getBaselineBuilds.mockResolvedValue([{ commit: '012qwes' } as any]);
    getChangedFilesWithReplacement.mockResolvedValue({
      changedFiles: ['a.css', 'b.scss', 'c.scss'],
    });
    const result = await gatherGitInfo(
      buildDeps(),
      buildInput({ onlyChanged: true, externals: ['*.md', '*.scss', '*.css'] })
    );
    expectKind(result, 'continue');
    expect(result.output.turboSnap?.bailReason).toEqual({
      changedExternalFiles: ['b.scss', 'c.scss'],
    });
    expect(result.output.git.replacementBuildIds).toBeUndefined();
  });

  it('logs each replaced baseline, then the changed files unless interactive', async () => {
    getBaselineBuilds.mockResolvedValue([{ id: 'gone', number: 4, commit: 'c-gone' } as any]);
    getChangedFilesWithReplacement.mockResolvedValue({
      changedFiles: ['a.js', 'b.js'],
      replacementBuild: replacement('kept', 'c-kept'),
    });
    const ci = buildDeps({ log: new TestLogger() });
    const terminal = buildDeps({ log: new TestLogger() });
    await gatherGitInfo(ci, buildInput({ onlyChanged: true }));
    await gatherGitInfo(terminal, buildInput({ onlyChanged: true, interactive: true }));

    const replaced = replacedBuild({
      replacedBuild: { id: 'gone', number: 4, commit: 'c-gone' },
      replacementBuild: replacement('kept', 'c-kept'),
    });
    expect(vi.mocked(ci.log.info).mock.calls).toEqual([
      [''],
      [replaced],
      ['Found 2 changed files:\n  a.js\n  b.js'],
    ]);
    expect(vi.mocked(terminal.log.info).mock.calls).toEqual([[''], [replaced]]);
  });
});
