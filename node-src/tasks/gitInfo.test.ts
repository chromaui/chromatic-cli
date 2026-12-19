/* eslint-disable max-lines */
import * as Sentry from '@sentry/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GitTimeout, openRepository } from '../git';
import * as checkoutFacts from '../git/checkoutFacts';
import * as metadataFacts from '../git/metadataFacts';
import { getBaselineBuilds as getBaselineBuildsUnmocked } from '../lib/baselines/getBaselineBuilds';
import { getChangedFilesWithReplacement as getChangedFilesWithReplacementUnmocked } from '../lib/baselines/getChangedFilesWithReplacement';
import { getParentCommits as getParentCommitsUnmocked } from '../lib/baselines/getParentCommits';
import * as getCommitInfo from '../lib/getCommitAndBranch';
import getEnvironment from '../lib/getEnvironment';
import { getHasRouter as getHasRouterUnmocked } from '../lib/getHasRouter';
import getOptions from '../lib/getOptions';
import parseArguments from '../lib/parseArguments';
import TestLogger from '../lib/testLogger';
import {
  AncestorMissingError,
  BaselineDirtyError,
  GitCommandError,
  NetworkError,
  ReplacementFailedError,
} from '../lib/turbosnap/v1/errors';
import { GitInfoDeps, GitInfoInput, GitInfoOutput, gitInfoStep } from './gitInfo';

const applyGitInfoOutput = gitInfoStep.applyOutput;
const applyGitInfoPartial = gitInfoStep.applyPartial;
const extractGitInfoInput = gitInfoStep.extractInput;
const gatherGitInfo = gitInfoStep.run;

// Helper that `expect`s a result kind and asserts on the kind to type narrow the result,
// allowing later lines to access other result properties without casting
function expectKind<
  R extends { kind: 'continue' | 'partial' | 'skip' | 'skip-self' },
  K extends R['kind'],
>(result: R, kind: K): asserts result is Extract<R, { kind: K }> {
  expect(result.kind).toBe(kind);
}

// Helper that narrows a discriminated `phase` field on a partial result output.
function expectPhase<O extends { phase: string }, P extends O['phase']>(
  output: O,
  phase: P
): asserts output is Extract<O, { phase: P }> {
  expect(output.phase).toBe(phase);
}

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(() => 'fake-sentry-id'),
}));
vi.mock('../lib/getCommitAndBranch');
// The readers describeCheckout runs, so the facts come from the mocks.
vi.mock('../git/checkoutFacts');
vi.mock('../git/metadataFacts');
vi.mock('../lib/baselines/getParentCommits');
vi.mock('../lib/baselines/getBaselineBuilds');
vi.mock('../lib/baselines/getChangedFilesWithReplacement');
vi.mock('../lib/getHasRouter');

const getCommitAndBranch = vi.mocked(getCommitInfo.default);
const getChangedFilesWithReplacement = vi.mocked(getChangedFilesWithReplacementUnmocked);
const getSlug = vi.mocked(checkoutFacts.getSlug);
const getVersion = vi.mocked(checkoutFacts.getVersion);
const getUserEmail = vi.mocked(checkoutFacts.getUserEmail);
const getRepositoryCreationDate = vi.mocked(metadataFacts.getRepositoryCreationDate);
const getRepositoryRoot = vi.mocked(checkoutFacts.getRepositoryRoot);
const getStorybookCreationDate = vi.mocked(metadataFacts.getStorybookCreationDate);
const getNumberOfCommitters = vi.mocked(metadataFacts.getNumberOfCommitters);
const getCommittedFileCount = vi.mocked(metadataFacts.getCommittedFileCount);
const getUncommittedHash = vi.mocked(checkoutFacts.getUncommittedHash);
const getCloneDepth = vi.mocked(metadataFacts.getCloneDepth);
const getCloneFilter = vi.mocked(metadataFacts.getCloneFilter);
const getShallowBoundaryCommits = vi.mocked(metadataFacts.getShallowBoundaryCommits);
const getBaselineBuilds = vi.mocked(getBaselineBuildsUnmocked);
const getParentCommits = vi.mocked(getParentCommitsUnmocked);
const getHasRouter = vi.mocked(getHasRouterUnmocked);

const log = new TestLogger();

const commitInfo = {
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

const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };

const buildDeps = (overrides: Partial<GitInfoDeps> = {}): GitInfoDeps => ({
  log,
  client: client as any,
  repository: openRepository({ log, timeout: GitTimeout.default() }),
  options: {} as any,
  runtime: {} as any,
  packageJson: {},
  report: vi.fn(),
  ...overrides,
});

const buildInput = (overrides: Partial<GitInfoInput> = {}): GitInfoInput => ({
  fromCI: false,
  interactive: false,
  isLocalBuild: false,
  skip: false,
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
    getUserEmail.mockRejectedValue(new Error('no user.email'));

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
        buildDeps(),
        buildInput({ onlyChanged: true, noOnlyChanged: glob })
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
      buildDeps(),
      buildInput({ onlyChanged: 'feature/**', noOnlyChanged: 'feature/legacy-*' })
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

    const result = await gatherGitInfo(
      buildDeps({ runtime: { forceRebuild: true } }),
      buildInput()
    );

    expectKind(result, 'continue');
    expect(result.output.rebuildForBuildId).toBe('last-build-id');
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
    const result = await gatherGitInfo(buildDeps({ report }), buildInput({ skip: true }));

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
    await expect(gatherGitInfo(buildDeps(), buildInput({ skip: true }))).rejects.toThrow(
      /Failed to skip build/
    );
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

describe('applyGitInfoPartial', () => {
  it('writes git, projectMetadata, and exit code on skip-commit', () => {
    const ctx = { runtime: {} } as any;
    const git = { commit: 'abc' } as any;
    const projectMetadata = { hasRouter: true };
    applyGitInfoPartial(ctx, { phase: 'skip-commit', git, projectMetadata });

    expect(ctx.git).toBe(git);
    expect(ctx.projectMetadata).toBe(projectMetadata);
    expect(ctx.exitCode).toBe(0);
    expect(ctx.rebuildForBuildId).toBeUndefined();
    expect(ctx.rebuildForBuild).toBeUndefined();
    expect(ctx.runtime.forceRebuild).toBeUndefined();
  });

  it('writes rebuild-noop fields including rebuildForBuildId, storybookUrl, and forceRebuild', () => {
    const ctx = { runtime: {} } as any;
    const partial = {
      phase: 'rebuild-noop' as const,
      git: { commit: 'abc' } as any,
      projectMetadata: {},
      isOnboarding: true,
      rebuildForBuildId: 'b1',
      rebuildForBuild: { id: 'b1' } as any,
      storybookUrl: 'https://x',
      setForceRebuild: true,
    };
    applyGitInfoPartial(ctx, partial);

    expect(ctx.rebuildForBuildId).toBe('b1');
    expect(ctx.rebuildForBuild).toBe(partial.rebuildForBuild);
    expect(ctx.storybookUrl).toBe('https://x');
    expect(ctx.isOnboarding).toBe(true);
    expect(ctx.runtime.forceRebuild).toBe(true);
    expect(ctx.exitCode).toBe(0);
  });

  it('does not toggle forceRebuild on rebuild-noop when setForceRebuild is false', () => {
    const ctx = { runtime: {} } as any;
    applyGitInfoPartial(ctx, {
      phase: 'rebuild-noop',
      git: {} as any,
      projectMetadata: {},
      isOnboarding: false,
      rebuildForBuildId: 'b1',
      rebuildForBuild: { id: 'b1' } as any,
      storybookUrl: 'https://x',
      setForceRebuild: false,
    });

    expect(ctx.runtime.forceRebuild).toBeUndefined();
  });
});

const baseOutput = (overrides: Partial<GitInfoOutput> = {}): GitInfoOutput => ({
  git: { commit: 'abc' } as any,
  projectMetadata: { hasRouter: true },
  isOnboarding: false,
  turboSnap: undefined,
  build: undefined,
  setForceRebuild: false,
  rebuildForBuildId: undefined,
  ...overrides,
});

describe('applyGitInfoOutput', () => {
  it('writes git, projectMetadata, and isOnboarding on continue', () => {
    const ctx = { runtime: {} } as any;
    const output = baseOutput({ isOnboarding: true });
    applyGitInfoOutput(ctx, output);

    expect(ctx.git).toBe(output.git);
    expect(ctx.projectMetadata).toBe(output.projectMetadata);
    expect(ctx.isOnboarding).toBe(true);
  });

  it('writes turboSnap, build, and rebuildForBuildId when provided', () => {
    const ctx = { runtime: {} } as any;
    const turboSnap = { bailReason: { rebuild: true as const } };
    const build = { id: 'baseline' } as any;
    applyGitInfoOutput(ctx, baseOutput({ turboSnap, build, rebuildForBuildId: 'r1' }));

    expect(ctx.turboSnap).toBe(turboSnap);
    expect(ctx.build).toBe(build);
    expect(ctx.rebuildForBuildId).toBe('r1');
  });

  it('sets runtime.forceRebuild only when setForceRebuild is true', () => {
    const ctx = { runtime: {} } as any;
    applyGitInfoOutput(ctx, baseOutput({ setForceRebuild: true }));
    expect(ctx.runtime.forceRebuild).toBe(true);

    const ctx2 = { runtime: {} } as any;
    applyGitInfoOutput(ctx2, baseOutput({ setForceRebuild: false }));
    expect(ctx2.runtime.forceRebuild).toBeUndefined();
  });
});

describe('extractGitInfoInput', () => {
  it('sets expected fields on context', () => {
    const ctx = {
      runtime: {},
      options: {
        branchName: 'branch',
        ownerName: 'owner',
        repositorySlug: 'repo',
        patchBaseRef: 'base',
        fromCI: true,
        interactive: false,
        isLocalBuild: false,
        skip: false,
        ignoreLastBuildOnBranch: false,
        onlyChanged: false,
        externals: ['foo'],
        untraced: ['bar'],
      },
    } as any;

    const input = extractGitInfoInput(ctx);

    expect(input).toMatchObject({
      branchName: 'branch',
      ownerName: 'owner',
      repositorySlug: 'repo',
      patchBaseRef: 'base',
      fromCI: true,
      interactive: false,
      isLocalBuild: false,
      skip: false,
      ignoreLastBuildOnBranch: false,
      onlyChanged: false,
      externals: ['foo'],
      untraced: ['bar'],
      turboSnapByDefault: false,
    });
  });

  it.each([
    [{}, true, true],
    [{ onlyChanged: 'feature/*' }, 'feature/*', false],
    [{ onlyStoryFiles: ['src/Button.stories.tsx'] }, false, true],
    [{ onlyStoryNames: ['Button/Primary'] }, false, true],
    [{ playwright: true }, false, true],
    [{ cypress: true }, false, true],
    [{ vitest: true }, false, true],
    [{ vitest: true, onlyChanged: true }, true, false],
    [{ buildCommand: 'make build-storybook' }, true, true],
  ])('turns TurboSnap on by default for %o', (options, onlyChanged, turboSnapByDefault) => {
    const input = extractGitInfoInput({ runtime: {}, env: {}, options } as any);

    expect(input).toMatchObject({ onlyChanged, turboSnapByDefault });
  });

  it('passes the branch glob from --no-only-changed', () => {
    const options = getOptions({
      env: getEnvironment(),
      log: new TestLogger(),
      packageJson: { scripts: { 'build-storybook': 'build-storybook' } },
      ...parseArguments(['--project-token', 'token', '--no-only-changed', 'release/**']),
    } as any);
    const input = extractGitInfoInput({ runtime: {}, env: {}, options } as any);

    expect(input).toMatchObject({ onlyChanged: true, noOnlyChanged: 'release/**' });
  });

  it.each([
    [{}, false],
    [{ onlyChanged: true }, true],
  ])('keeps TurboSnap off by default when hash collection is off (%o)', (options, onlyChanged) => {
    const environment = { CHROMATIC_TURBOSNAP_DISABLE_HASHES: true };
    const input = extractGitInfoInput({ runtime: {}, env: environment, options } as any);

    expect(input.onlyChanged).toBe(onlyChanged);
  });
});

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

  it('continues when getCloneDepth fails', async () => {
    getCloneDepth.mockRejectedValue(new Error('unsupported git version'));
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.cloneDepth).toBeUndefined();
    expect(result.output.git.shallowBoundaryCommits).toBeUndefined();
  });

  it('continues when getCloneFilter fails', async () => {
    getCloneFilter.mockRejectedValue(new Error('git config failed'));
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.cloneFilter).toBeUndefined();
  });

  it('continues when getShallowBoundaryCommits fails', async () => {
    getCloneDepth.mockResolvedValue('shallow');
    getShallowBoundaryCommits.mockRejectedValue(new Error('could not read shallow file'));
    const result = await gatherGitInfo(buildDeps(), buildInput());
    expectKind(result, 'continue');
    expect(result.output.git.shallowBoundaryCommits).toBeUndefined();
  });
});
