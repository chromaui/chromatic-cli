import * as Sentry from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';

import { exitCodes } from '../failure/exitCodes';
import storybookInfo from '../lib/getStorybookInfo';
import { getStorybookProjectRoot } from '../lib/getStorybookProjectRoot';
import { Deps, Storybook } from '../types';
import { storybookInfoStep } from './storybookInfo';

const applyStorybookInfoOutput = storybookInfoStep.applyOutput;
const setStorybookInfo = storybookInfoStep.run;

vi.mock('../lib/getStorybookInfo');
vi.mock('../lib/getStorybookProjectRoot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/getStorybookProjectRoot')>()),
  getStorybookProjectRoot: vi.fn(),
}));
vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
  setTag: vi.fn(),
  setContext: vi.fn(),
}));

const getStorybookInfo = vi.mocked(storybookInfo);
const mockedGetStorybookProjectRoot = vi.mocked(getStorybookProjectRoot);
const mockedSentrySetTag = vi.mocked(Sentry.setTag);
const mockedSentrySetContext = vi.mocked(Sentry.setContext);

type StorybookInfoStepDeps = Pick<Deps, 'log' | 'options' | 'env' | 'packageJson'>;

const buildDeps = (overrides: Partial<StorybookInfoStepDeps> = {}): StorybookInfoStepDeps =>
  ({
    log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    options: { buildScriptName: 'build-storybook' },
    env: {},
    packageJson: { scripts: { 'build-storybook': 'build-storybook' } },
    ...overrides,
  }) as StorybookInfoStepDeps;

const buildStorybook = (overrides: Partial<Storybook> = {}): Storybook => ({
  version: '1.0.0',
  projectRoot: '/repo/packages/sb',
  configDir: '/repo/packages/sb/.storybook',
  staticDirs: ['/repo/packages/sb/public'],
  addons: [],
  ...overrides,
});

describe('setStorybookInfo', () => {
  it('returns the complete Storybook information for the absolute project root', async () => {
    const storybook = buildStorybook({
      projectRoot: '/some/git/root/packages/sb',
      configDir: '/some/git/root/packages/sb/.storybook-custom',
      staticDirs: ['/some/git/root/packages/sb/public'],
    });
    getStorybookInfo.mockResolvedValue(storybook);
    mockedGetStorybookProjectRoot.mockReturnValue('/some/git/root/packages/sb');

    const result = await setStorybookInfo(buildDeps(), {
      gitRootPath: '/some/git/root',
      isReactNativeApp: false,
    });

    expect(result).toEqual({
      kind: 'continue',
      output: { storybook },
    });
  });

  it('passes gitRootPath through to getStorybookProjectRoot', async () => {
    getStorybookInfo.mockResolvedValue(buildStorybook({ projectRoot: '/repo/root/override' }));
    mockedGetStorybookProjectRoot.mockReturnValue('/repo/root/override');

    await setStorybookInfo(
      buildDeps({
        options: { buildScriptName: 'build-storybook', storybookBaseDir: 'override' } as any,
      }),
      { gitRootPath: '/repo/root', isReactNativeApp: false }
    );

    expect(mockedGetStorybookProjectRoot).toHaveBeenCalledWith({
      storybookBaseDir: 'override',
      gitRootPath: '/repo/root',
    });
  });

  it('returns resolved paths when no optional Storybook metadata is discovered', async () => {
    const storybook = {
      projectRoot: '/repo/root',
      configDir: '/repo/root/.storybook',
      staticDirs: [],
    };
    getStorybookInfo.mockResolvedValue(storybook);
    mockedGetStorybookProjectRoot.mockReturnValue('/repo/root');

    const result = await setStorybookInfo(buildDeps(), {
      gitRootPath: '/repo/root',
      isReactNativeApp: false,
    });

    expect(result).toEqual({ kind: 'continue', output: { storybook } });
  });

  it('skips the build script check for react-native apps', async () => {
    getStorybookInfo.mockResolvedValue(buildStorybook());
    mockedGetStorybookProjectRoot.mockReturnValue('/repo/root');

    await expect(
      setStorybookInfo(buildDeps({ options: {} as any, packageJson: {} }), {
        gitRootPath: '/repo/root',
        isReactNativeApp: true,
      })
    ).resolves.not.toThrow();
  });

  it('logs missingBuildScriptName and fails as an invalid option when the build script is absent', async () => {
    const deps = buildDeps({
      options: { buildScriptName: 'build-sb' } as any,
      packageJson: { scripts: { 'build-storybook': 'storybook build' } },
    });

    const error = await setStorybookInfo(deps, {
      gitRootPath: '/repo/root',
      isReactNativeApp: false,
    }).catch((error_) => error_);

    expect(error.name).toBe('TaskFailure');
    expect(error).toMatchObject({
      message: 'Build script "build-sb" not found in package.json',
      exitCode: exitCodes.INVALID_OPTIONS,
      userError: true,
    });
    expect(deps.log.error).toHaveBeenCalledWith(expect.stringContaining('--build-script-name'));
    expect(deps.log.error).toHaveBeenCalledWith(expect.stringContaining('"build-sb"'));
  });
});

describe('applyStorybookInfoOutput', () => {
  it('assigns the storybook output onto ctx', () => {
    const ctx = {} as any;
    const storybook = buildStorybook();

    applyStorybookInfoOutput(ctx, { storybook });

    expect(ctx.storybook).toBe(storybook);
  });

  it('tags the Sentry scope with the Storybook version', () => {
    mockedSentrySetTag.mockClear();
    applyStorybookInfoOutput({} as any, { storybook: buildStorybook({ version: '7.6.1' }) });

    expect(mockedSentrySetTag).toHaveBeenCalledWith('storybookVersion', '7.6.1');
  });

  it('does not set a Sentry version tag when the version is missing', () => {
    mockedSentrySetTag.mockClear();
    applyStorybookInfoOutput({} as any, {
      storybook: buildStorybook({ version: undefined }),
    });

    expect(mockedSentrySetTag).not.toHaveBeenCalled();
  });

  it('attaches Storybook metadata without absolute paths as Sentry context', () => {
    mockedSentrySetContext.mockClear();
    const storybook = buildStorybook();

    applyStorybookInfoOutput({} as any, { storybook });

    expect(mockedSentrySetContext).toHaveBeenCalledWith('storybook', {
      version: '1.0.0',
      addons: [],
    });
  });
});
