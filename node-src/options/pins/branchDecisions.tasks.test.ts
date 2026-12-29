/**
 * What each build step decides from a branch-glob option, given the context `run()` resolved and
 * the branch gitInfo found. Each step is reached the way the pipeline reaches it today: gitInfo
 * through its step's input and the run's runtime, the later steps through their own step's input
 * after gitInfo's output is applied.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCloneDepth, getUncommittedHash, GitTimeout, openRepository } from '../../git';
import { getParentCommits } from '../../lib/baselines/getParentCommits';
import getCommitAndBranch from '../../lib/getCommitAndBranch';
import TestLogger from '../../lib/testLogger';
import { gitInfoStep } from '../../tasks/gitInfo';
import { initializeStep } from '../../tasks/initialize';
import { announceBuild } from '../../tasks/initialize/announceBuild';
import { snapshotStep } from '../../tasks/snapshot';
import { verifyStep } from '../../tasks/verify';
import { verifyBuild } from '../../tasks/verify/verifyBuild';
import type { Options } from '../../types';
import { BRANCH, BRANCH_VALUES } from './branchValues';
import { resolveThroughRun } from './runOptions';

vi.mock('../../lib/getCommitAndBranch');
// The getters gitInfo calls, so their answers come from the mocks.
vi.mock('../../git', async (importOriginal) => ({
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
vi.mock('../../lib/baselines/getParentCommits');
vi.mock('../../lib/baselines/getBaselineBuilds', () => ({ getBaselineBuilds: async () => [] }));
vi.mock('../../lib/getHasRouter');
vi.mock('../../renderer/steps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../renderer/steps')>()),
  runSteps: vi.fn(),
}));
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

const COMMIT = 'abc123';
const log = new TestLogger();

// Answers the index's queries: a passed build on this commit, so a rerun counts as a rebuild.
const client = {
  runQuery: vi.fn(async (query: string, _variables?: any) => {
    if (query.includes('SkipBuildMutation')) return true;
    if (query.includes('LastBuildQuery')) {
      return { app: { isOnboarding: false, lastBuild: { id: 'last', status: 'PASSED' } } };
    }
    if (query.includes('AnnounceBuildMutation')) return { announceBuild: { id: 'b', app: {} } };
    if (query.includes('SnapshotBuildQuery')) {
      return { app: { build: { status: 'PENDING', completedAt: 1, autoAcceptChanges: false } } };
    }
    const build = { status: 'IN_PROGRESS', features: { uiTests: true }, app: {}, startedAt: 1 };
    return { app: { build } };
  }),
};

beforeEach(() => {
  vi.mocked(getCommitAndBranch).mockResolvedValue({
    commit: COMMIT,
    committedAt: 1,
    committerName: 'n',
    committerEmail: 'e',
    branch: BRANCH,
    slug: 'my-org/my-app',
    fromCI: false,
  } as any);
  vi.mocked(getUncommittedHash).mockResolvedValue('');
  vi.mocked(getCloneDepth).mockResolvedValue('full');
  vi.mocked(getParentCommits).mockResolvedValue({
    ancestorCommits: ['parent'],
    visitedCommits: [],
  });
});

// What gitInfo returned and the context it left, for a run started with these arguments or Node
// API options. The options and runtime come from `run()` as it resolved them; the steps' services
// are stand-ins.
async function runGitInfo(input: { argv?: string[]; options?: Partial<Options> }) {
  const variables = { CHROMATIC_PROJECT_TOKEN: 'chpt_env' };
  const { ctx, errors } = await resolveThroughRun({ ...input, variables });
  if (!ctx) throw new Error(`run stopped: ${errors.join('\n')}`);
  Object.assign(ctx, {
    log,
    client,
    repository: openRepository({ log, timeout: GitTimeout.default() }),
    report: vi.fn(),
    env: { ...ctx.env, CHROMATIC_POLL_INTERVAL: 1, CHROMATIC_OUTPUT_INTERVAL: 1 },
    storybook: { projectRoot: '/repo', addons: [], refs: {} },
  });
  const result = await gitInfoStep.run(ctx as any, gitInfoStep.extractInput(ctx));
  if (result.kind === 'continue') gitInfoStep.applyOutput(ctx, result.output);
  return { ctx, result };
}

const withOptions = (options: Partial<Options>) => runGitInfo({ options });

// The context later steps start with: gitInfo ran and continued.
async function contextAfterGitInfo(input: { argv?: string[]; options?: Partial<Options> }) {
  const { ctx, result } = await runGitInfo(input);
  if (result.kind !== 'continue') throw new Error(`gitInfo stopped: ${result.kind}`);
  return ctx;
}

async function decideAutoAccept(input: { argv?: string[]; options?: Partial<Options> }) {
  const ctx = await contextAfterGitInfo(input);
  const { partialAnnounceBuildInput } = initializeStep.extractInput(ctx);
  const deps = { ...ctx, pkg: { version: '1.0.0' } } as any;
  await announceBuild(deps, { ...partialAnnounceBuildInput, runtimeMetadata: {} as any });
  const announce = client.runQuery.mock.calls.find(([query]) => query.includes('Announce'));
  return announce?.[1].input.autoAcceptChanges;
}

async function decideSkipSnapshots(input: { argv?: string[]; options?: Partial<Options> }) {
  const ctx = await contextAfterGitInfo(input);
  ctx.announcedBuild = { number: 1, reportToken: 't' } as any;
  ctx.build = undefined as any;
  // verifyStep publishes the build first, which hands verifyBuild the Storybook URL.
  const { replacementBuildIds: _, ...verifyInput } = verifyStep.extractInput(ctx);
  const storybookUrl = 'https://my-storybook';
  const { skipSnapshots } = await verifyBuild(ctx as any, { ...verifyInput, storybookUrl });
  return skipSnapshots;
}

async function decideOutcome(input: { argv?: string[]; options?: Partial<Options> }) {
  const ctx = await contextAfterGitInfo(input);
  ctx.build = { app: {}, number: 1, actualTestCount: 0, reportToken: 't' } as any;
  const result = await snapshotStep.run(ctx as any, snapshotStep.extractInput(ctx));
  if (result.kind !== 'continue') throw new Error(`snapshot stopped: ${result.kind}`);
  return result.output.outcome;
}

describe('gitInfo', () => {
  it.each(BRANCH_VALUES)('skips the build when skip is %s: %s', async (_, skip, on) => {
    const { result } = await withOptions({ skip });
    expect(result.kind === 'partial' && result.output.phase).toBe(on ? 'skip-commit' : false);
  });

  it.each(BRANCH_VALUES)(
    'reruns a passed build only when forceRebuild is %s: %s',
    async (_, forceRebuild, on) => {
      vi.mocked(getParentCommits).mockResolvedValue({
        ancestorCommits: [COMMIT],
        visitedCommits: [],
      });
      const { result } = await withOptions({ forceRebuild });
      expect(result.kind).toBe(on ? 'continue' : 'partial');
    }
  );

  it.each([...BRANCH_VALUES, ['unset', undefined, true] as const])(
    'turns TurboSnap on when onlyChanged is %s: %s',
    async (_, onlyChanged, on) => {
      const { result } = await withOptions({ onlyChanged });
      if (result.kind !== 'continue') throw new Error(`gitInfo stopped: ${result.kind}`);
      expect(!!result.output.turboSnap).toBe(on);
    }
  );

  // Typed as a branch glob, but a JavaScript caller can pass a boolean, so both are pinned.
  it.each(BRANCH_VALUES)(
    'keeps TurboSnap on unless noOnlyChanged matches, for %s: %s',
    async (_, noOnlyChanged, matches) => {
      const { result } = await withOptions({ noOnlyChanged: noOnlyChanged as string });
      if (result.kind !== 'continue') throw new Error(`gitInfo stopped: ${result.kind}`);
      expect(!!result.output.turboSnap).toBe(!matches);
    }
  );

  it.each(BRANCH_VALUES)(
    'ignores the last build on the branch when ignoreLastBuildOnBranch is %s: %s',
    async (_, ignoreLastBuildOnBranch, on) => {
      await withOptions({ ignoreLastBuildOnBranch: ignoreLastBuildOnBranch as string });
      expect(vi.mocked(getParentCommits).mock.calls[0][1].ignoreLastBuildOnBranch).toBe(on);
    }
  );
});

describe('later steps', () => {
  it.each(BRANCH_VALUES)(
    'announceBuild asks to auto-accept when autoAcceptChanges is %s: %s',
    async (_, autoAcceptChanges, on) => {
      expect(await decideAutoAccept({ options: { autoAcceptChanges } })).toBe(on);
    }
  );

  it.each(BRANCH_VALUES)(
    'verifyBuild skips snapshots when exitOnceUploaded is %s: %s',
    async (_, exitOnceUploaded, on) => {
      expect(await decideSkipSnapshots({ options: { exitOnceUploaded } })).toBe(on);
    }
  );

  it.each(BRANCH_VALUES)(
    'snapshot exits 0 on changes when exitZeroOnChanges is %s: %s',
    async (_, exitZeroOnChanges, on) => {
      const outcome = await decideOutcome({ options: { exitZeroOnChanges } });
      expect(outcome).toBe(on ? 'OK' : 'BUILD_HAS_CHANGES');
    }
  );
});

// "=true" turns each option on for main and "=false" turns it off; neither is a branch glob.
describe('"=true" and "=false" from the flags', () => {
  const BOTH = [true, false];

  it.each(BOTH)('gitInfo skips the build on --skip=%s', async (on) => {
    const { result } = await runGitInfo({ argv: [`--skip=${on}`] });
    expect(result.kind === 'partial' && result.output.phase).toBe(on ? 'skip-commit' : false);
  });

  it.each(BOTH)('gitInfo reruns a passed build on --force-rebuild=%s', async (on) => {
    vi.mocked(getParentCommits).mockResolvedValue({
      ancestorCommits: [COMMIT],
      visitedCommits: [],
    });
    const { result } = await runGitInfo({ argv: [`--force-rebuild=${on}`] });
    expect(result.kind).toBe(on ? 'continue' : 'partial');
  });

  it.each(BOTH)('announceBuild asks to auto-accept on --auto-accept-changes=%s', async (on) => {
    expect(await decideAutoAccept({ argv: [`--auto-accept-changes=${on}`] })).toBe(on);
  });

  it.each(BOTH)('verifyBuild skips snapshots on --exit-once-uploaded=%s', async (on) => {
    expect(await decideSkipSnapshots({ argv: [`--exit-once-uploaded=${on}`] })).toBe(on);
  });

  it.each(BOTH)('snapshot exits 0 on changes on --exit-zero-on-changes=%s', async (on) => {
    const outcome = await decideOutcome({ argv: [`--exit-zero-on-changes=${on}`] });
    expect(outcome).toBe(on ? 'OK' : 'BUILD_HAS_CHANGES');
  });
});

// resolveOptions reads the Node API's text through each row's fromOverride, before the decision.
describe('"true" and "false" text from run({ options })', () => {
  it.each([
    ['true', 'OK'],
    ['false', 'BUILD_HAS_CHANGES'],
  ])('snapshot outcome on changes for exitZeroOnChanges: %j', async (text, outcome) => {
    expect(await decideOutcome({ options: { exitZeroOnChanges: text } })).toBe(outcome);
  });
});
