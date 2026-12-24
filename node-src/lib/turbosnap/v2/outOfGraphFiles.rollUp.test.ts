import { describe, expect, it } from 'vitest';

import { makeInput, projectRoot, sweep } from './__fixtures__/outOfGraphSweep';
import { OutOfGraphInput, rollUpOutOfGraphFiles } from './outOfGraphFiles';
import { InMemoryDisk } from './projectFiles.fake';

const h64ToString = (value: string) => `h(${value})`;

async function rollUp(input: OutOfGraphInput) {
  return rollUpOutOfGraphFiles(await sweep(input), h64ToString);
}

describe('rollUpOutOfGraphFiles', () => {
  it('rolls each section into its own synthetic entry', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['logo.svg'],
      },
      trackedFiles: ['/repo/tailwind.config.js'],
    };

    const rollUps = await rollUp(makeInput(disk, { externals: ['tailwind.config.js'] }));

    expect([...rollUps.keys()]).toEqual(['storybookConfigFiles', 'staticFiles', 'externals']);
  });

  it('contributes no externals entry when the globs match nothing, so a project without externals is unchanged', async () => {
    const disk: InMemoryDisk = { directories: { '/repo/packages/ui/.storybook': ['main.ts'] } };

    const rollUps = await rollUp(makeInput(disk, { externals: ['tailwind.config.js'] }));

    expect([...rollUps.keys()]).toEqual(['storybookConfigFiles']);
  });

  it('moves the externals roll-up when an external file content changes, leaving the others alone', async () => {
    const external = '/repo/tailwind.config.js';
    const disk: InMemoryDisk = {
      directories: { '/repo/packages/ui/.storybook': ['main.ts'] },
      trackedFiles: [external],
      fileHashes: { [external]: 'T1' },
    };
    const input = makeInput(disk, { externals: ['tailwind.config.js'] });
    const before = await rollUp(input);

    disk.fileHashes = { [external]: 'T2' };
    const after = await rollUp(input);

    expect(after.get('externals')).not.toBe(before.get('externals'));
    expect(after.get('storybookConfigFiles')).toBe(before.get('storybookConfigFiles'));
  });

  it('moves the externals roll-up when an external is renamed without changing its bytes', async () => {
    const disk: InMemoryDisk = {
      directories: { '/repo/packages/ui/.storybook': ['main.ts'] },
      trackedFiles: ['/repo/tailwind.config.js'],
      fileHashes: { '/repo/tailwind.config.js': 'T' },
    };
    const input = makeInput(disk, { externals: ['*.config.js'] });
    const before = await rollUp(input);

    // Same bytes under a different name is a different file to the tooling that reads it by name, so
    // path identity is hashed here as it is for the other sections.
    disk.trackedFiles = ['/repo/postcss.config.js'];
    disk.fileHashes = { '/repo/postcss.config.js': 'T' };
    const after = await rollUp(input);

    expect(after.get('externals')).not.toBe(before.get('externals'));
  });

  it('moves the externals roll-up when another tracked file starts matching, leaving the others alone', async () => {
    const disk: InMemoryDisk = {
      directories: { '/repo/packages/ui/.storybook': ['main.ts'] },
      trackedFiles: ['/repo/tailwind.config.js'],
      fileHashes: { '/repo/tailwind.config.js': 'T' },
    };
    const input = makeInput(disk, { externals: ['*.config.js'] });
    const before = await rollUp(input);

    disk.trackedFiles = ['/repo/tailwind.config.js', '/repo/postcss.config.js'];
    disk.fileHashes = { '/repo/tailwind.config.js': 'T', '/repo/postcss.config.js': 'P' };
    const after = await rollUp(input);

    expect(after.get('externals')).not.toBe(before.get('externals'));
    expect(after.get('storybookConfigFiles')).toBe(before.get('storybookConfigFiles'));
  });

  it('moves the config roll-up when a config file content changes', async () => {
    const disk: InMemoryDisk = {
      directories: { '/repo/packages/ui/.storybook': ['main.ts'] },
      fileHashes: { '/repo/packages/ui/.storybook/main.ts': 'M1' },
    };
    const input = makeInput(disk);
    const before = await rollUp(input);

    disk.fileHashes = { '/repo/packages/ui/.storybook/main.ts': 'M2' };
    const after = await rollUp(input);

    expect(after.get('storybookConfigFiles')).not.toBe(before.get('storybookConfigFiles'));
  });

  it('moves the static roll-up when a static file content changes, leaving the config roll-up alone', async () => {
    const staticFile = '/repo/packages/ui/public/logo.svg';
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts'],
        '/repo/packages/ui/public': ['logo.svg'],
      },
      fileHashes: { '/repo/packages/ui/.storybook/main.ts': 'M', [staticFile]: 'A1' },
    };
    const input = makeInput(disk, { staticDirs: [`${projectRoot}/public`] });
    const before = await rollUp(input);

    disk.fileHashes = { '/repo/packages/ui/.storybook/main.ts': 'M', [staticFile]: 'A2' };
    const after = await rollUp(input);

    expect(after.get('staticFiles')).not.toBe(before.get('staticFiles'));
    expect(after.get('storybookConfigFiles')).toBe(before.get('storybookConfigFiles'));
  });

  it('moves the static roll-up when an asset is renamed without changing its bytes', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['logo.svg'],
      },
      fileHashes: { '/repo/packages/ui/.storybook/static/logo.svg': 'A' },
    };
    const input = makeInput(disk);
    const before = await rollUp(input);

    // Same bytes at a different URL renders differently, so the multiset of contents isn't enough.
    disk.directories = {
      '/repo/packages/ui/.storybook': ['main.ts', 'static'],
      '/repo/packages/ui/.storybook/static': ['brand.svg'],
    };
    disk.fileHashes = { '/repo/packages/ui/.storybook/static/brand.svg': 'A' };
    const after = await rollUp(input);

    expect(after.get('staticFiles')).not.toBe(before.get('staticFiles'));
  });

  it('moves the static roll-up when two assets swap contents', async () => {
    const [a, b] = [
      '/repo/packages/ui/.storybook/static/a.png',
      '/repo/packages/ui/.storybook/static/b.png',
    ];
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['a.png', 'b.png'],
      },
      fileHashes: { [a]: 'A', [b]: 'B' },
    };
    const input = makeInput(disk);
    const before = await rollUp(input);

    // The multiset of contents is identical, but each URL now serves the other's bytes.
    disk.fileHashes = { [a]: 'B', [b]: 'A' };
    const after = await rollUp(input);

    expect(after.get('staticFiles')).not.toBe(before.get('staticFiles'));
  });

  it('moves the config roll-up when a config file is renamed without changing its bytes', async () => {
    const disk: InMemoryDisk = {
      directories: { '/repo/packages/ui/.storybook': ['main.ts', 'preview-head.html'] },
      fileHashes: {
        '/repo/packages/ui/.storybook/main.ts': 'M',
        '/repo/packages/ui/.storybook/preview-head.html': 'H',
      },
    };
    const input = makeInput(disk);
    const before = await rollUp(input);

    // Storybook loads config files by name, so the same bytes under a new name inject elsewhere.
    disk.directories = { '/repo/packages/ui/.storybook': ['main.ts', 'preview-body.html'] };
    disk.fileHashes = {
      '/repo/packages/ui/.storybook/main.ts': 'M',
      '/repo/packages/ui/.storybook/preview-body.html': 'H',
    };
    const after = await rollUp(input);

    expect(after.get('storybookConfigFiles')).not.toBe(before.get('storybookConfigFiles'));
  });

  it('omits a section that has no files, matching how the globals roll-up behaves', async () => {
    const disk: InMemoryDisk = {
      directories: { '/repo/packages/ui/.storybook': ['main.ts'] },
    };

    const rollUps = await rollUp(makeInput(disk));

    expect(rollUps.has('staticFiles')).toBe(false);
  });

  it('keeps both roll-ups stable when the project moves, since path identity is project-relative', async () => {
    const disk: InMemoryDisk = {
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['logo.svg'],
      },
      fileHashes: {
        '/repo/packages/ui/.storybook/main.ts': 'M',
        '/repo/packages/ui/.storybook/static/logo.svg': 'A',
      },
    };
    const before = await rollUp(makeInput(disk));

    // The project moved, so its absolute directories moved with it.
    const movedRoot = '/repo/apps/web';
    disk.directories = {
      '/repo/apps/web/.storybook': ['main.ts', 'static'],
      '/repo/apps/web/.storybook/static': ['logo.svg'],
    };
    disk.fileHashes = {
      '/repo/apps/web/.storybook/main.ts': 'M',
      '/repo/apps/web/.storybook/static/logo.svg': 'A',
    };
    const after = await rollUp(
      makeInput(disk, {
        projectRoot: movedRoot,
        configDir: `${movedRoot}/.storybook`,
        staticDirs: [`${movedRoot}/.storybook/static`],
      })
    );

    expect(after.get('storybookConfigFiles')).toBe(before.get('storybookConfigFiles'));
    expect(after.get('staticFiles')).toBe(before.get('staticFiles'));
  });
});
