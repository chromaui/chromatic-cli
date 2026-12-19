// @ts-expect-error - mocked in tests
import * as sbReactNative from '@storybook/react-native/node';
import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isDirectory as isDirectoryMock } from '../pathKind';
import TestLogger from '../testLogger';
import { generateManifest } from './generateManifest';

// Mock all the necessary bits for importing in a Storybook 10+ project
vi.mock('node:module', () => ({
  createRequire: vi.fn().mockReturnValue({
    resolve: vi.fn().mockReturnValue('/fake/path/to/@storybook/react-native/node'),
  }),
}));

vi.mock('node:url', () => ({
  pathToFileURL: vi.fn().mockReturnValue({ href: '@storybook/react-native/node' }),
}));

vi.mock('@storybook/react-native/node', () => ({
  buildIndex: vi.fn(),
}));

const mockBuildIndex = vi.mocked(sbReactNative.buildIndex);

vi.mock('../pathKind', () => ({ isDirectory: vi.fn() }));

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return {
    ...actual,
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
  };
});

const fs = await import('fs');
const mkdirSync = vi.mocked(fs.mkdirSync);
const writeFileSync = vi.mocked(fs.writeFileSync);
const isDirectory = vi.mocked(isDirectoryMock);

const sourceDirectory = '/tmp/chromatic';

function getDeps(overrides: Record<string, any> = {}) {
  return {
    log: new TestLogger(),
    options: {},
    ...overrides,
  } as any;
}

const input = { sourceDir: sourceDirectory };

const storyEntry = (id: string) => ({
  type: 'story',
  id,
  name: id,
  importPath: './Example.stories.tsx',
  title: 'Example',
});

const readManifest = () => JSON.parse(writeFileSync.mock.calls[0][1] as string);

const depsExcluding = (excludeStoryIds: string[]) =>
  getDeps({ options: { reactNative: { excludeStoryIds } } });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('generateManifest', () => {
  isDirectory.mockReturnValue(true);

  it('writes manifest to sourceDirectory/manifest.json with correct story shape', async () => {
    mockBuildIndex.mockResolvedValue({
      entries: {
        'button--default': {
          type: 'story',
          id: 'button--default',
          name: 'Default',
          importPath: './Button.stories.tsx',
          title: 'Components/Button',
        },
      },
    });

    await generateManifest(getDeps(), input);

    const content = writeFileSync.mock.calls[0][1] as string;
    const manifest = JSON.parse(content);

    expect(manifest).toMatchObject({
      stories: [
        {
          storyId: 'button--default',
          name: 'Default',
          fileName: './Button.stories.tsx',
        },
      ],
    });

    expect(mkdirSync).toHaveBeenCalledWith(sourceDirectory, { recursive: true });
    const expectedPath = path.resolve(sourceDirectory, 'manifest.json');
    expect(writeFileSync).toHaveBeenCalledWith(expectedPath, JSON.stringify(manifest, null, 2));
  });

  it('uses default config path when storybookConfigDir is unset', async () => {
    mockBuildIndex.mockResolvedValue({ entries: {} });

    await generateManifest(getDeps(), input);

    expect(mockBuildIndex).toHaveBeenCalledWith({ configPath: '.rnstorybook' });
  });

  it('uses custom storybookConfigDir when provided', async () => {
    mockBuildIndex.mockResolvedValue({ entries: {} });

    await generateManifest(getDeps({ options: { storybookConfigDir: 'custom-dir' } }), input);

    expect(mockBuildIndex).toHaveBeenCalledWith({ configPath: 'custom-dir' });
  });

  it('empty index produces empty arrays', async () => {
    mockBuildIndex.mockResolvedValue({ entries: {} });

    await generateManifest(getDeps(), input);

    const content = writeFileSync.mock.calls[0][1] as string;
    const manifest = JSON.parse(content);
    expect(manifest).toMatchObject({ stories: [], json: [] });
  });

  it('filters out non-story entries', async () => {
    mockBuildIndex.mockResolvedValue({
      entries: {
        'button--default': {
          type: 'story',
          id: 'button--default',
          name: 'Default',
          importPath: './Button.stories.tsx',
          title: 'Components/Button',
        },
        'meta-only': {
          type: 'meta',
          id: 'meta-only',
          name: 'Meta',
          importPath: './meta.ts',
          title: 'Meta',
        },
      },
    });

    await generateManifest(getDeps(), input);

    const content = writeFileSync.mock.calls[0][1] as string;
    const manifest = JSON.parse(content);
    expect(manifest).toMatchObject({
      stories: [
        {
          storyId: 'button--default',
          name: 'Default',
          fileName: './Button.stories.tsx',
          component: {
            name: 'Components/Button',
            csfId: 'button',
            displayName: 'Button',
            path: ['Components', 'Button'],
          },
        },
      ],
      json: [
        {
          id: 'button--default',
          importPath: './Button.stories.tsx',
          name: 'Default',
          title: 'Components/Button',
          type: 'story',
        },
      ],
    });
  });

  it('multiple stories produce correct count and shape', async () => {
    mockBuildIndex.mockResolvedValue({
      entries: {
        'foo--bar': {
          type: 'story',
          id: 'foo--bar',
          name: 'Bar',
          importPath: './Foo.stories.tsx',
          title: 'A/B/C',
        },
        'other--default': {
          type: 'story',
          id: 'other--default',
          name: 'Default',
          importPath: './Other.stories.tsx',
          title: 'Other',
        },
      },
    });

    await generateManifest(getDeps(), input);

    const content = writeFileSync.mock.calls[0][1] as string;
    const manifest = JSON.parse(content);

    expect(manifest).toMatchObject({
      stories: [
        {
          storyId: 'foo--bar',
          name: 'Bar',
          fileName: './Foo.stories.tsx',
          component: {
            name: 'A/B/C',
            csfId: 'foo',
            displayName: 'C',
            path: ['A', 'B', 'C'],
          },
        },
        {
          storyId: 'other--default',
          name: 'Default',
          fileName: './Other.stories.tsx',
          component: {
            name: 'Other',
            csfId: 'other',
            displayName: 'Other',
            path: ['Other'],
          },
        },
      ],
      json: [
        {
          id: 'foo--bar',
          importPath: './Foo.stories.tsx',
          name: 'Bar',
          title: 'A/B/C',
          type: 'story',
        },
        {
          id: 'other--default',
          importPath: './Other.stories.tsx',
          name: 'Default',
          title: 'Other',
          type: 'story',
        },
      ],
    });
  });

  describe('excludeStoryIds', () => {
    beforeEach(() => {
      mockBuildIndex.mockResolvedValue({
        entries: Object.fromEntries(
          ['button--primary', 'button--primary-large', 'card--default', 'card--loading'].map(
            (id) => [id, storyEntry(id)]
          )
        ),
      });
    });

    it('removes an exact story ID from stories and json without removing similar IDs', async () => {
      await generateManifest(depsExcluding(['button--primary']), input);

      const manifest = readManifest();
      expect(manifest.stories.map((story) => story.storyId)).toEqual([
        'button--primary-large',
        'card--default',
        'card--loading',
      ]);
      expect(manifest.json.map((entry) => entry.id)).toEqual([
        'button--primary-large',
        'card--default',
        'card--loading',
      ]);
    });

    it('removes every story ID matching a glob', async () => {
      await generateManifest(depsExcluding(['card--*', '*--primary-large']), input);

      expect(readManifest().stories.map((story) => story.storyId)).toEqual(['button--primary']);
    });

    it('warns about patterns that match no stories', async () => {
      const deps = depsExcluding(['button--primary', 'buton--*']);
      await generateManifest(deps, input);

      expect(deps.log.warn).toHaveBeenCalledTimes(1);
      expect(deps.log.warn).toHaveBeenCalledWith(expect.stringContaining('buton--*'));
    });

    it('fails without writing a manifest when every story is excluded', async () => {
      const deps = depsExcluding(['button--*', 'card--*']);
      const failure = generateManifest(deps, input);

      await expect(failure).rejects.toThrow(/excludeStoryIds/);
      await expect(failure).rejects.toMatchObject({ exitCode: 4, userError: true });
      expect(deps.log.error).toHaveBeenCalledWith(
        expect.stringContaining('Remove some patterns from excludeStoryIds')
      );
      expect(writeFileSync).not.toHaveBeenCalled();
    });
  });

  it('should throw if the config directory does not exist', async () => {
    isDirectory.mockReturnValue(false);

    await expect(() => generateManifest(getDeps(), input)).rejects.toThrow(
      /React Native Storybook config directory not found at ".*\.rnstorybook"\. Please specify the correct path with --storybook-config-dir\./
    );
  });
});
