/**
 * The mocks every `node-src/index.*.test.ts` file runs the CLI with: a fake index behind node-fetch,
 * synthetic files, and git answers, so no test reaches the network or runs git. Vitest hoists these
 * calls within this module, so importing it registers them. A test file imports it first, for its
 * side effects, so they are registered before `.` loads the modules they replace.
 */
import path from 'path';
import { Readable } from 'stream';
import { vi } from 'vitest';

import { fakeIndexResponseByOperation } from './runHarness';

vi.mock('dns');
vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return {
    ...actual,
    execa: vi.fn(() => Promise.resolve()),
  };
});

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

      const operation = Object.keys(fakeIndexResponseByOperation).find((name) =>
        query?.match(name)
      );
      if (operation) {
        return fakeIndexResponseByOperation[operation](variables);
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

vi.mock('../lib/turbosnap/stats/readStatsFile', () => ({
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
vi.mock('../git/untrackedPaths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git/untrackedPaths')>()),
  getUntrackedPaths: () => Promise.resolve({ has: () => false }),
}));
vi.mock('../git/checkout', () => ({
  assertRepository: () => Promise.resolve(),
  hasPreviousCommit: () => Promise.resolve(true),
  getBranch: vi.fn(() => Promise.resolve('branch')),
  getSlug: vi.fn(),
  getVersion: () => Promise.resolve('2.24.1'),
  getRepositoryRoot: () => Promise.resolve(process.cwd()),
  getUncommittedHash: vi.fn(() => Promise.resolve('abc123')),
  getUserEmail: () => Promise.resolve('test@test.com'),
}));

vi.mock('../git/metadata', () => ({
  getRepositoryCreationDate: () => Promise.resolve(new Date('2024-11-01')),
  getStorybookCreationDate: () => Promise.resolve(new Date('2025-11-01')),
  getNumberOfCommitters: () => Promise.resolve(17),
  getCommittedFileCount: () => Promise.resolve(100),
  getCloneDepth: () => Promise.resolve('full'),
  getCloneFilter: () => Promise.resolve('full'),
  getShallowBoundaryCommits: () => Promise.resolve([]),
}));

vi.mock('../git/history', () => ({
  getCommit: vi.fn(),
  getChangedFilesSince: () => Promise.resolve(['src/foo.stories.js']),
  findMergeBase: vi.fn(),
}));

vi.mock('../git/worktree', () => ({
  isWorkspaceClean: vi.fn(),
  isUpToDate: vi.fn(),
  getUpdateMessage: vi.fn(),
  checkoutMergeBase: vi.fn(),
  restoreWorkspace: vi.fn(),
  discardChanges: vi.fn(),
}));

vi.mock('../lib/baselines/getParentCommits', () => ({
  getParentCommits: () => Promise.resolve({ ancestorCommits: ['baseline'], visitedCommits: [] }),
}));

vi.mock('../lib/installDependencies', () => ({
  installDependencies: vi.fn(() => Promise.resolve('')),
}));

vi.mock('../lib/emailHash');

vi.mock('../lib/getHasRouter');

vi.mock('../lib/getFileHashes', () => ({
  getFileHashes: ({ files }: { files: string[] }) =>
    Promise.resolve(Object.fromEntries(files.map((f) => [f, 'hash']))),
}));

vi.mock('../lib/getPackageManager', () => ({
  getPackageManagerCommand: (_runner, args) => Promise.resolve(`pnpm ${args.join(' ')}`),
  getPackageManagerName: () => Promise.resolve('pnpm'),
  getPackageManagerRunCommand: (args) => Promise.resolve(`pnpm run ${args.join(' ')}`),
}));

vi.mock('../lib/getStorybookInfo', () => ({
  default: (_deps, projectRoot) => ({
    version: '5.1.0',
    addons: [],
    projectRoot,
    configDir: path.resolve(projectRoot, '.storybook'),
    staticDirs: [],
  }),
}));

vi.mock('../lib/uploadFiles');

vi.mock('../lib/compress', () => ({
  default: vi.fn(async () => ({ path: 'storybook.zip', size: 80 })),
}));

vi.mock('../lib/shell/shell', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/shell/shell')>();
  return {
    runCommand: (command: string, options: any) =>
      command === 'pnpm config get registry'
        ? Promise.resolve({ stdout: 'https://npm.example.com' })
        : actual.runCommand(command, options),
  };
});
