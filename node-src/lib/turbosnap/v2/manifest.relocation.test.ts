import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, manifestWithPreview } from './__fixtures__/manifestFixtures';
import { buildManifest } from './manifest';

// These suites are about how a hash responds: what moves it, what leaves it alone, and what stays
// stable when the project moves. They run end-to-end through buildManifest on purpose — the claim is
// about the whole pipeline, not about any one step. Builder spellings live in the statsGraph tests.

describe('buildManifest relocation stability', () => {
  it('changes nothing at all when the whole project moves', async () => {
    const { disk, input } = createFixture();
    const before = await (async () => {
      disk.fileHashes = {
        '/repo/packages/ui/src/Button.stories.tsx': 'S',
        '/repo/packages/ui/src/helper.ts': 'H',
      };
      return buildManifest(
        {
          modules: [
            {
              id: 1,
              name: '/repo/packages/ui/src/Button.stories.tsx',
              reasons: [{ moduleName: './storybook-stories.js' }],
            },
            {
              id: 2,
              name: '/repo/packages/ui/src/helper.ts',
              reasons: [{ moduleName: '/repo/packages/ui/src/Button.stories.tsx' }],
            },
          ],
        },
        input
      );
    })();

    const after = await (async () => {
      disk.directories = { '/repo/apps/web/ui/.storybook': ['main.ts'] };
      disk.fileHashes = {
        '/repo/apps/web/ui/src/Button.stories.tsx': 'S',
        '/repo/apps/web/ui/src/helper.ts': 'H',
      };
      return buildManifest(
        {
          modules: [
            {
              id: 1,
              name: '/repo/apps/web/ui/src/Button.stories.tsx',
              reasons: [{ moduleName: './storybook-stories.js' }],
            },
            {
              id: 2,
              name: '/repo/apps/web/ui/src/helper.ts',
              reasons: [{ moduleName: '/repo/apps/web/ui/src/Button.stories.tsx' }],
            },
          ],
        },
        {
          ...input,
          projectRoot: '/repo/apps/web/ui',
          configDir: '/repo/apps/web/ui/.storybook',
          staticDirs: ['/repo/apps/web/ui/.storybook/static'],
        }
      );
    })();

    // The keys are project-relative, so moving the whole project moves nothing at all: same keys,
    // same hashes, same gate. The stories still render identically, so nothing should recapture.
    expect([...after.storyFileHashes.keys()]).toEqual(['./src/Button.stories.tsx']);
    expect([...after.storyFileHashes.keys()]).toEqual([...before.storyFileHashes.keys()]);
    expect([...after.storyFileHashes.values()]).toEqual([...before.storyFileHashes.values()]);
    expect(after.storybookHash).toBe(before.storybookHash);
  });

  it('changes the storybook hash when a Storybook-wide file is renamed within the project', async () => {
    // A project move no longer touches any key, so the case that proves keys are in the gate is a
    // rename *inside* the project: `preview.ts` -> `preview.tsx`, byte-for-byte identical.
    const before = await manifestWithPreview('preview.ts');
    const after = await manifestWithPreview('preview.tsx');

    // The `preview` roll-up folds in each file's path as well as its bytes, so renaming preview.ts to
    // preview.tsx moves the rolled-up value even though its key stays `preview`...
    expect(after.storybookConfigHashes.get('preview')).not.toBe(
      before.storybookConfigHashes.get('preview')
    );
    // ...and that value feeds the gate, so the rename shows up in the storybook hash too.
    expect(after.storybookHash).not.toBe(before.storybookHash);
  });

  it('re-keys a story file and moves the gate when the file is renamed within the project', async () => {
    const { disk, input } = createFixture();
    // An autotitled story derives its title, and so its story IDs, from its path: moving
    // `lib/Badge/AutoTitle.stories.tsx` to `lib/Renamed/` renames every story it holds without
    // changing a byte. The snapshots are keyed by those IDs, so the gate has to move.
    const helper = '/repo/packages/ui/src/helper.ts';
    async function manifestWithStoryAt(story: string) {
      disk.fileHashes = { [story]: 'S', [helper]: 'H' };
      return buildManifest(
        {
          modules: [
            { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
            { id: 2, name: helper, reasons: [{ moduleName: story }] },
          ],
        },
        input
      );
    }

    const before = await manifestWithStoryAt(
      '/repo/packages/ui/src/lib/Badge/AutoTitle.stories.tsx'
    );
    const after = await manifestWithStoryAt(
      '/repo/packages/ui/src/lib/Renamed/AutoTitle.stories.tsx'
    );

    expect([...before.storyFileHashes.keys()]).toEqual(['./src/lib/Badge/AutoTitle.stories.tsx']);
    expect([...after.storyFileHashes.keys()]).toEqual(['./src/lib/Renamed/AutoTitle.stories.tsx']);
    // The roll-up covers the story file's own path, so the hash moves under its new key...
    expect(after.storyFileHashes.get('./src/lib/Renamed/AutoTitle.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/lib/Badge/AutoTitle.stories.tsx')
    );
    // ...and the key is part of the gate too, so the rename is doubly visible.
    expect(after.storybookHash).not.toBe(before.storybookHash);
  });

  it('moves a story hash when a dependency moves within the project', async () => {
    const { disk, input } = createFixture();
    const story = '/repo/packages/ui/src/Button.stories.tsx';

    // Build 1: deps a.ts and b.ts sort as [Button, a, b].
    disk.fileHashes = {
      [story]: 'S',
      '/repo/packages/ui/src/a.ts': 'HA',
      '/repo/packages/ui/src/b.ts': 'HB',
    };
    const before = await buildManifest(
      {
        modules: [
          { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
          { id: 2, name: '/repo/packages/ui/src/a.ts', reasons: [{ moduleName: story }] },
          { id: 3, name: '/repo/packages/ui/src/b.ts', reasons: [{ moduleName: story }] },
        ],
      },
      input
    );

    // Build 2: a.ts moved to z.ts (content unchanged). A module's own path reaches the output — it
    // is baked into `import.meta.url`, emitted chunk names and CSS-Module class names — so the same
    // bytes at a new path can render differently and the story has to recapture.
    disk.fileHashes = {
      [story]: 'S',
      '/repo/packages/ui/src/z.ts': 'HA',
      '/repo/packages/ui/src/b.ts': 'HB',
    };
    const after = await buildManifest(
      {
        modules: [
          { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
          { id: 2, name: '/repo/packages/ui/src/z.ts', reasons: [{ moduleName: story }] },
          { id: 3, name: '/repo/packages/ui/src/b.ts', reasons: [{ moduleName: story }] },
        ],
      },
      input
    );

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
  });

  it('moves a story hash when an external dependency relocates further from the project', async () => {
    const { disk, input } = createFixture();
    const story = '/repo/packages/ui/src/Button.stories.tsx';

    // Build 1: theme.ts lives in a sibling package. Anchored at the git root it keys as
    // '../shared/theme.ts'.
    disk.fileHashes = {
      [story]: 'S',
      '/repo/packages/shared/theme.ts': 'HT',
    };
    const before = await buildManifest(
      {
        modules: [
          { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
          { id: 2, name: '/repo/packages/shared/theme.ts', reasons: [{ moduleName: story }] },
        ],
      },
      input
    );

    // Build 2: the repo is restructured so theme.ts moves up to the repo root ('shared/theme.ts'),
    // but its content is unchanged. The story and its internal dependencies don't move. The key
    // still moves relative to the project root, so the story recaptures — over-capture in the safe
    // direction, and what a tracing v1 does here too.
    disk.fileHashes = {
      [story]: 'S',
      '/repo/shared/theme.ts': 'HT',
    };
    const after = await buildManifest(
      {
        modules: [
          { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
          { id: 2, name: '/repo/shared/theme.ts', reasons: [{ moduleName: story }] },
        ],
      },
      input
    );

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
  });

  it('recaptures every dependent and moves the gate when a shared module moves with its bytes intact', async () => {
    const { disk, input } = createFixture();
    // The measured v1-parity regression: `Badge.tsx` -> `Badge/index.tsx` left the gate SAME and
    // recaptured 0 stories, while a tracing v1 recaptured both importers. Neither importer's bytes
    // change — only the moved module's path does.
    const badgeStory = '/repo/packages/ui/src/Badge.stories.tsx';
    const cardStory = '/repo/packages/ui/src/UserCard.stories.tsx';
    const manifestWithBadgeAt = async (badge: string) => {
      disk.fileHashes = { [badgeStory]: 'S1', [cardStory]: 'S2', [badge]: 'B' };
      return buildManifest(
        {
          modules: [
            { id: 1, name: badgeStory, reasons: [{ moduleName: './storybook-stories.js' }] },
            { id: 2, name: cardStory, reasons: [{ moduleName: './storybook-stories.js' }] },
            {
              id: 3,
              name: badge,
              reasons: [{ moduleName: badgeStory }, { moduleName: cardStory }],
            },
          ],
        },
        input
      );
    };

    const before = await manifestWithBadgeAt('/repo/packages/ui/src/Badge.tsx');
    const after = await manifestWithBadgeAt('/repo/packages/ui/src/Badge/index.tsx');

    expect(after.storyFileHashes.get('./src/Badge.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Badge.stories.tsx')
    );
    expect(after.storyFileHashes.get('./src/UserCard.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/UserCard.stories.tsx')
    );
    expect(after.storybookHash).not.toBe(before.storybookHash);
  });

  it('produces the same storybookHash regardless of module iteration order', async () => {
    const { input } = createFixture({
      fileHashes: {
        '/repo/packages/ui/src/A.stories.tsx': 'HA',
        '/repo/packages/ui/src/B.stories.tsx': 'HB',
      },
    });
    const forwards: Stats = {
      modules: [
        { id: 1, name: './src/A.stories.tsx', reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: './src/B.stories.tsx', reasons: [{ moduleName: './storybook-stories.js' }] },
      ],
    };
    const backwards: Stats = {
      modules: [
        { id: 2, name: './src/B.stories.tsx', reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 1, name: './src/A.stories.tsx', reasons: [{ moduleName: './storybook-stories.js' }] },
      ],
    };

    const first = await buildManifest(forwards, input);
    const second = await buildManifest(backwards, input);

    expect(second.storybookHash).toBe(first.storybookHash);
  });
});

// A file of `@emotion/react` in the pnpm store directory named `directory`.
function theme(directory: string) {
  return `/repo/node_modules/.pnpm/${directory}/node_modules/@emotion/react/dist/index.js`;
}

describe('buildManifest across a pnpm peer rename', () => {
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const preview = '/repo/packages/ui/.storybook/preview.ts';

  // Preview and the story each import `@emotion/react`, from the store directory named for them.
  // pnpm renames a directory when a peer changes, and a rename can leave the two in different copies.
  async function manifestFor(directories: { preview: string; story: string }, themeHash = 'E') {
    const { input } = createFixture({
      fileHashes: {
        [story]: 'S',
        [preview]: 'P',
        [theme(directories.preview)]: themeHash,
        [theme(directories.story)]: themeHash,
      },
    });
    const themeImporters = (directory: string) =>
      [
        directory === directories.preview && { moduleName: preview },
        directory === directories.story && { moduleName: story },
      ].filter((reason) => !!reason);
    return buildManifest(
      {
        modules: [
          { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
          { id: 2, name: preview, reasons: [{ moduleName: './storybook-config-entry.js' }] },
          ...[...new Set([directories.preview, directories.story])].map((directory, index) => ({
            id: 3 + index,
            name: theme(directory),
            reasons: themeImporters(directory),
          })),
        ],
      },
      input
    );
  }

  const peerA = '@emotion+react@11.14.0_@types+react@19.2.2_react@19.2.0';
  const peerB = '@emotion+react@11.14.0_@types+react@19.2.3_react@19.2.0';

  it('leaves every hash alone when only the store directory of a single copy is renamed', async () => {
    const before = await manifestFor({ preview: peerA, story: peerA });
    const after = await manifestFor({ preview: peerB, story: peerB });

    expect([...after.files.keys()]).not.toEqual([...before.files.keys()]);
    expect([...after.storybookConfigHashes]).toEqual([...before.storybookConfigHashes]);
    expect([...after.storyFileHashes]).toEqual([...before.storyFileHashes]);
    expect(after.storybookHash).toBe(before.storybookHash);
  });

  it('changes the hashes when the package content changes', async () => {
    const before = await manifestFor({ preview: peerA, story: peerA }, 'E1');
    const after = await manifestFor({ preview: peerB, story: peerB }, 'E2');

    expect(after.storybookConfigHashes.get('preview')).not.toBe(
      before.storybookConfigHashes.get('preview')
    );
    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
  });

  it('changes the hashes when a rename splits the package into a second copy', async () => {
    // Both copies have identical bytes, but each holds its own module state: the story's copy no
    // longer sees the theme preview provides through the other one.
    const before = await manifestFor({ preview: peerA, story: peerA });
    const after = await manifestFor({ preview: peerA, story: peerB });

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
  });
});
