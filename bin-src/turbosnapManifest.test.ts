import {
  buildManifest,
  readIndexedStoryFiles,
  serializeManifest,
} from '@cli/turbosnap/v2/manifest';
import { realProjectFiles } from '@cli/turbosnap/v2/projectFiles';
import { existsSync } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getRepositoryRoot } from '../node-src/git/git';
import TestLogger from '../node-src/lib/testLogger';
import { readStatsFile } from '../node-src/tasks/readStatsFile';
import { main } from './turbosnapManifest';

const testLogger = new TestLogger();
const manifest = { storybookHash: 'abc' };
const serialized = { storybookHash: 'abc', storyFiles: {} };
const projectFiles = { readFile: vi.fn() };

vi.mock('fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs')>()),
  existsSync: vi.fn(() => true),
}));

vi.mock('@cli/turbosnap/v2/manifest', () => ({
  buildManifest: vi.fn(() => manifest),
  readIndexedStoryFiles: vi.fn(() => ['./a.stories.json']),
  serializeManifest: vi.fn(() => serialized),
}));

vi.mock('@cli/turbosnap/v2/projectFiles', () => ({
  realProjectFiles: vi.fn(() => projectFiles),
}));

vi.mock('../node-src/git/git', () => ({
  getRepositoryRoot: vi.fn(() => '/repo'),
}));

vi.mock('../node-src/tasks/readStatsFile', () => ({
  readStatsFile: vi.fn(() => ({ modules: [] })),
}));

vi.mock('../node-src/lib/log', () => ({
  createLogger: vi.fn(() => testLogger),
}));

beforeEach(() => {
  vi.spyOn(process, 'cwd').mockReturnValue('/repo');
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('turbosnap-manifest', () => {
  it('builds the manifest from the default stats file in the current directory', async () => {
    await main([]);

    expect(readStatsFile).toHaveBeenCalledWith('/repo/storybook-static/preview-stats.json');
    expect(buildManifest).toHaveBeenCalledWith(
      { modules: [] },
      {
        log: testLogger,
        projectRoot: '/repo',
        gitRoot: '/repo',
        untraced: [],
        configDir: '/repo/.storybook',
        staticDirs: [],
        externals: [],
        stripTypes: false,
        projectFiles,
      }
    );
    expect(realProjectFiles).toHaveBeenCalled();
  });

  it('strips types before hashing when CHROMATIC_TURBOSNAP_STRIP_TYPES is true', async () => {
    // The environment is read when getEnvironment loads, so the command is loaded afresh.
    vi.stubEnv('CHROMATIC_TURBOSNAP_STRIP_TYPES', 'true');
    vi.resetModules();
    try {
      const { main: freshMain } = await import('./turbosnapManifest');
      const { buildManifest: freshBuildManifest } = await import('@cli/turbosnap/v2/manifest');

      await freshMain([]);

      expect(freshBuildManifest).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ stripTypes: true })
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('resolves the project root from --storybook-base-dir, relative to the repository root', async () => {
    await main(['-b', 'packages/ui']);

    expect(getRepositoryRoot).toHaveBeenCalled();
    expect(readStatsFile).toHaveBeenCalledWith(
      '/repo/packages/ui/storybook-static/preview-stats.json'
    );
    expect(buildManifest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        projectRoot: '/repo/packages/ui',
        configDir: '/repo/packages/ui/.storybook',
      })
    );
  });

  it('resolves the project root from STORYBOOK_BASE_DIR when no flag is passed', async () => {
    vi.stubEnv('STORYBOOK_BASE_DIR', 'packages/ui');
    vi.resetModules();

    // The env var is read when the module loads, so this command needs its own import.
    const { main: mainWithEnvironment } = await import('./turbosnapManifest');
    await mainWithEnvironment([]);

    expect(buildManifest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ projectRoot: '/repo/packages/ui' })
    );

    vi.unstubAllEnvs();
  });

  it('resolves each --static-dir against the project root', async () => {
    await main(['-b', 'packages/ui', '--static-dir', 'public,assets/images']);

    expect(buildManifest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        staticDirs: ['/repo/packages/ui/public', '/repo/packages/ui/assets/images'],
      })
    );
  });

  it('passes --externals globs through verbatim, since they are patterns matched against git-root-relative paths rather than paths to resolve', async () => {
    await main([
      '-b',
      'packages/ui',
      '--externals',
      'tailwind.config.js',
      '--externals',
      '**/*.scss',
    ]);

    expect(buildManifest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ externals: ['tailwind.config.js', '**/*.scss'] })
    );
  });

  it('keeps a brace glob whole', async () => {
    await main(['--externals', '*.{css,scss}']);

    expect(buildManifest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ externals: ['*.{css,scss}'] })
    );
  });

  it('builds a Vitest manifest from @chromatic-com/vitest with --vitest, reading the index.json next to the stats', async () => {
    await main(['--vitest', '-s', 'dist/stats.json']);

    expect(readIndexedStoryFiles).toHaveBeenCalledWith('/repo/dist', projectFiles);
    expect(buildManifest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        e2ePackage: '@chromatic-com/vitest',
        indexedStoryFiles: ['./a.stories.json'],
      })
    );
  });

  it('resolves --config-dir and --stats-file against the project root', async () => {
    await main(['-c', 'config/storybook', '-s', 'dist/stats.json']);

    expect(readStatsFile).toHaveBeenCalledWith('/repo/dist/stats.json');
    expect(buildManifest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ configDir: '/repo/config/storybook' })
    );
  });

  it('passes each --untraced glob through as given, since they are relative to the repository root', async () => {
    await main([
      '-b',
      'packages/ui',
      '-u',
      'packages/ui/src/generated/**',
      '--untraced',
      '**/*.css',
    ]);

    expect(buildManifest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        gitRoot: '/repo',
        untraced: ['packages/ui/src/generated/**', '**/*.css'],
      })
    );
  });

  it('writes the serialized manifest to stdout', async () => {
    await main([]);

    expect(serializeManifest).toHaveBeenCalledWith(manifest);
    expect(process.stdout.write).toHaveBeenCalledWith(JSON.stringify(serialized, undefined, 2));
  });

  it('names the missing stats file and prints the help, without building anything', async () => {
    vi.mocked(existsSync).mockReturnValueOnce(false);

    const failure = main(['-s', 'dist/stats.json']);

    await expect(failure).rejects.toThrow('No stats file at /repo/dist/stats.json');
    await expect(failure).rejects.toThrow('--stats-file');
    expect(buildManifest).not.toHaveBeenCalled();
  });

  it('fails without printing a manifest when building the manifest fails', async () => {
    vi.mocked(buildManifest).mockRejectedValueOnce(new Error('bad stats file'));

    await expect(main([])).rejects.toThrow('bad stats file');

    expect(process.stdout.write).not.toHaveBeenCalled();
  });
});
