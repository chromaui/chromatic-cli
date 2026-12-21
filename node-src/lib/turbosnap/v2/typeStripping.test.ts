import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import TestLogger from '../../testLogger';
import { createFixture } from './__fixtures__/manifestFixtures';
import { buildManifest, serializeManifest } from './manifest';
import { InMemoryDisk } from './projectFiles.fake';
import { loadTypeStripper } from './typeStripper';
import { MAX_STRIPPED_FILE_SIZE } from './typeStripping';

// These suites run end-to-end through buildManifest with the CLI's own esbuild, which stands in for
// the project's: the claim is about which edits move a story's hash, not about any one step.

const stripper = loadTypeStripper(new TestLogger(), [process.cwd()]);

const story = '/repo/packages/ui/src/Button.stories.tsx';
const types = '/repo/packages/ui/src/types.ts';
const preview = '/repo/packages/ui/.storybook/preview.ts';
const storyKey = './src/Button.stories.tsx';

const storyCode = `import { size, type Props } from './types';
export default { title: 'Button' };
export const Primary = { args: { label: 'Hi', size } satisfies Props };`;

const typesCode = `export interface Props { label: string; size: number }
export const size = 1;`;

function statsWith(...extra: Stats['modules']): Stats {
  return {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: types, reasons: [{ moduleName: story }] },
      ...extra,
    ],
  };
}

/**
 * Builds a manifest of a story importing `types.ts`. Each file's raw hash is its own contents, so an
 * edit moves it the way it moves a real file's.
 *
 * @param contents The contents of each file, over the story and `types.ts` defaults.
 * @param options What else to set.
 * @param options.stats The stats to build from.
 * @param options.stripTypes Whether `CHROMATIC_TURBOSNAP_STRIP_TYPES` is set.
 * @param options.disk The disk, over the defaults.
 *
 * @returns The manifest, and the logger it warned on.
 */
async function build(
  contents: Record<string, string> = {},
  {
    stats = statsWith(),
    stripTypes = true,
    disk = {},
  }: { stats?: Stats; stripTypes?: boolean; disk?: InMemoryDisk } = {}
) {
  const fileContents = { [story]: storyCode, [types]: typesCode, ...contents };
  const { input } = createFixture({
    fileContents,
    fileHashes: fileContents,
    typeStripper: stripper,
    ...disk,
  });
  const manifest = await buildManifest(stats, { ...input, stripTypes });
  return { manifest, log: input.log as TestLogger };
}

async function storyHash(contents: Record<string, string>, options?: Parameters<typeof build>[1]) {
  const { manifest } = await build(contents, options);
  return manifest.storyFileHashes.get(storyKey);
}

describe('buildManifest with CHROMATIC_TURBOSNAP_STRIP_TYPES', () => {
  it('keeps the story hash when only a type changes', async () => {
    const before = await storyHash({});
    const after = await storyHash({
      [types]: `export interface Props { label: string; size: number; tone?: 'loud' }
export const size = 1;`,
    });

    expect(after).toBe(before);
  });

  it('keeps the story hash when only a comment changes', async () => {
    const before = await storyHash({});
    const after = await storyHash({ [types]: `// Sizes are in rem.\n${typesCode}` });

    expect(after).toBe(before);
  });

  it('moves the story hash when code that runs changes', async () => {
    const before = await storyHash({});
    const after = await storyHash({ [types]: typesCode.replace('size = 1', 'size = 2') });

    expect(after).not.toBe(before);
  });

  it('records the esbuild version and how many files it stripped', async () => {
    const { manifest } = await build();

    expect(serializeManifest(manifest).typeStripping).toEqual({
      status: 'applied',
      esbuildVersion: stripper?.version,
      strippedFiles: 2,
      hashedAsIs: {},
    });
  });

  it('hashes a file that does not parse as it is', async () => {
    const { manifest } = await build({ [types]: 'export const = ;' });

    expect(manifest.typeStripping).toEqual(
      expect.objectContaining({
        status: 'applied',
        hashedAsIs: { './src/types.ts': 'parse-error' },
      })
    );
  });

  it('hashes a file over the size limit as it is', async () => {
    const large = `${typesCode}\n//${'x'.repeat(MAX_STRIPPED_FILE_SIZE)}`;
    const { manifest } = await build({ [types]: large });

    expect(manifest.typeStripping).toEqual(
      expect.objectContaining({ status: 'applied', hashedAsIs: { './src/types.ts': 'too-large' } })
    );
  });
});

describe('buildManifest without CHROMATIC_TURBOSNAP_STRIP_TYPES', () => {
  it('moves the story hash when only a type changes, and records nothing', async () => {
    const before = await build({}, { stripTypes: false });
    const after = await storyHash(
      { [types]: typesCode.replace('size: number', 'size: number; tone?: string') },
      { stripTypes: false }
    );

    expect(after).not.toBe(before.manifest.storyFileHashes.get(storyKey));
    expect(serializeManifest(before.manifest)).not.toHaveProperty('typeStripping');
  });
});

describe('buildManifest skips CHROMATIC_TURBOSNAP_STRIP_TYPES for the whole build', () => {
  const typeOnlyEdit = {
    [types]: typesCode.replace('size: number', 'size: number; tone?: string'),
  };

  it.each<{ reason: string; file: string; stats: Stats; contents: Record<string, string> }>([
    {
      reason: 'vue',
      file: './src/Card.vue',
      stats: statsWith({
        id: 3,
        name: '/repo/packages/ui/src/Card.vue',
        reasons: [{ moduleName: story }],
      }),
      contents: {},
    },
    {
      reason: 'decorators',
      file: './src/types.ts',
      stats: statsWith(),
      contents: {
        [types]: `declare const sealed: any;\n@sealed export class Thing {}\n${typesCode}`,
      },
    },
    {
      reason: 'argTypesRegex',
      file: './.storybook/preview.ts',
      stats: statsWith({
        id: 3,
        name: preview,
        reasons: [{ moduleName: './storybook-config-entry.js' }],
      }),
      contents: {
        [preview]: `export default { parameters: { actions: { argTypesRegex: '^on.*' } } };`,
      },
    },
  ])(
    'when $reason can turn a type into what renders',
    async ({ reason, file, stats, contents }) => {
      const { manifest, log } = await build(contents, { stats });
      const after = await storyHash({ ...contents, ...typeOnlyEdit }, { stats });

      expect(manifest.typeStripping).toEqual({ status: 'skipped', reason, file });
      expect(after).not.toBe(manifest.storyFileHashes.get(storyKey));
      expect(log.warnings.join('\n')).toContain('CHROMATIC_TURBOSNAP_STRIP_TYPES');
    }
  );

  it('when no esbuild can be loaded', async () => {
    const { manifest, log } = await build({}, { disk: { typeStripper: undefined } });

    expect(manifest.typeStripping).toEqual({ status: 'skipped', reason: 'esbuild-not-found' });
    expect(log.warnings.join('\n')).toContain('no esbuild could be loaded');
  });

  it('but not for argTypesRegex inside an installed package', async () => {
    const installed = '/repo/node_modules/@storybook/addon-actions/dist/preview.js';
    const stats = statsWith({
      id: 3,
      name: installed,
      reasons: [{ moduleName: './storybook-config-entry.js' }],
    });
    const { manifest } = await build({ [installed]: `const argTypesRegex = /^on/;` }, { stats });

    expect(manifest.typeStripping).toEqual(expect.objectContaining({ status: 'applied' }));
  });
});
