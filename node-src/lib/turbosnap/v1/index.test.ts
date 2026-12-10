import * as Sentry from '@sentry/node';
import { access } from 'fs';
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Module } from '../../../types';
import { exitCodes } from '../../setExitCode';
import TestLogger from '../../testLogger';
import { traceChangedFiles as traceChangedFilesV1 } from '.';
import { classifyTagsFromError as classifyTagsFromErrorDep } from './classifyBailRootCause';
import {
  BaselineCheckoutFailedError,
  LockFileParseFailedError,
  LockFileSizeExceededError,
  LockFileUnresolvedError,
} from './errors';
import { findChangedDependencies as findChangedDependenciesDep } from './findChangedDependencies';
import { findChangedPackageFiles as findChangedPackageFilesDep } from './findChangedPackageFiles';
import { getDependentStoryFiles as getDependentStoryFilesDep } from './getDependentStoryFiles';

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(() => 'sentry-event-id'),
}));
vi.mock('fs');
vi.mock('./findChangedDependencies', async (importOriginal) => {
  const originalModule = await importOriginal<typeof import('./findChangedDependencies')>();
  return {
    ...originalModule,
    findChangedDependencies: vi.fn(),
  };
});
vi.mock('./findChangedPackageFiles');
vi.mock('./getDependentStoryFiles');
vi.mock('./classifyBailRootCause');

const getDependentStoryFiles = vi.mocked(getDependentStoryFilesDep);
const findChangedPackageFiles = vi.mocked(findChangedPackageFilesDep);
const findChangedDependencies = vi.mocked(findChangedDependenciesDep);
const classifyTagsFromError = vi.mocked(classifyTagsFromErrorDep);
const accessMock = vi.mocked(access);
const captureException = vi.mocked(Sentry.captureException);

const environment = { CHROMATIC_RETRIES: 2, CHROMATIC_OUTPUT_INTERVAL: 0 };
const log = new TestLogger();
const http = { fetch: vi.fn() };
const statsPath = '/static/preview-stats.json';
const stats = {
  modules: [
    {
      id: '../../../__mocks__/storybookBaseDir/test.ts',
      name: '../../../__mocks__/storybookBaseDir/test.ts',
    },
  ],
};

const traceChangedFiles = (ctx: any) => traceChangedFilesV1(ctx, stats, statsPath);

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  accessMock.mockImplementation((_path, callback) => Promise.resolve(callback(null)));
});

describe('traceChangedFiles', () => {
  it('does not run package dependency analysis if there are no metadata changes', async () => {
    const deps = { 123: ['./example.stories.js'] };
    getDependentStoryFiles.mockResolvedValue({
      status: 'traced',
      onlyStoryFiles: deps,
      turboSnap: {},
      untracedFiles: [],
    });

    const ctx = {
      env: environment,
      log,
      http,
      options: {},
      sourceDir: '/static/',
      fileInfo: { statsPath: '/static/preview-stats.json' },
      git: { changedFiles: ['./example.js'] },
      turboSnap: {},
    } as any;
    const result = await traceChangedFiles(ctx);

    expect(result).toStrictEqual({
      status: 'traced',
      onlyStoryFiles: deps,
      turboSnap: { previewConfigInStats: undefined },
      changedDependencyNames: undefined,
      untracedFiles: [],
    });
    expect(findChangedDependencies).not.toHaveBeenCalled();
    expect(findChangedPackageFiles).not.toHaveBeenCalled();
  });

  const findChangedDependenciesFailureCases = [
    {
      name: 'lockfileSizeExceeded',
      error: new LockFileSizeExceededError('/tmp/checkout-abc/pnpm-lock.yaml', 12_000_000),
      expectedBailReason: {
        changedPackageFiles: ['./package.json'],
        bailSubreason: 'lockfileSizeExceeded',
        lockfileKind: 'pnpm-lock.yaml',
        lockfileSizeBytes: 12_000_000,
        sentryEventId: 'sentry-event-id',
      },
      expectedKey: 'lockfileSizeExceeded',
      expectFingerprint: true,
    },
    {
      name: 'lockfileParseFailed',
      error: new LockFileParseFailedError('/tmp/checkout-abc/yarn.lock', {
        cause: new Error('inner'),
      }),
      expectedBailReason: {
        changedPackageFiles: ['./package.json'],
        bailSubreason: 'lockfileParseFailed',
        lockfileKind: 'yarn.lock',
        sentryEventId: 'sentry-event-id',
      },
      expectedKey: 'lockfileParseFailed',
      expectFingerprint: true,
    },
    {
      name: 'baselineCheckoutFailed',
      error: new BaselineCheckoutFailedError('abc:package.json'),
      expectedBailReason: {
        changedPackageFiles: ['./package.json'],
        bailSubreason: 'baselineCheckoutFailed',
        sentryEventId: 'sentry-event-id',
      },
      expectedKey: 'baselineCheckoutFailed',
      expectedFailureKind: 'baselineManifestMoved',
      expectFingerprint: true,
    },
    {
      name: 'unknown',
      error: new Error('something else'),
      expectedBailReason: {
        changedPackageFiles: ['./package.json'],
        sentryEventId: 'sentry-event-id',
      },
      expectedKey: undefined,
      expectFingerprint: false,
    },
  ];

  for (const {
    name,
    error,
    expectedBailReason,
    expectedKey,
    expectedFailureKind,
    expectFingerprint,
  } of findChangedDependenciesFailureCases) {
    it(`bails on package.json changes and tags bailReason as ${name}`, async () => {
      findChangedDependencies.mockRejectedValue(error);
      findChangedPackageFiles.mockResolvedValue(['./package.json']);
      classifyTagsFromError.mockImplementation(async (_deps, err) =>
        err instanceof BaselineCheckoutFailedError
          ? { baseline_failure_kind: 'baselineManifestMoved' }
          : undefined
      );

      const packageMetadataChanges = [{ changedFiles: ['./package.json'], commit: 'abcdef' }];
      const ctx = {
        env: environment,
        log,
        http,
        options: {},
        sourceDir: '/static/',
        fileInfo: { statsPath: '/static/preview-stats.json' },
        git: { changedFiles: ['./example.js', './package.json'], packageMetadataChanges },
        turboSnap: {},
      } as any;
      const result = await traceChangedFiles(ctx);

      expect(result).toMatchObject({
        status: 'bailed',
        turboSnap: {
          bailReason: expectedBailReason,
        },
      });
      expect(captureException).toHaveBeenCalledTimes(1);
      expect(captureException).toHaveBeenCalledWith(error, {
        tags: {
          bail_path: 'findChangedDependencies',
          ...(expectedKey && { bail_detail: expectedKey }),
          ...(expectedFailureKind && { baseline_failure_kind: expectedFailureKind }),
          turbosnap_by_default: 'false',
        },
        ...(expectFingerprint && { fingerprint: [expectedKey] }),
      });
    });
  }

  it('returns dependency changes', async () => {
    findChangedDependencies.mockResolvedValue(['moment']);
    findChangedPackageFiles.mockResolvedValue([]);
    getDependentStoryFiles.mockResolvedValue({
      status: 'traced',
      onlyStoryFiles: {},
      turboSnap: {},
      untracedFiles: [],
    });

    const packageMetadataChanges = [{ changedFiles: ['./package.json'], commit: 'abcdef' }];
    const ctx = {
      env: environment,
      log,
      http,
      options: {},
      sourceDir: '/static/',
      fileInfo: { statsPath: '/static/preview-stats.json' },
      git: { changedFiles: ['./example.js', './package.json'], packageMetadataChanges },
      turboSnap: {},
    } as any;
    const result = await traceChangedFiles(ctx);

    expect(result).toMatchObject({
      status: 'traced',
      changedDependencyNames: ['moment'],
    });
    expect(ctx.git.changedDependencyNames).toBeUndefined();
  });

  describe('when an E2E package changed', () => {
    const packageMetadataChanges = [
      { changedFiles: ['package-lock.json', 'package.json'], commit: 'abcdef' },
      { changedFiles: ['package-lock.json', 'packages/app/package.json'], commit: 'fedcba' },
    ];
    const e2eContext = (options: Record<string, boolean>) =>
      ({
        env: environment,
        log,
        http,
        options,
        sourceDir: '/static/',
        fileInfo: { statsPath: '/static/preview-stats.json' },
        git: {
          changedFiles: ['package-lock.json', 'package.json', 'src/Button.tsx'],
          packageMetadataChanges,
        },
        turboSnap: {},
      }) as any;

    beforeEach(() => {
      getDependentStoryFiles.mockResolvedValue({
        status: 'traced',
        onlyStoryFiles: {},
        turboSnap: {},
        untracedFiles: [],
      });
    });

    describe.each(['vitest', 'playwright', 'cypress'])('@chromatic-com/%s', (framework) => {
      beforeEach(() => {
        findChangedDependencies.mockResolvedValue(['react', `@chromatic-com/${framework}`]);
      });

      it(`bails on a --${framework} build`, async () => {
        const result = await traceChangedFiles(e2eContext({ [framework]: true }));

        expect(result).toMatchObject({
          status: 'bailed',
          turboSnap: {
            bailReason: {
              changedPackageFiles: [
                'package-lock.json',
                'package.json',
                'packages/app/package.json',
              ],
            },
          },
        });
        expect(getDependentStoryFiles).not.toHaveBeenCalled();
      });

      it.each([
        ['a Storybook build', {}],
        ["another framework's build", { [framework === 'vitest' ? 'playwright' : 'vitest']: true }],
      ])('traces %s', async (_name, options) => {
        const result = await traceChangedFiles(e2eContext(options));

        expect(result).toMatchObject({ status: 'traced' });
        expect(getDependentStoryFiles).toHaveBeenCalled();
      });
    });
  });

  it('throws an error if storybookBaseDir is incorrect', async () => {
    const deps = { 123: ['./example.stories.js'] };
    findChangedDependencies.mockResolvedValue([]);
    findChangedPackageFiles.mockResolvedValue([]);
    getDependentStoryFiles.mockResolvedValue({
      status: 'traced',
      onlyStoryFiles: deps,
      turboSnap: {},
      untracedFiles: [],
    });
    accessMock.mockImplementation((_path, callback) =>
      Promise.resolve(callback(new Error('some error')))
    );

    const ctx = {
      env: environment,
      log,
      http,
      options: { storybookBaseDir: '/wrong' },
      sourceDir: '/static/',
      fileInfo: { statsPath: '/static/preview-stats.json' },
      git: { changedFiles: ['./example.js'] },
      turboSnap: {},
    } as any;
    await expect(traceChangedFiles(ctx)).rejects.toMatchObject({
      exitCode: exitCodes.INVALID_OPTIONS,
      userError: true,
    });
  });

  it('continues story file tracing if no dependencies are changed in package.json (fallback scenario)', async () => {
    const deps = { 123: ['./example.stories.js'] };
    findChangedDependencies.mockRejectedValue(new Error('no lockfile'));
    findChangedPackageFiles.mockResolvedValue([]); // no dependency changes
    getDependentStoryFiles.mockResolvedValue({
      status: 'traced',
      onlyStoryFiles: deps,
      turboSnap: {},
      untracedFiles: [],
    });

    const packageMetadataChanges = [{ changedFiles: ['./package.json'], commit: 'abcdef' }];
    const ctx = {
      env: environment,
      log,
      http,
      options: {},
      sourceDir: '/static/',
      fileInfo: { statsPath: '/static/preview-stats.json' },
      git: { changedFiles: ['./example.js', './package.json'], packageMetadataChanges },
      turboSnap: {},
    } as any;
    const result = await traceChangedFiles(ctx);

    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: deps,
      turboSnap: {}, // checking there is no bailReason set
    });
    expect(findChangedPackageFiles).toHaveBeenCalledWith(ctx, packageMetadataChanges);
  });

  it('does not set bailReason or capture to Sentry when findChangedDependencies fails but findChangedPackageFiles is empty', async () => {
    const error = new LockFileSizeExceededError('/tmp/x', 999);
    findChangedDependencies.mockRejectedValue(error);
    findChangedPackageFiles.mockResolvedValue([]);
    getDependentStoryFiles.mockResolvedValue({
      status: 'traced',
      onlyStoryFiles: {},
      turboSnap: {},
      untracedFiles: [],
    });

    const packageMetadataChanges = [{ changedFiles: ['./package.json'], commit: 'abcdef' }];
    const ctx = {
      env: environment,
      log,
      http,
      options: {},
      sourceDir: '/static/',
      fileInfo: { statsPath: '/static/preview-stats.json' },
      git: { changedFiles: ['./example.js', './package.json'], packageMetadataChanges },
      turboSnap: {},
    } as any;
    const result = await traceChangedFiles(ctx);

    expect(result).toMatchObject({
      status: 'traced',
      turboSnap: {}, // checking there is no bailReason set
    });
    expect(captureException).not.toHaveBeenCalled();
  });

  it('bails on the lockfile, without asking package.json or Sentry, when the lockfile parser cannot resolve a dependency', async () => {
    findChangedDependencies.mockRejectedValue(
      new LockFileUnresolvedError('web/packages/ui/package.json', 'web/package-lock.json')
    );
    // Only the lockfile changed, so the package.json fallback would find nothing.
    findChangedPackageFiles.mockResolvedValue([]);

    const packageMetadataChanges = [{ changedFiles: ['web/package-lock.json'], commit: 'abcdef' }];
    const ctx = {
      env: environment,
      log,
      http,
      options: {},
      sourceDir: '/static/',
      fileInfo: { statsPath: '/static/preview-stats.json' },
      git: { changedFiles: ['web/package-lock.json'], packageMetadataChanges },
      turboSnap: {},
    } as any;

    const result = await traceChangedFiles(ctx);

    expect(result).toMatchObject({
      status: 'bailed',
      turboSnap: { bailReason: { changedPackageFiles: ['web/package-lock.json'] } },
    });
    expect(captureException).not.toHaveBeenCalled();
    expect(findChangedPackageFiles).not.toHaveBeenCalled();
    expect(getDependentStoryFiles).not.toHaveBeenCalled();
  });

  it('bails without mutating ctx when package files changed', async () => {
    findChangedDependencies.mockRejectedValue(new Error('no lockfile'));
    findChangedPackageFiles.mockResolvedValue(['./package.json']);

    const packageMetadataChanges = [{ changedFiles: ['./package.json'], commit: 'abcdef' }];
    const ctx = {
      env: environment,
      log,
      http,
      options: {},
      sourceDir: '/static/',
      fileInfo: { statsPath: '/static/preview-stats.json' },
      git: { changedFiles: ['./example.js', './package.json'], packageMetadataChanges },
      turboSnap: {},
    } as any;

    const result = await traceChangedFiles(ctx);

    expect(result.status).toBe('bailed');
    expect(ctx.turboSnap.bailReason).toBeUndefined();
    expect(ctx.git.changedDependencyNames).toBeUndefined();
  });

  describe('previewConfigInStats', () => {
    let projectRoot: string;
    beforeEach(async () => {
      projectRoot = await mkdtemp(path.join(tmpdir(), 'chromatic-preview-config-'));
      await mkdir(path.join(projectRoot, 'config/sb'), { recursive: true });
      await writeFile(path.join(projectRoot, 'config/sb/main.ts'), '');
      getDependentStoryFiles.mockResolvedValue({
        status: 'traced',
        onlyStoryFiles: {},
        turboSnap: {},
        untracedFiles: [],
      });
    });
    afterEach(async () => {
      await rm(projectRoot, { recursive: true, force: true });
    });

    const trace = (modules: Module[], git = {}) =>
      traceChangedFilesV1(
        {
          env: environment,
          log,
          http,
          options: {},
          storybook: { projectRoot, configDir: path.join(projectRoot, 'config/sb') },
          git: { rootPath: projectRoot, changedFiles: ['src/Button.tsx'], ...git },
          turboSnap: {},
        } as any,
        { modules },
        statsPath
      );

    it('is true when the stats file has the preview config, even concatenated', async () => {
      await writeFile(path.join(projectRoot, 'config/sb/preview.tsx'), '');
      const result = await trace([
        { id: '1', name: './config/sb/preview.tsx + 2 modules' },
        { id: '2', name: './src/Button.tsx' },
      ]);
      expect(result).toMatchObject({ turboSnap: { previewConfigInStats: true } });
    });

    it('is true when the stats file names the preview config only as an importer, as Vite does', async () => {
      await writeFile(path.join(projectRoot, 'config/sb/preview.tsx'), '');
      const result = await trace([
        {
          id: '1',
          name: './config/sb/decorator.ts',
          reasons: [{ moduleName: './config/sb/preview.tsx' }],
        },
      ]);
      expect(result).toMatchObject({ turboSnap: { previewConfigInStats: true } });
    });

    it('is false when the config dir has a preview config the stats file lacks', async () => {
      await writeFile(path.join(projectRoot, 'config/sb/preview.tsx'), '');
      const result = await trace([
        // A preview outside the config dir doesn't count.
        { id: '1', name: './node_modules/@storybook/react/dist/preview.js' },
        { id: '2', name: './config/sb/mocks/preview.ts' },
      ]);
      expect(result).toMatchObject({ turboSnap: { previewConfigInStats: false } });
    });

    it('is not set when the config dir has no preview config', async () => {
      const result = await trace([{ id: '1', name: './config/sb/preview.tsx' }]);
      expect(result).toMatchObject({ turboSnap: { previewConfigInStats: undefined } });
    });

    it('is set when TurboSnap bails on changed package files', async () => {
      await writeFile(path.join(projectRoot, 'config/sb/preview.tsx'), '');
      findChangedDependencies.mockRejectedValue(new Error('no lockfile'));
      findChangedPackageFiles.mockResolvedValue(['./package.json']);
      const result = await trace([{ id: '1', name: './src/Button.tsx' }], {
        packageMetadataChanges: [{ changedFiles: ['./package.json'], commit: 'abcdef' }],
      });
      expect(result).toMatchObject({
        status: 'bailed',
        turboSnap: { previewConfigInStats: false },
      });
    });
  });
});
