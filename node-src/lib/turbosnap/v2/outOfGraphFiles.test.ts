import { describe, expect, it, vi } from 'vitest';

import {
  hashSweep,
  makeInput,
  projectRoot,
  skipNothing,
  sweep,
} from './__fixtures__/outOfGraphSweep';
import { MissingStorybookConfigError } from './outOfGraphFiles';
import { InMemoryDisk, inMemoryProjectFiles } from './projectFiles.fake';

describe('hashOutOfGraphFiles', () => {
  it('hashes only the allowlisted config files, keyed by canonical path, and skips none of the rest', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': [
          'main.ts',
          'preview.ts',
          'preview-head.html',
          'preview-body.html',
          'manager.ts',
          'manager-head.html',
          'vitest.setup.ts',
          'mocks.json',
          'nested',
        ],
        '/repo/packages/ui/.storybook/nested': ['helper.ts', 'preview.ts'],
      },
    };

    const { files, skippedFiles } = await hashSweep(makeInput(disk), (filePath) =>
      filePath.endsWith('mocks.json') ? 'untracked' : undefined
    );

    expect([...files.storybookConfigFiles.keys()].sort()).toEqual([
      './.storybook/main.ts',
      './.storybook/preview-body.html',
      './.storybook/preview-head.html',
      './.storybook/preview.ts',
    ]);
    // The rest aren't config files, so they aren't skipped either; the graph pass hashes them if a
    // story or the preview imports them.
    expect(skippedFiles.size).toBe(0);
  });

  it('gives static files their own section, even when nested in the config dir', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['mockServiceWorker.js'],
      },
    };

    const { storybookConfigFiles, staticFiles } = await sweep(makeInput(disk));

    expect([...storybookConfigFiles.keys()]).toEqual(['./.storybook/main.ts']);
    expect([...staticFiles.keys()]).toEqual(['./.storybook/static/mockServiceWorker.js']);
  });

  it('hashes a static entry that names a single file, which Storybook serves at its basename', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui': ['favicon.ico'],
        '/repo/packages/ui/.storybook': ['main.ts'],
      },
    };

    const { staticFiles } = await sweep(
      makeInput(disk, { staticDirs: [`${projectRoot}/favicon.ico`] })
    );

    expect([...staticFiles.keys()]).toEqual(['./favicon.ico']);
  });

  it('keeps config files in the config section when the config dir itself is a static dir', async () => {
    const disk: InMemoryDisk = {
      directories: { '/repo/packages/ui/.storybook': ['main.ts', 'preview.ts'] },
    };

    const { storybookConfigFiles, staticFiles } = await sweep(
      makeInput(disk, { staticDirs: [`${projectRoot}/.storybook`] })
    );

    expect([...storybookConfigFiles.keys()]).toEqual([
      './.storybook/main.ts',
      './.storybook/preview.ts',
    ]);
    expect([...staticFiles.keys()]).toEqual(['./.storybook/main.ts', './.storybook/preview.ts']);
  });

  it.each<[string, InMemoryDisk['directories']]>([
    ['is not on disk', {}],
    ['has no main config', { '/repo/packages/ui/.storybook': ['preview.ts'] }],
    [
      'only has a main config in a nested directory',
      {
        '/repo/packages/ui/.storybook': ['nested'],
        '/repo/packages/ui/.storybook/nested': ['main.ts'],
      },
    ],
  ])('refuses to sweep when the config dir %s', async (_, directories) => {
    // Storybook requires main.*, so a directory without one is not a config directory. Refusing here
    // keeps a wrong config directory from passing as one whose config files were all skipped.
    await expect(hashSweep(makeInput({ directories }), skipNothing)).rejects.toThrow(
      MissingStorybookConfigError
    );
  });

  it('keeps documentation files in a static dir', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['terms.md'],
      },
    };

    const { staticFiles } = await sweep(makeInput(disk));

    expect([...staticFiles.keys()]).toEqual(['./.storybook/static/terms.md']);
  });

  it('returns an empty static section when staticDirs is unset', async () => {
    const disk: InMemoryDisk = {
      directories: { '/repo/packages/ui/.storybook': ['main.ts'] },
    };

    const { staticFiles } = await sweep(makeInput(disk, { staticDirs: [] }));

    expect(staticFiles.size).toBe(0);
  });

  it('collects static files from every configured static directory', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts'],
        '/repo/packages/ui/public': ['logo.svg'],
        '/repo/packages/ui/assets': ['font.woff2'],
      },
    };

    const { staticFiles } = await sweep(
      makeInput(disk, { staticDirs: [`${projectRoot}/public`, `${projectRoot}/assets`] })
    );

    expect([...staticFiles.keys()]).toEqual(['./assets/font.woff2', './public/logo.svg']);
  });
});

describe('hashOutOfGraphFiles skipped files', () => {
  it('drops a static file the rule skips and records it', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts'],
        '/repo/packages/ui/public': ['logo.svg', 'bundle.css'],
      },
    };

    const { files, skippedFiles } = await hashSweep(
      makeInput(disk, { staticDirs: [`${projectRoot}/public`] }),
      (candidate) => (candidate.endsWith('bundle.css') ? 'untracked' : undefined)
    );

    expect([...files.staticFiles.keys()]).toEqual(['./public/logo.svg']);
    expect([...skippedFiles]).toEqual([['./public/bundle.css', 'untracked']]);
  });

  it('drops a config file the rule skips from the config section and records it', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'preview.ts', 'preview-head.html'],
      },
    };

    const { files, skippedFiles } = await hashSweep(makeInput(disk), (candidate) =>
      candidate.endsWith('preview-head.html') ? 'untracked' : undefined
    );

    expect([...files.storybookConfigFiles.keys()]).toEqual([
      './.storybook/main.ts',
      './.storybook/preview.ts',
    ]);
    expect([...skippedFiles]).toEqual([['./.storybook/preview-head.html', 'untracked']]);
  });

  it('drops a skipped static file that sits inside the config dir', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['logo.svg', 'bundle.css'],
      },
    };

    const { files, skippedFiles } = await hashSweep(makeInput(disk), (candidate) =>
      candidate.endsWith('bundle.css') ? 'untraced' : undefined
    );

    expect([...files.storybookConfigFiles.keys()]).toEqual(['./.storybook/main.ts']);
    expect([...files.staticFiles.keys()]).toEqual(['./.storybook/static/logo.svg']);
    expect([...skippedFiles]).toEqual([['./.storybook/static/bundle.css', 'untraced']]);
  });
});

describe('hashOutOfGraphFiles externals', () => {
  // Globs are the user's `--externals`, which v1 matches against git-root-relative changed files, so
  // the same spelling has to match here against the same universe: the git index.
  const disk: InMemoryDisk = {
    directories: { '/repo/packages/ui/.storybook': ['main.ts'] },
    trackedFiles: [
      '/repo/tailwind.config.js',
      '/repo/packages/ui/tailwind.config.js',
      '/repo/packages/ui/src/styles/main.scss',
      '/repo/packages/ui/src/Button.tsx',
    ],
  };

  it('hashes the tracked files matching a glob, keyed by canonical project-relative path', async () => {
    const { externals } = await sweep(
      makeInput(disk, { externals: ['**/*.scss', 'packages/ui/tailwind.config.js'] })
    );

    expect([...externals.keys()]).toEqual(['./src/styles/main.scss', './tailwind.config.js']);
  });

  it('matches globs against git-root-relative paths, so a file above the project is reachable', async () => {
    const { externals } = await sweep(makeInput(disk, { externals: ['tailwind.config.js'] }));

    expect([...externals.keys()]).toEqual(['../../tailwind.config.js']);
  });

  it.each([{ externals: [] }, { externals: [''] }])(
    'skips the git index for empty external patterns ($externals)',
    async (options) => {
      const projectFiles = inMemoryProjectFiles(disk);
      const trackedFiles = vi.spyOn(projectFiles, 'trackedFiles');

      const { externals } = await sweep(makeInput(disk, { ...options, projectFiles }));

      expect(externals.size).toBe(0);
      expect(trackedFiles).not.toHaveBeenCalled();
    }
  );

  it('skips an indexed path with no file on disk, such as a deleted file or a submodule root', async () => {
    const { externals } = await sweep(
      makeInput(
        { ...disk, isAbsent: (candidate) => candidate.endsWith('main.scss') },
        { externals: ['**/*.scss', 'packages/ui/tailwind.config.js'] }
      )
    );

    expect([...externals.keys()]).toEqual(['./tailwind.config.js']);
  });

  it('hashes an external file the rule skips, since v1 checks externals before it applies --untraced', async () => {
    const { files, skippedFiles } = await hashSweep(
      makeInput(disk, { externals: ['packages/ui/tailwind.config.js'] }),
      (candidate) => (candidate.endsWith('tailwind.config.js') ? 'untraced' : undefined)
    );

    expect([...files.externals.keys()]).toEqual(['./tailwind.config.js']);
    expect(skippedFiles.size).toBe(0);
  });
});
