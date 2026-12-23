/* eslint-disable max-lines */
import dns from 'dns';
import { execa as execaDefault, parseCommandString } from 'execa';
import { rmSync, statSync } from 'fs';
import jsonfile from 'jsonfile';
import { confirm } from 'node-ask';
import fetchDefault from 'node-fetch';
import os from 'os';
import path from 'path';
import { readPackageUp } from 'read-package-up';
import { Readable } from 'stream';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { getGitInfo, run, runAll, shouldUploadMetadata } from '.';
import type { RestorePoint, Sha } from './git';
import * as checkout from './git/checkout';
import * as history from './git/history';
import * as worktree from './git/worktree';
import * as checkPackageJson from './lib/checkPackageJson';
import getEnvironment from './lib/getEnvironment';
import parseArguments from './lib/parseArguments';
import TestLogger from './lib/testLogger';
import { patchModulePath } from './lib/testUtilities';
import { uploadFiles } from './lib/uploadFiles';
import { writeChromaticDiagnostics } from './lib/writeChromaticDiagnostics';
import { Context } from './types';
import invalidPackageJson from './ui/messages/errors/invalidPackageJson';

let announcedBuild;
let publishedBuild;
let uploadedHashes;
let mockBuildFeatures;

vi.useFakeTimers();

afterEach(() => {
  // This would clear all existing timer functions
  vi.clearAllTimers();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockBuildFeatures = {
    features: { uiTests: true, uiReview: true },
    wasLimited: false,
  };
});

vi.mock('dns');
vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return {
    ...actual,
    execa: vi.fn(() => Promise.resolve()),
  };
});

const execa = vi.mocked(execaDefault);
const fetch = vi.mocked(fetchDefault);
const upload = vi.mocked(uploadFiles);

vi.mock('jsonfile', async (importOriginal) => {
  const originalModule = (await importOriginal()) as any;
  return {
    __esModule: true,
    ...originalModule,
    default: {
      ...originalModule.default,
      writeFile: vi.fn(() => Promise.resolve()),
    },
  };
});

vi.mock('node-ask');

vi.mock('node-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node-fetch')>()),
  default: vi.fn(async (url, { body } = {}) => ({
    ok: true,
    // TODO: refactor this function
    // eslint-disable-next-line complexity, max-statements
    json: async () => {
      let query: string | undefined = '';
      let variables: Record<string, any> = {};
      try {
        const data = JSON.parse(body);
        query = data.query;
        variables = data.variables;
      } catch {
        // Do nothing
      }

      if (url.match('npm.example.com')) {
        return { 'dist-tags': { latest: '5.0.0' } };
      }

      // Authenticate
      if (query?.match('CreateAppTokenMutation')) {
        return { data: { appToken: 'token' } };
      }
      if (query?.match('CreateCLITokenMutation')) {
        return { data: { cliToken: 'token' } };
      }

      if (query?.match('CLIAppInfo')) {
        return { data: { app: { features: { isReactNativeApp: false } } } };
      }

      if (query?.match('AnnounceBuildMutation')) {
        announcedBuild = variables.input;
        return {
          data: {
            announceBuild: {
              id: 'build-id',
              number: 1,
              status: 'ANNOUNCED',
              app: {
                turboSnapAvailability: 'APPLIED',
              },
            },
          },
        };
      }

      if (query?.match('PublishBuildMutation')) {
        publishedBuild = {
          id: variables.id,
          ...variables.input,
          storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
        };
        return {
          data: {
            publishBuild: {
              status: 'PUBLISHED',
              storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
            },
          },
        };
      }

      if (query?.match('StartedBuildQuery')) {
        return {
          data: {
            app: {
              build: {
                startedAt: Date.now(),
              },
            },
          },
        };
      }

      if (query?.match('VerifyBuildQuery')) {
        return {
          data: {
            app: {
              build: {
                number: 1,
                status: 'IN_PROGRESS',
                specCount: 1,
                componentCount: 1,
                storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
                webUrl: 'http://test.com',
                ...mockBuildFeatures,
                app: {
                  account: {
                    billingUrl: 'https://foo.bar',
                    exceededThreshold: false,
                    paymentRequired: false,
                    setupUrl: 'https://setup.com',
                  },
                },
                tests: [
                  {
                    spec: { name: 'name', component: { displayName: 'component' } },
                    parameters: { viewport: 320, viewportIsDefault: false },
                    mode: { name: '320px' },
                  },
                ],
                startedAt: Date.now(),
              },
            },
          },
        };
      }

      if (query?.match('SnapshotBuildQuery')) {
        return {
          data: {
            app: { build: { status: 'PENDING', changeCount: 1, completedAt: 12_345 } },
          },
        };
      }

      if (query?.match('FirstCommittedAtQuery')) {
        return { data: { app: { firstBuild: { committedAt: null } } } };
      }

      if (query?.match('HasBuildsWithCommitsQuery')) {
        return { data: { app: { hasBuildsWithCommits: [] } } };
      }

      if (query?.match('BaselineCommitsQuery')) {
        return {
          data: {
            app: {
              baselineBuilds: [
                {
                  id: 'build-id',
                  number: 1,
                  status: 'PASSED',
                  commit: 'ba5e11', // A SHA, so the CLI diffs against it rather than looking for a replacement
                  committedAt: 1234,
                  completedAt: 12_345,
                  changeCount: 1,
                },
              ],
            },
          },
        };
      }

      if (query?.match('UploadBuildMutation') || query?.match('UploadMetadataMutation')) {
        const key = query?.match('UploadBuildMutation') ? 'uploadBuild' : 'uploadMetadata';
        const contentTypes = {
          html: 'text/html',
          js: 'text/javascript',
          json: 'application/json',
          log: 'text/plain',
          ts: 'text/typescript',
          tsx: 'text/typescript',
        };
        // With --zip, the index also hands out a zip target and adds its sentinel to the list.
        const zipSentinelUrl = 'https://s3.amazonaws.com/upload/.chromatic/unpacked.txt?sig';
        return {
          data: {
            [key]: {
              info: {
                sentinelUrls: variables.zip ? [zipSentinelUrl] : [],
                targets: variables.files.map(({ filePath }) => ({
                  contentType: contentTypes[filePath.split('.').at(-1)],
                  fileKey: '',
                  filePath,
                  formAction: 'https://s3.amazonaws.com',
                  formFields: {},
                })),
                ...(variables.zip && {
                  zipTarget: {
                    contentType: 'application/zip',
                    fileKey: '',
                    filePath: 'storybook.zip',
                    formAction: 'https://s3.amazonaws.com/zip',
                    formFields: {},
                    sentinelUrl: zipSentinelUrl,
                  },
                }),
              },
              userErrors: [],
            },
          },
        };
      }

      if (query?.match('BuildUploadHashes')) {
        uploadedHashes = variables.input;
        return { data: { buildUploadHashes: { build: { turboSnapStatus: null } } } };
      }

      if (query?.match('SkipBuildMutation')) {
        return {
          data: {
            skipBuild: true,
          },
        };
      }

      if (query?.match('LastBuildQuery')) {
        return {
          data: {
            app: {
              isOnboarding: true,
            },
          },
        };
      }

      throw new Error(query ? `Unknown Query: ${query}` : `Unmocked request to ${url}`);
    },
  })),
}));

const mockStats = {
  modules: [
    {
      id: './src/foo.stories.js',
      name: './src/foo.stories.js',
      reasons: [{ moduleName: String.raw`./src sync ^\.\/(?:(?!\.)(?=.)[^/]*?\.stories\.js)$` }],
    },
    {
      id: String.raw`./src sync ^\.\/(?:(?!\.)(?=.)[^/]*?\.stories\.js)$`,
      name: String.raw`./src sync ^\.\/(?:(?!\.)(?=.)[^/]*?\.stories\.js)$`,
      reasons: [{ moduleName: './storybook-stories.js' }],
    },
  ],
};
const mockStatsFile = Readable.from([JSON.stringify(mockStats)]);

vi.mock('read-package-up', async (importOriginal) => {
  const actual = await importOriginal<typeof import('read-package-up')>();
  return { readPackageUp: vi.fn(actual.readPackageUp) };
});

vi.mock('./lib/turbosnap/stats/readStatsFile', () => ({
  readStatsFile: () => Promise.resolve(mockStats),
}));

vi.mock('fs', async (importOriginal) => {
  const originalModule = (await importOriginal()) as any;
  // TurboSnap 2.0's manifest lists the repository's own Storybook config directory, which git tracks,
  // so statSync and readdirSync read that directory from disk. Upload files keep synthetic stats.
  const { default: nodePath } = await import('path');
  const configDirectory = `${process.cwd()}/.storybook`;
  // The build also reads it relative to the working directory, for the main config.
  const isConfigPath = (path) => nodePath.resolve(String(path)).startsWith(configDirectory);
  return {
    pathExists: async () => true,
    mkdirSync: vi.fn(),
    rmSync: vi.fn(),
    readFileSync: originalModule.readFileSync,
    writeFileSync: vi.fn(),
    createReadStream: vi.fn(() => mockStatsFile),
    createWriteStream: originalModule.createWriteStream,
    readdirSync: vi.fn((path, options) =>
      isConfigPath(path)
        ? originalModule.readdirSync(path, options)
        : ['iframe.html', 'index.html', 'preview-stats.json']
    ),
    realpathSync: originalModule.realpathSync,
    stat: originalModule.stat,
    statSync: vi.fn((path) => {
      // readNearestPackageJson stats each package.json up from the working directory.
      if (path.endsWith('/package.json')) return originalModule.statSync(path);
      if (isConfigPath(path)) return originalModule.statSync(path);
      return { isDirectory: () => false, isFile: () => true, size: 42 };
    }),
    existsSync: vi.fn((path) => {
      // No chromatic config file exists in the test environment
      if (String(path).startsWith('chromatic.config.json')) return false;
      return true;
    }),
    access: vi.fn((_path, callback) => Promise.resolve(callback(undefined))),
  };
});

// The functions that run git, so no test runs it.
vi.mock('./git/untrackedPaths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./git/untrackedPaths')>()),
  getUntrackedPaths: () => Promise.resolve({ has: () => false }),
}));
vi.mock('./git/checkout', () => ({
  assertRepository: () => Promise.resolve(),
  hasPreviousCommit: () => Promise.resolve(true),
  getBranch: vi.fn(() => Promise.resolve('branch')),
  getSlug: vi.fn(),
  getVersion: () => Promise.resolve('2.24.1'),
  getRepositoryRoot: () => Promise.resolve(process.cwd()),
  getUncommittedHash: vi.fn(() => Promise.resolve('abc123')),
  getUserEmail: () => Promise.resolve('test@test.com'),
}));

vi.mock('./git/metadata', () => ({
  getRepositoryCreationDate: () => Promise.resolve(new Date('2024-11-01')),
  getStorybookCreationDate: () => Promise.resolve(new Date('2025-11-01')),
  getNumberOfCommitters: () => Promise.resolve(17),
  getCommittedFileCount: () => Promise.resolve(100),
  getCloneDepth: () => Promise.resolve('full'),
  getCloneFilter: () => Promise.resolve('full'),
  getShallowBoundaryCommits: () => Promise.resolve([]),
}));

vi.mock('./git/history', () => ({
  getCommit: vi.fn(),
  getChangedFilesSince: () => Promise.resolve(['src/foo.stories.js']),
  findMergeBase: vi.fn(),
}));

vi.mock('./git/worktree', () => ({
  isWorkspaceClean: vi.fn(),
  isUpToDate: vi.fn(),
  getUpdateMessage: vi.fn(),
  checkoutMergeBase: vi.fn(),
  restoreWorkspace: vi.fn(),
  discardChanges: vi.fn(),
}));

vi.mock('./lib/baselines/getParentCommits', () => ({
  getParentCommits: () => Promise.resolve({ ancestorCommits: ['baseline'], visitedCommits: [] }),
}));

vi.mock('./lib/installDependencies', () => ({
  installDependencies: vi.fn(() => Promise.resolve('')),
}));

const getCommit = vi.mocked(history.getCommit);
const getBranch = vi.mocked(checkout.getBranch);
const getSlug = vi.mocked(checkout.getSlug);
const isClean = vi.mocked(worktree.isWorkspaceClean);
const isUpToDate = vi.mocked(worktree.isUpToDate);
const findMergeBase = vi.mocked(history.findMergeBase);
const checkoutMergeBase = vi.mocked(worktree.checkoutMergeBase);
const restoreWorkspace = vi.mocked(worktree.restoreWorkspace);
const expectSkipNoProjectToken = (ctx: ReturnType<typeof getContext>) => {
  expect(ctx.exitCode).toBe(0);
  expect(ctx.testLogger.warnings[0]).toMatch(
    /Skipping Chromatic build locally because --skip is enabled, but no project token was available, so no build was reported to Chromatic. This may leave the Chromatic GitHub checks pending./
  );
  expect(ctx.testLogger.errors).toEqual([]);
};

vi.mock('./lib/emailHash');

vi.mock('./lib/getHasRouter');

vi.mock('./lib/getFileHashes', () => ({
  getFileHashes: ({ files }: { files: string[] }) =>
    Promise.resolve(Object.fromEntries(files.map((f) => [f, 'hash']))),
}));

vi.mock('./lib/getPackageManager', () => ({
  getPackageManagerCommand: (_runner, args) => Promise.resolve(`pnpm ${args.join(' ')}`),
  getPackageManagerName: () => Promise.resolve('pnpm'),
  getPackageManagerRunCommand: (args) => Promise.resolve(`pnpm run ${args.join(' ')}`),
}));

vi.mock('./lib/getStorybookInfo', () => ({
  default: (_deps, projectRoot) => ({
    version: '5.1.0',
    addons: [],
    projectRoot,
    configDir: path.resolve(projectRoot, '.storybook'),
    staticDirs: [],
  }),
}));

vi.mock('./lib/uploadFiles');

vi.mock('./lib/compress', () => ({
  default: vi.fn(async () => ({ path: 'storybook.zip', size: 80 })),
}));

vi.mock('./lib/shell/shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lib/shell/shell')>();
  return {
    runCommand: (command: string, options: any) =>
      command === 'pnpm config get registry'
        ? Promise.resolve({ stdout: 'https://npm.example.com' })
        : actual.runCommand(command, options),
  };
});

let processEnvironment;
beforeEach(() => {
  processEnvironment = process.env;
  process.env = {
    DISABLE_LOGGING: 'true',
    CHROMATIC_PROJECT_TOKEN: undefined,
  };
  uploadedHashes = undefined;
  execa.mockReset();
  execa.mockResolvedValue({ all: '1.2.3' } as any);
  getCommit.mockResolvedValue({
    commit: 'commit',
    committedAt: 1234,
    committerEmail: 'test@test.com',
    committerName: 'tester',
  });
  getBranch.mockResolvedValue('branch');
  getSlug.mockResolvedValue('user/repo');
  isClean.mockResolvedValue(true);
  isUpToDate.mockResolvedValue(true);
  findMergeBase.mockResolvedValue('mergebasesha' as Sha);
  checkoutMergeBase.mockResolvedValue({ branch: 'feature' } as RestorePoint);
  restoreWorkspace.mockResolvedValue();
});
afterEach(() => {
  process.env = processEnvironment;
});

const getContext = (argv: string[]): Context & { testLogger: TestLogger } => {
  const testLogger = new TestLogger();
  return {
    env: getEnvironment(),
    log: testLogger,
    testLogger,
    sessionId: ':sessionId',
    packageJson: {
      scripts: {
        storybook: 'start-storybook -p 1337',
        otherStorybook: 'start-storybook -p 7070',
        notStorybook: 'lint',
        'build-storybook': 'build-storybook',
        otherBuildStorybook: 'build-storybook',
      },
    },
    packagePath: '',
    statsPath: 'preview-stats.json',
    options: {},
    ...parseArguments(argv),
  } as any;
};

// Each way CI can hand the CLI no project token. $T is an unset or empty secret, and argv is what
// the shell passes after expanding it, so an unquoted $T leaves a bare flag.
export const NO_PROJECT_TOKEN: [way: string, argv: string[], env?: string][] = [
  ['env empty', [], ''],
  ['env unset', [], undefined],
  ['--project-token=$T', ['--project-token=']],
  ['--project-token "$T"', ['--project-token', '']],
  ['--project-token $T', ['--project-token']],
  ['-t=$T', ['-t=']],
  ['-t "$T"', ['-t', '']],
  ['-t $T', ['-t']],
];

// The ways above with other flags, putting a token flag both before and after them, because a bare
// flag reads differently at the end of argv.
const withoutProjectToken = (...flagSets: string[][]) =>
  flagSets.flatMap((flags) =>
    NO_PROJECT_TOKEN.flatMap(([way, token, environmentToken]) =>
      token.length > 0 && flags.length > 0
        ? [
            {
              way: `${way} before ${flags.join(' ')}`,
              argv: [...token, ...flags],
              env: environmentToken,
            },
            {
              way: `${way} after ${flags.join(' ')}`,
              argv: [...flags, ...token],
              env: environmentToken,
            },
          ]
        : [
            {
              way: [way, ...flags].join(' with '),
              argv: [...flags, ...token],
              env: environmentToken,
            },
          ]
    )
  );

const DEPENDABOT = 'dependabot/npm-and-yarn/storybook-8';
const SKIP_DEPENDABOT = [['--skip=dependabot/**'], ['--skip', 'dependabot/**']];

it.each(withoutProjectToken([]))('fails on missing project token ($way)', async ({ argv, env }) => {
  const ctx = getContext(argv);
  ctx.env.CHROMATIC_PROJECT_TOKEN = env;
  await runAll(ctx);
  expect(ctx.exitCode).toBe(254);
  expect(ctx.testLogger.errors[0]).toMatch(/Missing project token/);
});

it('fails with INVALID_OPTIONS when package.json has no scripts and Storybook must be built', async () => {
  const ctx = getContext(['--project-token', 'asdf1234']);
  ctx.packageJson = { name: 'my-app' };
  ctx.packagePath = '/path/to/package.json';
  // Node API callers such as the Visual Tests addon run in their own process, so the CLI must not exit it.
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  onTestFinished(() => exit.mockRestore());
  await runAll(ctx);
  expect(exit).not.toHaveBeenCalled();
  expect(ctx.exitCode).toBe(254);
  expect(ctx.testLogger.errors[0]).toContain(invalidPackageJson('/path/to/package.json'));
});

it.each(withoutProjectToken(['--skip']))(
  'returns 0 with a warning when skip is enabled and project token is missing ($way)',
  async ({ argv, env }) => {
    const ctx = getContext(argv);
    ctx.env.CHROMATIC_PROJECT_TOKEN = env;
    await runAll(ctx);
    expectSkipNoProjectToken(ctx);
  }
);

it.each(withoutProjectToken(...SKIP_DEPENDABOT))(
  'returns 0 with a warning when skip matches the current branch and project token is missing ($way)',
  async ({ argv, env }) => {
    getBranch.mockResolvedValue(DEPENDABOT);
    const ctx = getContext(argv);
    ctx.env.CHROMATIC_PROJECT_TOKEN = env;
    await runAll(ctx);
    expectSkipNoProjectToken(ctx);
  }
);

// The branch can also come from a flag or the environment, and then git's branch doesn't count.
const namedBranch = (
  branch: string
): [way: string, argv: string[], env?: Record<string, string>][] => [
  ['--branch-name <branch>', ['--branch-name', branch]],
  ['--branch-name=<branch>', [`--branch-name=${branch}`]],
  ['CHROMATIC_BRANCH', [], { CHROMATIC_SHA: 'commit', CHROMATIC_BRANCH: branch }],
];

it.each(namedBranch(DEPENDABOT))(
  'returns 0 with a warning when skip matches the branch from %s but not git, and project token is missing',
  async (_way, argv, variables) => {
    getBranch.mockResolvedValue('feature/my-branch');
    Object.assign(process.env, variables);
    const ctx = getContext(['--skip=dependabot/**', ...argv]);
    ctx.env.CHROMATIC_PROJECT_TOKEN = '';
    await runAll(ctx);
    expectSkipNoProjectToken(ctx);
  }
);

it.each(namedBranch('feature/my-branch'))(
  'fails on missing project token when skip matches git but not the branch from %s',
  async (_way, argv, variables) => {
    getBranch.mockResolvedValue(DEPENDABOT);
    Object.assign(process.env, variables);
    const ctx = getContext(['--skip=dependabot/**', ...argv]);
    ctx.env.CHROMATIC_PROJECT_TOKEN = '';
    await runAll(ctx);
    expect(ctx.exitCode).toBe(254);
    expect(ctx.testLogger.errors[0]).toMatch(/Missing project token/);
  }
);

it.each(withoutProjectToken(...SKIP_DEPENDABOT))(
  'fails on missing project token when skip does not match the current branch ($way)',
  async ({ argv, env }) => {
    getBranch.mockResolvedValue('feature/my-branch');
    const ctx = getContext(argv);
    ctx.env.CHROMATIC_PROJECT_TOKEN = env;
    await runAll(ctx);
    expect(ctx.exitCode).toBe(254);
    expect(ctx.testLogger.errors[0]).toMatch(/Missing project token/);
  }
);

it.each(withoutProjectToken(...SKIP_DEPENDABOT))(
  'fails on missing project token when branch lookup fails during skip preflight ($way)',
  async ({ argv, env }) => {
    // git's branch matches, so only the failed lookup stops the skip.
    getBranch.mockResolvedValue(DEPENDABOT);
    getCommit.mockRejectedValue(new Error('git failed'));
    const ctx = getContext(argv);
    ctx.env.CHROMATIC_PROJECT_TOKEN = env;
    await runAll(ctx);
    expect(ctx.exitCode).toBe(254);
    expect(ctx.testLogger.errors[0]).toMatch(/Missing project token/);
  }
);

it('leaves options.originalArgv out of the error passed to experimental_onTaskError', async () => {
  const ctx = getContext([]);
  const onTaskError = vi.fn();
  ctx.extraOptions = {
    originalArgv: ['--project-token', 'chpt_secret_argv_token'],
    projectId: 'kept-project-id',
    experimental_onTaskError: onTaskError,
  };

  ctx.env.CHROMATIC_PROJECT_TOKEN = '';
  await runAll(ctx);

  expect(onTaskError).toHaveBeenCalledTimes(1);
  const [[, { formattedError }]] = onTaskError.mock.calls;
  expect(formattedError).toContain('kept-project-id');
  expect(formattedError).not.toContain('originalArgv');
  expect(formattedError).not.toContain('chpt_secret_argv_token');
});

// Note this tests options errors, but not fatal task or runtime errors.
it('passes options error to experimental_onTaskError', async () => {
  const ctx = getContext([]);
  ctx.extraOptions = {
    experimental_onTaskError: vi.fn(),
  };

  ctx.env.CHROMATIC_PROJECT_TOKEN = '';
  await runAll(ctx);

  expect(ctx.extraOptions?.experimental_onTaskError).toHaveBeenCalledWith(
    expect.anything(), // Context
    expect.objectContaining({
      formattedError: expect.stringContaining('Missing project token'), // Long formatted error fatalError https://github.com/chromaui/chromatic-cli/blob/217e77671179748eb4ddb8becde78444db93d067/node-src/ui/messages/errors/fatalError.ts#L11
      originalError: expect.any(Error),
    })
  );
});

it('leaves options.env out of the error passed to experimental_onTaskError', async () => {
  const ctx = getContext([]);
  const onTaskError = vi.fn();
  ctx.extraOptions = {
    env: {
      CHROMATIC_PROJECT_TOKEN: 'chpt_secret_env_token',
      HTTPS_PROXY: 'http://user:secret-proxy-pw@proxy.example',
      SOME_OTHER_SECRET: 'secret-under-any-key',
    } as unknown as Context['env'],
    projectId: 'kept-project-id',
    experimental_onTaskError: onTaskError,
  };

  ctx.env.CHROMATIC_PROJECT_TOKEN = '';
  await runAll(ctx);

  const [[, { formattedError }]] = onTaskError.mock.calls;
  expect(formattedError).toContain('kept-project-id');
  expect(formattedError).not.toContain('chpt_secret_env_token');
  expect(formattedError).not.toContain('secret-proxy-pw');
  expect(formattedError).not.toContain('secret-under-any-key');
});

it('runs no report task on a dry run, which tests no build', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--junit-report', '--dry-run']);
  const onTaskStart = vi.fn();
  ctx.extraOptions = { experimental_onTaskStart: onTaskStart };
  await runAll(ctx);

  expect(ctx.exitCode).toBe(0);
  expect(onTaskStart).toHaveBeenCalledWith(expect.objectContaining({ task: 'snapshot' }));
  expect(onTaskStart).not.toHaveBeenCalledWith(expect.objectContaining({ task: 'report' }));
  expect(ctx.reportPath).toBeUndefined();
});

it('runs in simple situations', async () => {
  const ctx = getContext(['--project-token=asdf1234']);
  await runAll(ctx);

  expect(ctx.exitCode).toBe(1);
  expect({ ...announcedBuild, ...publishedBuild }).toMatchObject({
    branch: 'branch',
    commit: 'commit',
    committedAt: new Date(1234).toISOString(),
    parentCommits: ['baseline'],
    fromCI: false,
    packageVersion: expect.any(String),
    storybookVersion: '5.1.0',
    committerEmail: 'test@test.com',
    committerName: 'tester',
    storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
  });
});

it('reports each distinct GraphQL error when the index returns several', async () => {
  const graphqlError = {
    path: ['announceBuild'],
    locations: [{ line: 2, column: 3 }],
    extensions: { code: 'INTERNAL_SERVER_ERROR' },
  };
  const errors = [
    { ...graphqlError, message: 'First problem' },
    { ...graphqlError, message: 'First problem' },
    // Validation errors have no path or locations
    { message: 'Other problem', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } },
  ];
  const defaultFetch = fetch.getMockImplementation();
  if (!defaultFetch) throw new Error('node-fetch is not mocked');
  fetch.mockImplementation(async (url, init) => {
    if (!String(init?.body).includes('AnnounceBuildMutation')) return defaultFetch(url, init);
    return { ok: true, json: async () => ({ errors }) } as any;
  });
  onTestFinished(() => {
    fetch.mockImplementation(defaultFetch);
  });

  const ctx = getContext(['--project-token=asdf1234']);
  await runAll(ctx);

  expect(ctx.exitCode).toBe(202); // GRAPHQL_ERROR
  const [message] = ctx.testLogger.errors;
  expect(message).toContain('Failed to initialize build');
  expect(message.match(/INTERNAL_SERVER_ERROR: First problem/g)).toHaveLength(1);
  expect(message).toContain('GRAPHQL_VALIDATION_FAILED: Other problem');
});

const forbidden = { ok: false, status: 403, statusText: 'Forbidden', text: async () => '' };
// What the index returns when it can't load the project during an outage
const noApp = { ok: true, json: async () => ({ data: { app: null } }) };

/**
 * Fail one index request, then run the CLI to completion past the HTTP client's retry backoff.
 *
 * @param query The GraphQL operation to fail.
 * @param response The response to return for it, or undefined to throw an unclassified error.
 * @param flags More CLI flags to run with.
 *
 * @returns The context after the run.
 */
async function runWithFailingRequest(
  query: string,
  response?: typeof forbidden | { ok: boolean; json: () => Promise<unknown> },
  flags: string[] = []
) {
  const defaultFetch = fetch.getMockImplementation();
  if (!defaultFetch) throw new Error('node-fetch is not mocked');
  fetch.mockImplementation(async (url, init) => {
    if (!String(init?.body).includes(query)) return defaultFetch(url, init);
    if (!response) throw new Error('Something unexpected');
    return response as any;
  });
  onTestFinished(() => {
    fetch.mockImplementation(defaultFetch);
  });

  const ctx = getContext(['--project-token=asdf1234', '--junit-report', ...flags]);
  const run = { settled: false };
  const running = runAll(ctx).finally(() => (run.settled = true));
  while (!run.settled) await vi.advanceTimersByTimeAsync(1000);
  await running;
  return ctx;
}

it.each([
  {
    failure: 'an HTTP error status',
    response: forbidden,
    exitCode: 201,
    exitCodeKey: 'FETCH_ERROR',
  },
  {
    failure: 'an unclassified error',
    response: undefined,
    exitCode: 255,
    exitCodeKey: 'UNKNOWN_ERROR',
  },
])(
  'exits $exitCode and prints it in the debug block when the index fails with $failure',
  async ({ response, exitCode, exitCodeKey }) => {
    const ctx = await runWithFailingRequest('AnnounceBuildMutation', response);

    expect(ctx.exitCode).toBe(exitCode);
    const debugBlock = ctx.testLogger.errors.find((message) => message.includes('"exitCode"'));
    expect(debugBlock).toContain(`"exitCode": ${exitCode}`);
    expect(debugBlock).toContain(`"exitCodeKey": "${exitCodeKey}"`);
  }
);

it.each([
  { status: 403, statusText: 'Forbidden', proxyHint: true },
  { status: 404, statusText: 'Not Found', proxyHint: false },
])(
  "doesn't blame the connection when the index fails with $status",
  async ({ status, statusText, proxyHint }) => {
    const ctx = await runWithFailingRequest('AnnounceBuildMutation', {
      ...forbidden,
      status,
      statusText,
    });

    const message = ctx.testLogger.errors[0];
    expect(message).toContain('failed with the HTTP status below.');
    expect(message.includes('proxy or firewall')).toBe(proxyHint);
    expect(message).toContain(`Status: ${status} ${statusText}`);
    expect(message).not.toContain('Could not connect');
  }
);

it('keeps the connection and outage wording when the index fails with a 5xx', async () => {
  const ctx = await runWithFailingRequest('AnnounceBuildMutation', {
    ...forbidden,
    status: 502,
    statusText: 'Bad Gateway',
  });

  const message = ctx.testLogger.errors[0];
  expect(message).toContain(
    'Could not connect to the Chromatic API. Check your internet connection or try again later.'
  );
  expect(message).toContain('https://status.chromatic.com');
  expect(message).toContain('Status: 502 Bad Gateway');
  expect(message).not.toContain('failed with the HTTP status');
});

it.each([
  { body: 'no data', data: null },
  { body: 'empty data', data: {} },
  { body: 'no app', data: { app: null } },
])(
  'exits 201 and says Chromatic may be having trouble when the index returns $body',
  async ({ data }) => {
    const ctx = await runWithFailingRequest('LastBuildQuery', {
      ...noApp,
      json: async () => ({ data }),
    });

    expect(ctx.exitCode).toBe(201); // FETCH_ERROR
    expect(ctx.testLogger.errors[0]).toContain('Chromatic may be having trouble');
  }
);

it('exits 201 when the index returns no app for a passed build report', async () => {
  const ctx = await runWithFailingRequest('ReportQuery', noApp, ['--exit-zero-on-changes']);

  expect(ctx.exitCode).toBe(201); // FETCH_ERROR
  expect(ctx.testLogger.errors[0]).toContain('Failed to generate build report');
});

it('keeps the build result when a later index request fails with an HTTP error status', async () => {
  const ctx = await runWithFailingRequest('ReportQuery', forbidden);

  expect(ctx.exitCode).toBe(1); // BUILD_HAS_CHANGES
});

describe('with patch builds', () => {
  it('checks out the merge base before gathering git info', async () => {
    const callOrder: string[] = [];
    checkoutMergeBase.mockImplementation(async () => {
      callOrder.push('checkout');
      return { branch: 'feature' } as RestorePoint;
    });
    getCommit.mockImplementation(async () => {
      callOrder.push('getCommit');
      return {
        commit: 'commit',
        committedAt: 1234,
        committerEmail: 'test@test.com',
        committerName: 'tester',
      };
    });

    const ctx = getContext(['--project-token=asdf1234', '--patch-build=feature...main']);
    await runAll(ctx);

    expect(checkoutMergeBase).toHaveBeenCalledWith(expect.anything(), 'mergebasesha');
    expect(callOrder.indexOf('checkout')).toBeLessThan(callOrder.indexOf('getCommit'));
  });

  it('restores the original branch even when a later step fails', async () => {
    getCommit.mockRejectedValue(new Error('boom'));

    const ctx = getContext(['--project-token=asdf1234', '--patch-build=feature...main']);
    await runAll(ctx);

    expect(checkoutMergeBase).toHaveBeenCalledWith(expect.anything(), 'mergebasesha');
    expect(restoreWorkspace).toHaveBeenCalledWith(expect.anything(), { branch: 'feature' });
  });
});

it('supports projectId + userToken', async () => {
  const ctx = getContext([]);
  ctx.env.CHROMATIC_PROJECT_TOKEN = '';
  ctx.extraOptions = { projectId: 'project-id', userToken: 'user-token' };
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
});

it('returns 0 with exit-zero-on-changes', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--exit-zero-on-changes']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(0);
});

it('returns 0 with exit-once-uploaded', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--exit-once-uploaded']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(0);
});

it('returns 0 when the build is publish only', async () => {
  mockBuildFeatures = {
    features: { uiTests: false, uiReview: false },
    wasLimited: false,
  };
  const ctx = getContext(['--project-token=asdf1234']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(0);
});

it('should exit with code 0 when the current branch is skipped', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--skip=branch']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(0);
});

it('calls out to npm build script passed and uploads files', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--build-script-name=build-storybook']);
  await runAll(ctx);

  expect(execa).toHaveBeenCalledWith(
    expect.any(String),
    expect.arrayContaining(['build-storybook']),
    expect.objectContaining({})
  );

  expect(ctx.exitCode).toBe(1);
  expect(uploadFiles).toHaveBeenCalledWith(
    expect.any(Object),
    [
      {
        contentHash: 'hash',
        contentLength: 42,
        contentType: 'text/html',
        fileKey: '',
        filePath: 'iframe.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.stringMatching(/\/iframe\.html$/),
        targetPath: 'iframe.html',
      },
      {
        contentHash: 'hash',
        contentLength: 42,
        contentType: 'text/html',
        fileKey: '',
        filePath: 'index.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.stringMatching(/\/index\.html$/),
        targetPath: 'index.html',
      },
    ],
    expect.any(Function)
  );
});

it('skips building and uploads directly with storybook-build-dir', async () => {
  // Metadata upload writes a trimmed stats file into the build directory, so give it its own.
  const actualFs = await vi.importActual<typeof import('fs')>('fs');
  const buildDirectory = actualFs.mkdtempSync(path.join(os.tmpdir(), 'storybook-build-dir-'));
  onTestFinished(() => actualFs.rmSync(buildDirectory, { recursive: true, force: true }));
  const ctx = getContext(['--project-token=asdf1234', `--storybook-build-dir=${buildDirectory}`]);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
  expect(execa).not.toHaveBeenCalled();
  expect(uploadFiles).toHaveBeenCalledWith(
    expect.any(Object),
    [
      {
        contentHash: 'hash',
        contentLength: 42,
        contentType: 'text/html',
        fileKey: '',
        filePath: 'iframe.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.stringMatching(/\/iframe\.html$/),
        targetPath: 'iframe.html',
      },
      {
        contentHash: 'hash',
        contentLength: 42,
        contentType: 'text/html',
        fileKey: '',
        filePath: 'index.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.stringMatching(/\/index\.html$/),
        targetPath: 'index.html',
      },
    ],
    expect.any(Function)
  );
});

it('uploads the files without waiting on the zip sentinel when the zip upload fails', async () => {
  const respond = fetch.getMockImplementation();
  if (!respond) throw new Error('The node-fetch mock has no implementation to wrap');
  onTestFinished(() => {
    fetch.mockImplementation(respond);
  });
  fetch.mockImplementation(async (url, init) => {
    if (url === 'https://s3.amazonaws.com/zip') {
      return { ok: false, status: 413, url, text: async () => '' } as any;
    }
    // No zip was uploaded, so nothing writes its sentinel. It reads 404 in production; answering
    // ERROR makes a wait on it fail at once instead of after 3 minutes of polls.
    if (String(url).includes('unpacked.txt')) return { ok: true, text: async () => 'ERROR' } as any;
    return respond(url, init);
  });

  const ctx = getContext(['--project-token=asdf1234', '--zip']);
  ctx.env.CHROMATIC_RETRIES = 0;
  await runAll(ctx);

  const urls = fetch.mock.calls.map(([url]) => url);
  expect(urls).toContain('https://s3.amazonaws.com/zip');
  expect(urls.filter((url) => String(url).includes('unpacked.txt'))).toEqual([]);
  // The Storybook's files go up once, without a second round after a failed sentinel wait.
  const buildUploads = upload.mock.calls.filter(([, targets]) =>
    targets.some(({ targetPath }) => targetPath === 'iframe.html')
  );
  expect(buildUploads).toHaveLength(1);
  expect(ctx.exitCode).toBe(1);
});

it.each(['playwright', 'cypress', 'vitest'])('builds with $0 with --%s', async (e2ePackage) => {
  const binPath = `path/to/@chromatic-com/${e2ePackage}/bin/build-archive-storybook`;
  const revertPatch = patchModulePath(
    `@chromatic-com/${e2ePackage}/bin/build-archive-storybook`,
    binPath
  );
  onTestFinished(revertPatch);

  const ctx = getContext(['--project-token=asdf1234', `--${e2ePackage}`]);
  await runAll(ctx);
  const [cmd, ...args] = parseCommandString(`node ${binPath} --output-dir=${ctx.sourceDir}`);
  expect(execa).toHaveBeenCalledWith(cmd, args, expect.objectContaining({}));
  expect(ctx.exitCode).toBe(1);
});

it('passes autoAcceptChanges to the index', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--auto-accept-changes']);
  await runAll(ctx);
  expect(announcedBuild).toMatchObject({ autoAcceptChanges: true });
});

it('passes autoAcceptChanges to the index based on branch', async () => {
  await runAll(getContext(['--project-token=asdf1234', '--auto-accept-changes=branch']));
  expect(announcedBuild).toMatchObject({ autoAcceptChanges: true });

  await runAll(getContext(['--project-token=asdf1234', '--auto-accept-changes=wrong-branch']));
  expect(announcedBuild).toMatchObject({ autoAcceptChanges: false });
});

it('uses custom DNS server if provided', async () => {
  const ctx = getContext(['--project-token=asdf1234']);
  ctx.env.CHROMATIC_DNS_SERVERS = ['1.2.3.4'];
  await runAll(ctx);
  expect(dns.setServers).toHaveBeenCalledWith(['1.2.3.4']);
  // fetch is mocked, so call the agent's lookup ourselves to check it resolves through `dns`.
  (fetch as any).mock.calls[0][1].agent.options.lookup('index.chromatic.com', {}, vi.fn());
  expect(dns.resolve).toHaveBeenCalledWith('index.chromatic.com', expect.any(Function));
});

describe('with TurboSnap', () => {
  it('provides onlyStoryFiles to build', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--only-changed']);
    await runAll(ctx);

    expect(ctx.exitCode).toBe(1);
    expect(ctx.onlyStoryFiles).toEqual(['./src/foo.stories.js']);
    expect(publishedBuild.onlyStoryFiles).toEqual(['./src/foo.stories.js']);
  });

  it('builds the TurboSnap 2.0 manifest and uploads its hashes', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--only-changed']);
    await runAll(ctx);

    expect(uploadedHashes).toMatchObject({ buildId: 'build-id', flags: { onlyChanged: true } });
    expect(Object.keys(uploadedHashes.storyFileHashes)).not.toHaveLength(0);
  });
});

describe('in CI', () => {
  it('detects standard CI environments', async () => {
    process.env = { CI: 'true', DISABLE_LOGGING: 'true' };
    const ctx = getContext(['--project-token=asdf1234']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
  });

  it('detects CI passed as option', async () => {
    process.env = { DISABLE_LOGGING: 'true' };
    const ctx = getContext(['--project-token=asdf1234', '--ci']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
  });

  it('detects Netlify CI', async () => {
    process.env = { REPOSITORY_URL: 'foo', DISABLE_LOGGING: 'true' };
    process.stdout.isTTY = false; // vitest 2.0+ adds this property

    const ctx = getContext(['--project-token=asdf1234']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
  });

  it('detects Travis PR build, external', async () => {
    process.env = {
      CI: 'true',
      TRAVIS_EVENT_TYPE: 'pull_request',
      TRAVIS_PULL_REQUEST_SLUG: 'a',
      TRAVIS_REPO_SLUG: 'b',
      TRAVIS_PULL_REQUEST_SHA: 'travis-commit',
      TRAVIS_PULL_REQUEST_BRANCH: 'travis-branch',
      DISABLE_LOGGING: 'true',
    };
    getCommit.mockReturnValue(
      Promise.resolve({
        commit: 'travis-commit',
        committedAt: 1234,
        committerEmail: 'test@test.com',
        committerName: 'tester',
      })
    );
    const ctx = getContext(['--project-token=asdf1234']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      commit: 'travis-commit',
      branch: 'travis-branch',
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
    expect(ctx.testLogger.warnings.length).toBe(0);
  });

  it('detects Travis PR build, internal', async () => {
    process.env = {
      CI: 'true',
      TRAVIS_EVENT_TYPE: 'pull_request',
      TRAVIS_PULL_REQUEST_SLUG: 'a',
      TRAVIS_REPO_SLUG: 'a',
      TRAVIS_PULL_REQUEST_SHA: 'travis-commit',
      TRAVIS_PULL_REQUEST_BRANCH: 'travis-branch',
      DISABLE_LOGGING: 'true',
    };
    getCommit.mockReturnValue(
      Promise.resolve({
        commit: 'travis-commit',
        committedAt: 1234,
        committerEmail: 'test@test.com',
        committerName: 'tester',
      })
    );
    const ctx = getContext(['--project-token=asdf1234']);
    await runAll(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(announcedBuild).toMatchObject({
      commit: 'travis-commit',
      branch: 'travis-branch',
      fromCI: true,
    });
    expect(ctx.options.interactive).toBe(false);
    expect(ctx.testLogger.warnings.length).toBe(1);
    expect(ctx.testLogger.warnings[0]).toMatch(
      /Running on a Travis PR build from an internal branch/
    );
  });
});

it('checks for updates', async () => {
  const ctx = getContext(['--project-token=asdf1234']);
  ctx.pkg.version = '4.3.2';
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
  expect(ctx.testLogger.warnings[0]).toMatch('Using outdated package');
  expect(fetch).toHaveBeenCalledWith('https://npm.example.com/chromatic', expect.anything());
});

it('prompts you to add a script to your package.json', async () => {
  process.stdout.isTTY = true; // enable interactive mode
  const ctx = getContext(['--project-token=asdf1234']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
  expect(confirm).toHaveBeenCalled();
});

it('does not prompt you to add a script to your package.json for E2E builds', async () => {
  // The build has to get far enough to reach the check, so let it find Playwright's build script.
  onTestFinished(
    patchModulePath(
      '@chromatic-com/playwright/bin/build-archive-storybook',
      'path/to/@chromatic-com/playwright/bin/build-archive-storybook'
    )
  );
  process.stdout.isTTY = true; // enable interactive mode, where the check would prompt
  const spy = vi.spyOn(checkPackageJson, 'default');
  const ctx = getContext(['--project-token=asdf1234', '--playwright']);
  await runAll(ctx);
  expect(ctx.exitCode).toBe(1);
  expect(ctx.options.interactive).toBe(true);
  expect(spy).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

it('ctx should be JSON serializable', async () => {
  const ctx = getContext(['--project-token=asdf1234']);
  expect(() => writeChromaticDiagnostics(ctx)).not.toThrow();
});

it('should write context to chromatic-diagnostics.json if --diagnostics-file is passed', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--diagnostics-file']);
  await runAll(ctx);
  expect(jsonfile.writeFile).toHaveBeenCalledWith(
    'chromatic-diagnostics.json',
    expect.objectContaining({
      flags: expect.objectContaining({
        diagnosticsFile: '',
      }),
      options: expect.objectContaining({
        projectToken: undefined, // redacted
      }),
    }),
    { spaces: 2 }
  );
});

it('should not write context to chromatic-diagnostics.json if --diagnostics-file is not passed', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--no-upload-metadata']);
  await runAll(ctx);
  expect(jsonfile.writeFile).not.toHaveBeenCalled();
});

it('uploads metadata files by default, because TurboSnap is on', async () => {
  const ctx = getContext(['--project-token=asdf1234', '--output-dir=storybook-out']);
  await runAll(ctx);
  expect(upload.mock.calls.flatMap(([, targets]) => targets)).toEqual(
    expect.arrayContaining([expect.objectContaining({ targetPath: '.chromatic/main.ts' })])
  );
});

it('should upload metadata files if --upload-metadata is passed', async () => {
  const ctx = getContext([
    '--project-token=asdf1234',
    '--output-dir=storybook-out',
    '--upload-metadata',
    '--only-changed',
  ]);
  await runAll(ctx);
  expect(upload.mock.calls.flatMap(([, targets]) => targets)).toEqual(
    expect.arrayContaining([
      {
        contentLength: expect.any(Number),
        contentType: 'text/typescript',
        fileKey: '',
        filePath: '.chromatic/main.ts',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: '.storybook/main.ts',
        targetPath: '.chromatic/main.ts',
      },
      {
        contentLength: expect.any(Number),
        contentType: 'application/json',
        fileKey: '',
        filePath: '.chromatic/preview-stats.trimmed.json',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: 'storybook-out/preview-stats.trimmed.json',
        targetPath: '.chromatic/preview-stats.trimmed.json',
      },
      {
        contentLength: expect.any(Number),
        contentType: 'text/typescript',
        fileKey: '',
        filePath: '.chromatic/preview.ts',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: '.storybook/preview.ts',
        targetPath: '.chromatic/preview.ts',
      },
      {
        contentLength: expect.any(Number),
        contentType: 'text/html',
        fileKey: '',
        filePath: '.chromatic/index.html',
        formAction: 'https://s3.amazonaws.com',
        formFields: {},
        localPath: expect.any(String),
        targetPath: '.chromatic/index.html',
      },
    ])
  );
});

describe('log file cleanup', () => {
  it('removes the temporary log file after uploading metadata', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--upload-metadata', '--only-changed']);
    await runAll(ctx);
    expect(ctx.testLogger.removeLogFile).toHaveBeenCalled();
  });

  it('keeps an explicitly configured log file after uploading metadata', async () => {
    const ctx = getContext([
      '--project-token=asdf1234',
      '--upload-metadata',
      '--only-changed',
      '--log-file=custom.log',
    ]);
    await runAll(ctx);
    expect(ctx.testLogger.removeLogFile).not.toHaveBeenCalled();
  });
});

describe('diagnostics file cleanup', () => {
  it('removes the temporary diagnostics file after uploading metadata', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--upload-metadata', '--only-changed']);
    await runAll(ctx);
    expect(rmSync).toHaveBeenCalledWith('chromatic-diagnostics.json', { force: true });
  });

  it('keeps an explicitly configured diagnostics file after uploading metadata', async () => {
    const ctx = getContext([
      '--project-token=asdf1234',
      '--upload-metadata',
      '--only-changed',
      '--diagnostics-file=custom.json',
    ]);
    await runAll(ctx);
    expect(rmSync).not.toHaveBeenCalled();
  });

  it('keeps the default log and diagnostics files when --debug is set', async () => {
    const ctx = getContext(['--project-token=asdf1234', '--debug', '--only-changed']);
    await runAll(ctx);
    expect(rmSync).not.toHaveBeenCalled();
    expect(ctx.testLogger.removeLogFile).not.toHaveBeenCalled();
  });
});

describe('shouldUploadMetadata', () => {
  const publishedBuild = { storybookUrl: 'https://sample-storybook.dev-chromatic.com' };

  it('uploads when --upload-metadata is explicitly enabled', () => {
    const ctx = {
      options: { uploadMetadata: true },
      turboSnap: undefined,
      build: publishedBuild,
    } as any;
    expect(shouldUploadMetadata(ctx)).toBe(true);
  });

  it('does not upload when --upload-metadata is explicitly disabled, even if TurboSnap is requested', () => {
    const ctx = {
      options: { uploadMetadata: false },
      turboSnap: {},
      build: publishedBuild,
    } as any;
    expect(shouldUploadMetadata(ctx)).toBe(false);
  });

  it('uploads by default when TurboSnap is requested and the flag is unset', () => {
    const ctx = { options: {}, turboSnap: {}, build: publishedBuild } as any;
    expect(shouldUploadMetadata(ctx)).toBe(true);
  });

  it('uploads by default when TurboSnap bailed and the flag is unset', () => {
    const ctx = {
      options: {},
      turboSnap: { bailReason: { rebuild: true } },
      build: publishedBuild,
    } as any;
    expect(shouldUploadMetadata(ctx)).toBe(true);
  });

  it('uploads by default when TurboSnap is unavailable and the flag is unset', () => {
    const ctx = { options: {}, turboSnap: { unavailable: true }, build: publishedBuild } as any;
    expect(shouldUploadMetadata(ctx)).toBe(true);
  });

  it('does not upload by default when TurboSnap is disabled and the flag is unset', () => {
    const ctx = { options: {}, turboSnap: undefined, build: publishedBuild } as any;
    expect(shouldUploadMetadata(ctx)).toBe(false);
  });

  it('does not upload for an unpublished build, even if --upload-metadata is enabled', () => {
    // A build that never got published (e.g. `prepare` failed) doesn't have a storybookUrl, so
    // there's no valid location to host the metadata files.
    const ctx = { options: { uploadMetadata: true }, turboSnap: {}, build: { id: '1' } } as any;
    expect(shouldUploadMetadata(ctx)).toBe(false);
  });
});

describe('getGitInfo', () => {
  it('should retreive git info', async () => {
    const result = await getGitInfo(getContext([]));
    expect(result).toMatchObject({
      branch: 'branch',
      commit: 'commit',
      committedAt: 1234,
      committerEmail: 'test@test.com',
      committerName: 'tester',
      slug: 'user/repo',
      uncommittedHash: 'abc123',
      userEmail: 'test@test.com',
      userEmailHash: undefined,
      cloneDepth: 'full',
      cloneFilter: 'full',
    });
  });

  it("runs git with the caller's gitTimeout", async () => {
    await getGitInfo({ log: new TestLogger(), options: { gitTimeout: 50 } });
    // The repository getGitInfo opened carries the timeout.
    expect(getBranch).toHaveBeenCalledWith(expect.objectContaining({ timeout: 50 }));
  });

  it('returns an empty uncommitted hash when it cannot be computed', async () => {
    vi.mocked(checkout.getUncommittedHash).mockResolvedValueOnce(undefined);
    const result = await getGitInfo(getContext([]));
    expect(result).toMatchObject({ branch: 'branch', commit: 'commit', uncommittedHash: '' });
  });

  it('should still return getInfo if no origin url', async () => {
    getSlug.mockResolvedValue(undefined);
    const result = await getGitInfo(getContext([]));
    expect(result).toMatchObject({
      branch: 'branch',
      commit: 'commit',
      committedAt: 1234,
      committerEmail: 'test@test.com',
      committerName: 'tester',
      slug: '',
      uncommittedHash: 'abc123',
      userEmail: 'test@test.com',
      userEmailHash: undefined,
      cloneDepth: 'full',
      cloneFilter: 'full',
    });
  });
});

describe('parsing package.json', () => {
  it('should handle invalid `version` strings', async () => {
    const cwd = vi
      .spyOn(process, 'cwd')
      .mockReturnValue(path.resolve('./node-src/__mocks__/invalidPackageJson'));
    onTestFinished(() => cwd.mockRestore());

    const result = await run({ flags: { dryRun: true } });
    expect(result.code).toBeDefined();
  });

  it('fails as a user error that names the file when it is not valid JSON', async () => {
    // packages/ui has a directory named package.json, which the lookup must skip.
    const directory = path.join(import.meta.dirname, '__mocks__', 'malformedPackageJson');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(path.join(directory, 'packages', 'ui'));
    onTestFinished(() => cwd.mockRestore());

    const error = await run({ flags: { dryRun: true } }).catch((err) => err);
    expect(error).toMatchObject({ name: 'TaskFailure', userError: true });
    expect(error.message).toContain(`(line 5 column 3) in ${path.join(directory, 'package.json')}`);
  });

  it('names the file when a nearer package.json path fails to stat', async () => {
    const directory = path.join(import.meta.dirname, '__mocks__', 'malformedPackageJson');
    const decoy = path.join(directory, 'packages', 'ui', 'package.json');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(path.dirname(decoy));
    onTestFinished(() => cwd.mockRestore());
    const actualFs = await vi.importActual<typeof import('fs')>('fs');
    vi.mocked(statSync).mockImplementation(((file: string, options?: object) => {
      if (file === decoy) throw Object.assign(new Error('ELOOP'), { code: 'ELOOP' });
      return actualFs.statSync(file, options);
    }) as typeof statSync);
    onTestFinished(() => {
      vi.mocked(statSync).mockReset();
    });

    const error = await run({ flags: { dryRun: true } }).catch((err) => err);
    // The decoy is a directory, which the lookup skips without the fault, so check the fault fired.
    expect(vi.mocked(statSync).mock.results).toContainEqual({
      type: 'throw',
      value: expect.objectContaining({ code: 'ELOOP' }),
    });
    expect(error).toMatchObject({ name: 'TaskFailure', userError: true });
    expect(error.message).toContain(`(line 5 column 3) in ${path.join(directory, 'package.json')}`);
  });

  it('rethrows other errors reading it, so they are still reported', async () => {
    const readError = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    vi.mocked(readPackageUp).mockRejectedValueOnce(readError);

    await expect(run({ flags: { dryRun: true } })).rejects.toBe(readError);
  });
});

describe('Node version warning', () => {
  it('logs a warning when the current Node version is unsupported', async () => {
    vi.spyOn(process, 'versions', 'get').mockReturnValue({
      ...process.versions,
      node: '18.0.0',
    });
    const log = new TestLogger();

    await run({ flags: { dryRun: true }, options: { log } });

    expect(log.warnings.some((w) => w.includes('Unsupported Node.js version'))).toBe(true);
  });

  it('does not log a warning when the current Node version is supported', async () => {
    vi.spyOn(process, 'versions', 'get').mockReturnValue({
      ...process.versions,
      node: '22.0.0',
    });
    const log = new TestLogger();

    await run({ flags: { dryRun: true }, options: { log } });

    expect(log.warnings.some((w) => w.includes('Unsupported Node.js version'))).toBe(false);
  });
});
