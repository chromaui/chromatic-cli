import { createAnalyticsClient as createAnalyticsClientDefault } from '@cli/analytics';
import { validateStorybookReactNativeVersion as validateStorybookReactNativeVersionDefault } from '@cli/react-native/validateStorybookVersion';
import TestLogger from '@cli/testLogger';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { userFailure } from '../../failure';
import { type BranchDecisions, keepBranchDecisions } from '../../options';
import { runSteps } from '../../renderer/steps';
import { AnnouncedBuild, RuntimeMetadata } from '../../types';
import { announceBuild as announceBuildDefault } from './announceBuild';
import { gatherEnvironment as gatherEnvironmentDefault } from './gatherEnvironment';
import { getRuntimeMetadata as getRuntimeMetadataDefault } from './getRuntimeMetadata';
import { initializeStep } from './index';

const applyInitializeOutput = initializeStep.applyOutput;
const extractInitializeInput = initializeStep.extractInput;
const initialize = initializeStep.run;

vi.mock('../../lib/react-native/validateStorybookVersion', () => ({
  validateStorybookReactNativeVersion: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@cli/analytics', () => ({
  createAnalyticsClient: vi.fn(),
}));
vi.mock('./gatherEnvironment');
vi.mock('./getRuntimeMetadata');
vi.mock('./announceBuild');

const validateStorybookReactNativeVersion = vi.mocked(validateStorybookReactNativeVersionDefault);
const createAnalyticsClient = vi.mocked(createAnalyticsClientDefault);
const gatherEnvironment = vi.mocked(gatherEnvironmentDefault);
const getRuntimeMetadata = vi.mocked(getRuntimeMetadataDefault);
const announceBuild = vi.mocked(announceBuildDefault);

const log = new TestLogger();

beforeEach(() => {
  vi.clearAllMocks();
});

describe('initialize', () => {
  const environment = { CI: 'true' };
  const runtimeMetadata: RuntimeMetadata = {
    nodePlatform: 'darwin',
    nodeVersion: '18.0.0',
    packageManager: 'npm',
    packageManagerVersion: '8.0.0',
  };
  const announcedBuild: AnnouncedBuild = {
    id: 'announced-build-id',
    number: 1,
    browsers: ['chrome'],
    status: 'ANNOUNCED',
    autoAcceptChanges: false,
    reportToken: 'report-token',
    app: { id: 'app-id', turboSnapAvailability: 'AVAILABLE', isOnboarding: false },
  };
  const partialAnnounceBuildInput = {
    git: { commit: 'abc123', parentCommits: ['def456'] },
    turboSnap: { unavailable: false },
    rebuildForBuildId: 'build-id',
    storybook: { version: '7.0.0' },
    projectMetadata: { name: 'my-project' },
    isOnboarding: false,
  } as any;
  const deps = { log } as any;
  const input = { partialAnnounceBuildInput };

  beforeEach(() => {
    gatherEnvironment.mockReturnValue(environment);
    getRuntimeMetadata.mockResolvedValue(runtimeMetadata);
    announceBuild.mockResolvedValue(announcedBuild);
  });

  it('returns continue with composed output from each subtask', async () => {
    const result = await initialize(deps, input);
    expect(result).toEqual({
      kind: 'continue',
      output: { runtimeMetadata, announcedBuild },
    });
  });

  it('announces the build with the CI environment and runtime metadata', async () => {
    const actual = await vi.importActual<typeof import('./announceBuild')>('./announceBuild');
    announceBuild.mockImplementation(actual.announceBuild);
    const runQuery = vi.fn().mockResolvedValue({ announceBuild: announcedBuild });
    const client = { runQuery };
    const storybook = { ...partialAnnounceBuildInput.storybook, projectRoot: process.cwd() };

    await initialize(
      { ...deps, client, options: {}, pkg: { version: '1.0.0' } },
      {
        partialAnnounceBuildInput: { ...partialAnnounceBuildInput, storybook },
      }
    );

    expect(runQuery).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('mutation AnnounceBuildMutation'),
      {
        input: expect.objectContaining({
          commit: 'abc123',
          rebuildForBuildId: 'build-id',
          ciVariables: environment,
          ...runtimeMetadata,
        }),
      },
      { retries: 3 }
    );
  });
});

describe('extractInitializeInput', () => {
  it('extracts announceBuild input fields from context', () => {
    const ctx = {
      git: { rootPath: '/repo', commit: 'abc123', parentCommits: ['def456'] },
      turboSnap: { unavailable: false },
      rebuildForBuildId: 'build-id',
      storybook: { version: '7.0.0' },
      projectMetadata: { name: 'my-project' },
      isOnboarding: false,
      // unrelated fields that should not be extracted
      client: {},
      options: {},
    } as any;
    keepBranchDecisions(ctx, { autoAcceptChanges: true } as BranchDecisions);

    const result = extractInitializeInput(ctx);

    expect(result).toEqual({
      partialAnnounceBuildInput: {
        git: ctx.git,
        autoAcceptChanges: true,
        turboSnap: ctx.turboSnap,
        rebuildForBuildId: ctx.rebuildForBuildId,
        storybook: ctx.storybook,
        projectMetadata: ctx.projectMetadata,
      },
    });
  });

  it('passes through undefined optional fields', () => {
    const ctx = {
      git: { commit: 'abc123' },
      storybook: { version: '7.0.0' },
      projectMetadata: { name: 'my-project' },
      isOnboarding: true,
    } as any;
    keepBranchDecisions(ctx, { autoAcceptChanges: false } as BranchDecisions);

    const result = extractInitializeInput(ctx);

    expect(result.partialAnnounceBuildInput).toMatchObject({
      git: ctx.git,
      turboSnap: undefined,
      rebuildForBuildId: undefined,
      storybook: ctx.storybook,
      projectMetadata: ctx.projectMetadata,
    });
  });
});

const makeFeatures = (overrides?: Partial<AnnouncedBuild['features']>) => ({
  uiTests: false,
  uiReview: false,
  isReactNativeApp: false,
  ...overrides,
});
const buildContext = (overrides: Record<string, any> = {}): any => ({
  log,
  git: { parentCommits: ['def456'] },
  ...overrides,
});
describe('applyInitializeOutput', () => {
  const announcedBuild = {
    id: 'announced-build-id',
    number: 1,
    browsers: ['chrome'],
    status: 'ANNOUNCED',
    autoAcceptChanges: false,
    reportToken: 'report-token',
    app: { id: 'announced-build-app-id', turboSnapAvailability: 'AVAILABLE', isOnboarding: false },
  };
  const output = {
    runtimeMetadata: {
      nodePlatform: 'darwin',
      nodeVersion: '16.13.0',
      packageManager: 'npm',
      packageManagerVersion: '8.1.2',
    } as RuntimeMetadata,
    announcedBuild: announcedBuild,
  };
  it('sets runtimeMetadata and announcedBuild on ctx from output', async () => {
    const ctx = buildContext();

    await applyInitializeOutput(ctx, output);

    expect(ctx.runtimeMetadata).toBe(output.runtimeMetadata);
    expect(ctx.announcedBuild).toBe(output.announcedBuild);
  });

  describe('ctx.isOnboarding', () => {
    it.each([
      { initial: true, appIsOnboarding: false, expected: true },
      { initial: false, appIsOnboarding: true, expected: true },
      { initial: false, appIsOnboarding: false, expected: false },
      { initial: true, appIsOnboarding: true, expected: true },
    ])(
      'is $expected when ctx.isOnboarding=$initial and app.isOnboarding=$appIsOnboarding',
      async ({ initial, appIsOnboarding, expected }) => {
        const ctx = buildContext({ isOnboarding: initial });

        await applyInitializeOutput(ctx, {
          ...output,
          announcedBuild: {
            ...announcedBuild,
            app: { ...announcedBuild.app, isOnboarding: appIsOnboarding },
          },
        });

        expect(ctx.isOnboarding).toBe(expected);
      }
    );
  });

  describe('ctx.turboSnap.unavailable', () => {
    it('does nothing when ctx.turboSnap is undefined', async () => {
      const ctx = buildContext();

      await applyInitializeOutput(ctx, output);

      expect(ctx.turboSnap).toBeUndefined();
    });

    it('leaves unavailable falsy when turboSnapAvailability is AVAILABLE', async () => {
      const ctx = buildContext({ turboSnap: {} });

      await applyInitializeOutput(ctx, {
        ...output,
        announcedBuild: {
          ...announcedBuild,
          app: { ...announcedBuild.app, turboSnapAvailability: 'AVAILABLE' },
        },
      });

      expect(ctx.turboSnap.unavailable).toBeFalsy();
    });

    it('sets unavailable=true when turboSnapAvailability is UNAVAILABLE', async () => {
      const ctx = buildContext({ turboSnap: {} });

      await applyInitializeOutput(ctx, {
        ...output,
        announcedBuild: {
          ...announcedBuild,
          app: { ...announcedBuild.app, turboSnapAvailability: 'UNAVAILABLE' },
        },
      });

      expect(ctx.turboSnap.unavailable).toBe(true);
    });
  });

  describe('noAncestorBuild warning', () => {
    it('does not warn when ctx.isOnboarding becomes true', async () => {
      const ctx = buildContext({ git: { parentCommits: undefined } });

      await applyInitializeOutput(ctx, {
        ...output,
        announcedBuild: {
          ...announcedBuild,
          app: { ...announcedBuild.app, isOnboarding: true },
        },
      });

      expect(log.warn).not.toHaveBeenCalled();
    });

    it('does not warn when parentCommits exist', async () => {
      const ctx = buildContext();

      await applyInitializeOutput(ctx, {
        ...output,
        announcedBuild: {
          ...announcedBuild,
          app: { ...announcedBuild.app, isOnboarding: false },
        },
      });

      expect(log.warn).not.toHaveBeenCalled();
    });

    it('warns when not onboarding and parentCommits is missing', async () => {
      const ctx = buildContext({ git: { parentCommits: undefined } });

      await applyInitializeOutput(ctx, {
        ...output,
        announcedBuild: {
          ...announcedBuild,
          app: { ...announcedBuild.app, isOnboarding: false },
        },
      });

      expect(log.warn).toHaveBeenCalledTimes(1);
    });

    it('warns when not onboarding and parentCommits is empty array', async () => {
      const ctx = buildContext({ git: { parentCommits: [] } });

      await applyInitializeOutput(ctx, {
        ...output,
        announcedBuild: {
          ...announcedBuild,
          app: { ...announcedBuild.app, isOnboarding: false },
        },
      });

      expect(log.warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('analytics', () => {
    it('sets ctx.analytics from createAnalyticsClient', async () => {
      const analytics = { trackEvent: vi.fn() };
      createAnalyticsClient.mockReturnValue(analytics as any);
      const ctx = buildContext();

      await applyInitializeOutput(ctx, output);

      expect(createAnalyticsClient).toHaveBeenCalledExactlyOnceWith(ctx);
      expect(ctx.analytics).toBe(analytics);
    });
  });
  it.each([
    { outputValue: undefined, expected: false },
    { outputValue: makeFeatures({ isReactNativeApp: false }), expected: false },
    { outputValue: makeFeatures({ isReactNativeApp: true }), expected: true },
  ])(
    'sets ctx.isReactNativeApp to $expected when features is $outputValue',
    async ({ outputValue, expected }) => {
      const ctx = buildContext();

      await applyInitializeOutput(ctx, {
        ...output,
        announcedBuild: { ...announcedBuild, features: outputValue },
      });

      expect(ctx.isReactNativeApp).toBe(expected);
    }
  );
  it('fails as a user error when TurboSnap is enabled for a React Native app', async () => {
    const ctx = buildContext({ turboSnap: {} });

    const failure = applyInitializeOutput(ctx, {
      ...output,
      announcedBuild: { ...announcedBuild, features: makeFeatures({ isReactNativeApp: true }) },
    });

    // A user error stays out of Sentry; 255 is the exit code this failure has always had. The
    // error keeps the fix, since Node API callers such as the Visual Tests addon show it.
    await expect(failure).rejects.toMatchObject({ name: 'TaskFailure' });
    await expect(failure).rejects.toMatchObject({
      exitCode: 255,
      userError: true,
      message: expect.stringMatching(/Remove the .*--only-changed.* flag/),
    });
    // No fatal-error block prints for a user error, so the task logs the fix at error level.
    expect(ctx.log.error).toHaveBeenCalledWith(
      expect.stringMatching(/Remove the .*--only-changed.* flag/)
    );
  });

  it.each([
    ['a React Native app', { features: makeFeatures({ isReactNativeApp: true }) }],
    [
      'a project without TurboSnap',
      { app: { ...announcedBuild.app, turboSnapAvailability: 'UNAVAILABLE' } },
    ],
  ])('turns TurboSnap that is on by default off for %s', async (_, overrides) => {
    const ctx = buildContext({ turboSnap: { byDefault: true } });

    await applyInitializeOutput(ctx, {
      ...output,
      announcedBuild: { ...announcedBuild, ...overrides },
    });

    expect(ctx.turboSnap).toBeUndefined();
  });

  describe('Storybook React Native version validation', () => {
    it('does not validate for non-React-Native apps', async () => {
      validateStorybookReactNativeVersion.mockRejectedValue(new Error('Unsupported version'));
      const ctx = buildContext();

      await expect(
        applyInitializeOutput(ctx, {
          ...output,
          announcedBuild: {
            ...announcedBuild,
            features: makeFeatures({ isReactNativeApp: false }),
          },
        })
      ).resolves.toBeUndefined();
    });

    it('propagates validation errors', async () => {
      const validationError = new Error('Unsupported Storybook React Native version');
      validateStorybookReactNativeVersion.mockRejectedValue(validationError);

      const ctx = buildContext();

      await expect(
        applyInitializeOutput(ctx, {
          ...output,
          announcedBuild: { ...announcedBuild, features: makeFeatures({ isReactNativeApp: true }) },
        })
      ).rejects.toThrow(validationError);
    });

    it('reports the version error before the TurboSnap error when both apply', async () => {
      const validationError = new Error('Unsupported Storybook React Native version');
      validateStorybookReactNativeVersion.mockRejectedValue(validationError);

      const ctx = buildContext({ turboSnap: {} });

      await expect(
        applyInitializeOutput(ctx, {
          ...output,
          announcedBuild: { ...announcedBuild, features: makeFeatures({ isReactNativeApp: true }) },
        })
      ).rejects.toThrow(validationError);
    });
  });
});

const failInitializeWith = async (error: Error) => {
  const ctx = { env: {}, log: new TestLogger(), options: {} } as any;
  const failing = {
    ...initializeStep,
    extractInput: () => ({}),
    run: () => Promise.reject(error),
  };
  await expect(runSteps(ctx, [failing])).rejects.toBe(error);
  return vi.mocked(ctx.log.info).mock.calls.map(([line]) => line);
};

describe('initialize step', () => {
  it('leaves a user error out of the failed step, since the task logs it', async () => {
    const lines = await failInitializeWith(userFailure('UNKNOWN_ERROR', 'Remove the flag'));

    expect(lines.slice(-1)).toEqual(['Initializing build failed']);
    expect(lines.join('\n')).not.toContain('Remove the flag');
  });

  it('shows any other error in the failed step', async () => {
    const lines = await failInitializeWith(new Error('Unsupported version'));

    expect(lines.slice(-2)).toEqual(['Initializing build failed', '    → Unsupported version']);
  });
});
