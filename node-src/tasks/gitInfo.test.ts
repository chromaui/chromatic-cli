import { describe, expect, it, vi } from 'vitest';

import { GitTimeout, openRepository } from '../git';
import TestLogger from '../lib/testLogger';
import {
  buildDeps,
  buildInput,
  client,
  commitInfo,
  expectKind,
  expectPhase,
  getBaselineBuilds,
  getChangedFilesWithReplacement,
  getCommitAndBranch,
  getParentCommits,
  getUserEmail,
  log,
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

describe('gatherGitInfo', () => {
  it('returns continue with the git info', async () => {
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git).toMatchObject({
      rootPath: '/path/to/project',
      commit: '123asdf',
      branch: 'something',
      parentCommits: ['asd2344'],
      version: 'Git v1.0.0',
      slug: 'user/repo',
    });
  });

  it('sets gitUserEmail to current user for local builds', async () => {
    const result = await gatherGitInfo(buildDeps(), buildInput({ isLocalBuild: true }));
    expectKind(result, 'continue');
    expect(result.output.git).toMatchObject({ gitUserEmail: 'user@email.com' });
  });

  it('continues without an email when git has none, unless the build is local', async () => {
    getUserEmail.mockResolvedValue(undefined);

    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.gitUserEmail).toBeUndefined();
    await expect(gatherGitInfo(buildDeps(), buildInput({ isLocalBuild: true }))).rejects.toThrow(
      "Failed to find the current git user's email"
    );
  });

  it('supports overriding the owner name in the slug', async () => {
    const result = await gatherGitInfo(buildDeps(), buildInput({ ownerName: 'org' }));
    expectKind(result, 'continue');
    expect(result.output.git).toMatchObject({ slug: 'org/repo' });
  });

  it('sets changedFiles', async () => {
    getBaselineBuilds.mockResolvedValue([{ commit: '012qwes' } as any]);
    getChangedFilesWithReplacement.mockResolvedValue({
      changedFiles: ['styles/main.scss', 'lib/utils.js'],
    });
    const result = await gatherGitInfo(buildDeps(), buildInput({ onlyChanged: true }));
    expectKind(result, 'continue');
    expect(result.output.git.changedFiles).toEqual(['styles/main.scss', 'lib/utils.js']);
    expect(result.output.git.replacementBuildIds).toEqual([]);
  });

  it('marks TurboSnap that is on only by default', async () => {
    getBaselineBuilds.mockResolvedValue([{ commit: '012qwes' } as any]);
    getChangedFilesWithReplacement.mockResolvedValue({ changedFiles: ['lib/utils.js'] });

    const byDefault = await gatherGitInfo(
      buildDeps(),
      buildInput({ onlyChanged: true, turboSnapByDefault: true })
    );
    const explicit = await gatherGitInfo(buildDeps(), buildInput({ onlyChanged: true }));

    expectKind(byDefault, 'continue');
    expectKind(explicit, 'continue');
    expect(byDefault.output.turboSnap).toMatchObject({ byDefault: true });
    expect(explicit.output.turboSnap?.byDefault).toBeUndefined();
  });

  it('turns TurboSnap off for the build when the baseline lookup fails and it is on only by default', async () => {
    getBaselineBuilds.mockRejectedValue(new Error('index unavailable'));
    const warnings = new TestLogger();

    const byDefault = await gatherGitInfo(
      buildDeps({ log: warnings }),
      buildInput({ onlyChanged: true, turboSnapByDefault: true })
    );
    expectKind(byDefault, 'continue');
    expect(byDefault.output.turboSnap).toBeUndefined();
    expect(warnings.warn).toHaveBeenCalledTimes(1);
    expect(warnings.warn).toHaveBeenCalledWith(expect.stringContaining('index unavailable'));
    await expect(gatherGitInfo(buildDeps(), buildInput({ onlyChanged: true }))).rejects.toThrow(
      'index unavailable'
    );
  });

  it.each([
    ['{release/**,hotfix/*}', 'release/1.2/rc', false],
    ['{release/**,hotfix/*}', 'hotfix/a', false],
    ['{release/**,hotfix/*}', 'main', true],
    ['@(main|develop)', 'develop', false],
    ['@(main|develop)', 'feature/main', true],
    ['+(a|b)', 'aab', false],
    ['+(a|b)', 'c', true],
    ['!main', 'main', true],
    ['!main', 'feature/a', false],
    ['!(main|develop)', 'main', true],
    ['!(main|develop)', 'feature/a', false],
    ['release-[0-9]*', 'release-1', false],
    ['release-[0-9]*', 'release-x', true],
    ['**/wip', 'wip', false],
    ['**/wip', 'a/wip/b', true],
    ['release/**', 'release', false],
    ['release/**', 'main', true],
    ['{release/{1,2}.*,hotfix/@(a|b)}', 'release/1.0', false],
    ['{release/{1,2}.*,hotfix/@(a|b)}', 'release/3.0', true],
    ['{release/{1,2}.*,hotfix/@(a|b)}', 'hotfix/b', false],
  ])(
    'with noOnlyChanged %s on branch %s, turns TurboSnap on: %s, the opposite of onlyChanged',
    async (glob, branch, on) => {
      getCommitAndBranch.mockResolvedValue({ ...commitInfo, branch });

      const off = await gatherGitInfo(
        buildDeps({ options: { noOnlyChanged: glob } as any }),
        buildInput({ onlyChanged: true })
      );
      const only = await gatherGitInfo(buildDeps(), buildInput({ onlyChanged: glob }));

      expectKind(off, 'continue');
      expectKind(only, 'continue');
      expect(!!off.output.turboSnap).toBe(on);
      expect(!!only.output.turboSnap).toBe(!on);
    }
  );

  it.each([
    ['feature/a', true],
    ['feature/legacy-x', false],
    ['main', false],
  ])('combines onlyChanged and noOnlyChanged globs on %s', async (branch, on) => {
    getCommitAndBranch.mockResolvedValue({ ...commitInfo, branch });
    const result = await gatherGitInfo(
      buildDeps({ options: { noOnlyChanged: 'feature/legacy-*' } as any }),
      buildInput({ onlyChanged: 'feature/**' })
    );
    expectKind(result, 'continue');
    expect(!!result.output.turboSnap).toBe(on);
  });

  it('sets changedFiles on a branch name containing a slash', async () => {
    getCommitAndBranch.mockResolvedValue({ ...commitInfo, branch: 'something/else' });
    getBaselineBuilds.mockResolvedValue([{ commit: '012qwes' } as any]);
    getChangedFilesWithReplacement.mockResolvedValue({
      changedFiles: ['styles/main.scss', 'lib/utils.js'],
    });
    const result = await gatherGitInfo(buildDeps(), buildInput({ onlyChanged: '!(main)' }));
    expectKind(result, 'continue');
    expect(result.output.git.changedFiles).toEqual(['styles/main.scss', 'lib/utils.js']);
    expect(result.output.git.replacementBuildIds).toEqual([]);
  });

  it('compares baseline builds in the repository that carries the configured git timeout', async () => {
    const repository = openRepository({
      log,
      timeout: GitTimeout.fromOptions({ gitTimeout: 60_000 }),
    });
    const baselineBuild = {
      id: 'baseline',
      number: 1,
      status: 'PASSED',
      commit: '012qwes',
      committedAt: 1_640_131_291,
      uncommittedHash: '',
      isLocalBuild: false,
      changeCount: 0,
    };
    getBaselineBuilds.mockResolvedValue([baselineBuild]);

    const result = await gatherGitInfo(
      buildDeps({ repository }),
      buildInput({ onlyChanged: true })
    );

    expectKind(result, 'continue');
    expect(getParentCommits).toHaveBeenCalledWith(
      expect.objectContaining({ repository }),
      expect.anything()
    );
    expect(getChangedFilesWithReplacement).toHaveBeenCalledWith(
      expect.objectContaining({ repository }),
      baselineBuild
    );
  });

  it('sets replacementBuildIds when found', async () => {
    getBaselineBuilds.mockResolvedValue([{ id: 'rebased', commit: '012qwes' } as any]);
    getChangedFilesWithReplacement.mockResolvedValue({
      changedFiles: ['styles/main.scss', 'lib/utils.js'],
      replacementBuild: {
        id: 'parent',
        number: 1,
        commit: '987bca',
        uncommittedHash: '',
        isLocalBuild: false,
      },
    });
    const result = await gatherGitInfo(buildDeps(), buildInput({ onlyChanged: true }));
    expectKind(result, 'continue');
    expect(result.output.git.changedFiles).toEqual(['styles/main.scss', 'lib/utils.js']);
    expect(result.output.git.replacementBuildIds).toEqual([['rebased', 'parent']]);
  });

  it('runs at most 2 baseline diffs at once, keeping baseline order', async () => {
    const baselines = Array.from(
      { length: 6 },
      (_, position) =>
        ({
          id: `b${position}`,
          number: position,
          commit: `c${position}`,
          committedAt: 100 - position,
        }) as any
    );
    getBaselineBuilds.mockResolvedValue(baselines);
    let running = 0;
    let maxRunning = 0;
    getChangedFilesWithReplacement.mockImplementation(async (_deps, build) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      const index = Number(build.id.slice(1));
      // Later baselines finish first, so the results arrive out of order.
      await new Promise((resolve) => setTimeout(resolve, (6 - index) * 5));
      running -= 1;
      return {
        changedFiles: [`shared.js`, `file${index}.js`],
        ...(index % 2 === 1 && {
          replacementBuild: {
            id: `r${index}`,
            number: 10 + index,
            commit: `rc${index}`,
            uncommittedHash: '',
            isLocalBuild: false,
          },
        }),
      };
    });

    const result = await gatherGitInfo(buildDeps(), buildInput({ onlyChanged: true }));

    expectKind(result, 'continue');
    expect(maxRunning).toBe(2);
    expect(result.output.git.changedFiles).toEqual([
      'shared.js',
      'file0.js',
      'file1.js',
      'file2.js',
      'file3.js',
      'file4.js',
      'file5.js',
    ]);
    expect(result.output.git.replacementBuildIds).toEqual([
      ['b1', 'r1'],
      ['b3', 'r3'],
      ['b5', 'r5'],
    ]);
  });

  it('drops changedFiles when matching --externals', async () => {
    getBaselineBuilds.mockResolvedValue([{ commit: '012qwes' } as any]);
    getChangedFilesWithReplacement.mockResolvedValue({
      changedFiles: ['styles/main.scss', 'lib/utils.js'],
    });
    const result = await gatherGitInfo(
      buildDeps(),
      buildInput({ onlyChanged: true, externals: ['**/*.scss'] })
    );
    expectKind(result, 'continue');
    expect(result.output.git.changedFiles).toBeUndefined();
  });

  it('forces rebuild automatically if app is onboarding', async () => {
    client.runQuery.mockReturnValue({ app: { isOnboarding: true } });
    const result = await gatherGitInfo(buildDeps(), buildInput({ ownerName: 'org' }));
    expectKind(result, 'continue');
    expect(result.output.setForceRebuild).toBe(true);
    expect(result.output.isOnboarding).toBe(true);
  });

  it('returns continue with rebuildForBuildId when force-rebuild prevents skip', async () => {
    const lastBuild = { id: 'last-build-id', status: 'PASSED', storybookUrl: 'https://x' };
    getParentCommits.mockResolvedValue({
      ancestorCommits: [commitInfo.commit],
      visitedCommits: [],
    });
    client.runQuery.mockReturnValue({ app: { isOnboarding: false, lastBuild } });

    // Runtime overrides options mid-pipeline, so its forceRebuild wins over the flag's false.
    const result = await gatherGitInfo(
      buildDeps({ options: { forceRebuild: false } as any, runtime: { forceRebuild: true } }),
      buildInput()
    );

    expectKind(result, 'continue');
    expect(result.output.rebuildForBuildId).toBe('last-build-id');
    expect(result.output.branchDecisions.forceRebuild).toBe(true);
  });

  it('returns rebuild-noop partial when ancestor is fully passed', async () => {
    const lastBuild = {
      id: 'parent',
      status: 'ACCEPTED',
      webUrl: 'some-web-url',
      storybookUrl: 'some-storybook-url',
      specCount: 1,
      testCount: 2,
      changeCount: 3,
      errorCount: 4,
      interactionTestFailuresCount: 5,
      componentCount: 6,
      actualTestCount: 7,
      actualCaptureCount: 8,
      inheritedCaptureCount: 9,
    };

    getParentCommits.mockResolvedValue({
      ancestorCommits: [commitInfo.commit],
      visitedCommits: [],
    });
    client.runQuery.mockReturnValue({ app: { lastBuild } });

    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'partial');
    expectPhase(result.output, 'rebuild-noop');
    expect(result.output.rebuildForBuild).toEqual(lastBuild);
    expect(result.output.storybookUrl).toEqual(lastBuild.storybookUrl);
  });

  it('queries pending and ignored counts for the build it may rebuild', async () => {
    getParentCommits.mockResolvedValue({
      ancestorCommits: [commitInfo.commit],
      visitedCommits: [],
    });
    client.runQuery.mockReturnValue({ app: { lastBuild: { id: 'parent', status: 'ACCEPTED' } } });

    await gatherGitInfo(buildDeps(), buildInput());

    for (const field of [
      'pendingCount: testCount(statuses: [PENDING])',
      'ignoredCount: testCount(statuses: [IGNORED])',
    ]) {
      expect(client.runQuery).toHaveBeenCalledWith(
        expect.stringContaining(field),
        expect.anything()
      );
    }
  });

  it('returns skip-commit partial when skip matches branch and mutation succeeds', async () => {
    client.runQuery.mockResolvedValue(true);
    const report = vi.fn();
    const result = await gatherGitInfo(
      buildDeps({ report, options: { skip: true } as any }),
      buildInput()
    );

    expectKind(result, 'partial');
    expectPhase(result.output, 'skip-commit');
    expect(result.output.git.commit).toBe(commitInfo.commit);
    expect(result.output.projectMetadata).toMatchObject({ hasRouter: true });
    expect(report).toHaveBeenCalledWith({
      title: 'Skipping build',
      output: `Skipping build for commit ${result.output.git.commit.slice(0, 7)}`,
    });
  });

  it('throws when skip matches branch but mutation returns falsy', async () => {
    client.runQuery.mockResolvedValue(false);
    const deps = buildDeps({ options: { skip: true } as any });
    await expect(gatherGitInfo(deps, buildInput())).rejects.toThrow(/Failed to skip build/);
  });

  it('removes undefined owner prefix from branch', async () => {
    getCommitAndBranch.mockResolvedValue({ ...commitInfo, branch: 'undefined:repo' });
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.branch).toBe('repo');
  });

  it('returns projectMetadata', async () => {
    const result = await gatherGitInfo(buildDeps(), buildInput({ isLocalBuild: true }));
    expectKind(result, 'continue');
    expect(result.output.projectMetadata).toMatchObject({
      hasRouter: true,
      creationDate: new Date('2024-11-01'),
      storybookCreationDate: new Date('2025-11-01'),
      numberOfCommitters: 17,
      numberOfAppFiles: 100,
    });
  });
});
