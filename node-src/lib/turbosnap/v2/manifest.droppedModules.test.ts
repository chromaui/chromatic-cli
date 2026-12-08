import { describe, expect, it } from 'vitest';

import { Module, Reason, Stats } from '../../../types';
import { createFixture, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { buildManifest } from './manifest';

// With `sideEffects` declared, webpack drops a barrel that only re-exports: the barrel module has no
// id, every reason into and out of it is inactive, and webpack links each story straight to the
// member it uses. These suites pin what a member, barrel or shared edit recaptures there. They run
// end-to-end through buildManifest because the claim spans the graph, the story roll-ups and the
// globals fallback together.

const entry = './storybook-stories.js';
const buttonStory = '/repo/packages/ui/src/Button.stories.tsx';
const cardStory = '/repo/packages/ui/src/Card.stories.tsx';
const barrel = '/repo/packages/ui/src/components/index.ts';
const button = '/repo/packages/ui/src/components/Button.tsx';
const card = '/repo/packages/ui/src/components/Card.tsx';
const unused = '/repo/packages/ui/src/components/Unused.tsx';
const cx = '/repo/packages/ui/src/utils/cx.ts';

const inactive = (moduleName: string): Reason => ({ moduleName, active: false });
const active = (moduleName: string): Reason => ({ moduleName, active: true });

// webpack 5's stats for two stories that each import one member through a dropped barrel, which also
// re-exports a member no story uses. `withActive: false` strips the field, as stats from Vite
// carry none.
function droppedBarrelStats({ withActive = true } = {}): Stats {
  const stats: Stats = {
    modules: [
      { id: 1, name: buttonStory, reasons: [{ moduleName: entry }] },
      { id: 2, name: cardStory, reasons: [{ moduleName: entry }] },
      { id: null, name: barrel, reasons: [inactive(buttonStory), inactive(cardStory)] },
      { id: 3, name: button, reasons: [inactive(barrel), active(buttonStory)] },
      { id: 4, name: card, reasons: [inactive(barrel), active(cardStory)] },
      { id: null, name: unused, reasons: [inactive(barrel)] },
      { id: 5, name: cx, reasons: [active(button), active(card), active(unused)] },
    ],
  };
  if (withActive) return stats;
  return {
    modules: stats.modules.map((module) => ({
      ...module,
      reasons: module.reasons?.map(({ moduleName }) => ({ moduleName })),
    })),
  };
}

const hashes = { [buttonStory]: 'S1', [cardStory]: 'S2', [barrel]: 'I', [button]: 'B' };
const baseHashes = { ...hashes, [card]: 'C', [unused]: 'U', [cx]: 'X' };

async function changedStories(stats: Stats, edit: Record<string, string>) {
  const { disk, input } = createFixture({ isAbsent: syntheticAbsent });
  disk.fileHashes = baseHashes;
  const before = await buildManifest(stats, input);
  disk.fileHashes = { ...baseHashes, ...edit };
  const after = await buildManifest(stats, input);
  return {
    stories: [...after.storyFileHashes]
      .filter(([story, hash]) => before.storyFileHashes.get(story) !== hash)
      .map(([story]) => story),
    configChanged: [...after.storybookConfigHashes].some(
      ([key, hash]) => before.storybookConfigHashes.get(key) !== hash
    ),
  };
}

describe('buildManifest through a barrel webpack dropped', () => {
  it('recaptures only the stories that import the edited member', async () => {
    expect(await changedStories(droppedBarrelStats(), { [button]: 'B2' })).toEqual({
      stories: ['./src/Button.stories.tsx'],
      configChanged: false,
    });
  });

  it('recaptures every story that imports the barrel when the barrel itself changes', async () => {
    // A barrel edit can re-point a name to another file, which changes what a story renders.
    expect(await changedStories(droppedBarrelStats(), { [barrel]: 'I2' })).toEqual({
      stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
      configChanged: false,
    });
  });

  it('keeps a file only the barrel reaches under the barrel, rather than adopting it as a global', async () => {
    // The unused member is dropped too, so the edge between two dropped modules stays.
    expect(await changedStories(droppedBarrelStats(), { [unused]: 'U2' })).toEqual({
      stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
      configChanged: false,
    });
  });

  it('recaptures every story when a file the members share changes', async () => {
    expect(await changedStories(droppedBarrelStats(), { [cx]: 'X2' })).toEqual({
      stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
      configChanged: false,
    });
  });

  it('follows every edge as before when the stats do not say which imports are active', async () => {
    expect(
      await changedStories(droppedBarrelStats({ withActive: false }), { [button]: 'B2' })
    ).toEqual({
      stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
      configChanged: false,
    });
  });

  it('keeps the edge from a dropped importer that gives any active reason', async () => {
    const stats = droppedBarrelStats();
    stats.modules = stats.modules.map((module) =>
      module.name === button
        ? { ...module, reasons: [...(module.reasons ?? []), active(barrel)] }
        : module
    );
    expect(await changedStories(stats, { [button]: 'B2' })).toEqual({
      stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
      configChanged: false,
    });
  });

  it('follows every edge as before when the barrel has no id field at all', async () => {
    // rspack omits `id` on a barrel it drops, which `Module`'s type doesn't allow for; only webpack's
    // explicit `null` counts as dropped.
    const stats = droppedBarrelStats();
    stats.modules = stats.modules.map((stat) => {
      if (stat.name !== barrel) return stat;
      const { id: _id, ...withoutId } = stat;
      return withoutId as Module;
    });
    expect(await changedStories(stats, { [button]: 'B2' })).toEqual({
      stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
      configChanged: false,
    });
  });

  it('keeps the inactive imports of a file webpack still builds when another copy of it was dropped', async () => {
    // A `?query` request makes a second module for the same file; webpack drops that copy but keeps
    // the first. Card's import of tokens is inactive because webpack inlined the value it reads.
    const tokens = '/repo/packages/ui/src/tokens.ts';
    const stats = droppedBarrelStats();
    stats.modules = [
      ...stats.modules.filter((module) => module.name !== cx),
      { id: null, name: `${card}?dup`, reasons: [inactive(buttonStory)] },
      { id: 6, name: tokens, reasons: [active(button), inactive(card), inactive(barrel)] },
    ];
    expect(await changedStories(stats, { [tokens]: 'T2' })).toEqual({
      stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
      configChanged: false,
    });
  });

  it('keeps the inactive imports of a module built through a match resource when a copy of its file was dropped', async () => {
    // webpack 5.112+ shape: the built module is named by the matchResource request and keyed by the
    // resource before `!=!`, while a dropped `?query` copy is keyed by the file after it. Card's
    // import of tokens is inactive because webpack inlined the value it reads.
    const alias = '/repo/packages/ui/src/components/alias.ts';
    const tokens = '/repo/packages/ui/src/tokens.ts';
    const matchResource = `${alias}!=!${card}`;
    const stats = droppedBarrelStats();
    stats.modules = [
      ...stats.modules.filter((module) => ![card, cx].includes(module.name)),
      { id: 4, name: matchResource, nameForCondition: alias, reasons: [active(cardStory)] },
      { id: null, name: `${card}?dup`, nameForCondition: card, reasons: [inactive(cardStory)] },
      {
        id: 6,
        name: tokens,
        reasons: [active(button), inactive(matchResource), inactive(`${card}?dup`)],
      },
    ];
    expect(await changedStories(stats, { [tokens]: 'T2' })).toEqual({
      stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
      configChanged: false,
    });
  });

  it('moves the config hash when the file a match resource loads changes', async () => {
    // No node is keyed by the file after `!=!`; it stays hashed only because the on-disk locator
    // folds reason names, and then rolls into the globals hash. Keying the locator through
    // `moduleKeys` would leave the edit moving no hash at all. A moved config hash hands the build
    // to TurboSnap 1.0, which can still skip it; linking the file to its stories is CAP-6076.
    const alias = '/repo/packages/ui/src/components/alias.ts';
    const matchResource = `${alias}!=!${card}`;
    const stats = droppedBarrelStats();
    stats.modules = [
      ...stats.modules.filter((module) => ![card, cx].includes(module.name)),
      { id: 4, name: matchResource, nameForCondition: alias, reasons: [active(cardStory)] },
      { id: 5, name: cx, reasons: [active(button), active(matchResource)] },
    ];
    expect(await changedStories(stats, { [card]: 'C2' })).toEqual({
      stories: [],
      configChanged: true,
    });
  });

  describe('with each member concatenated into its story', () => {
    // A production build concatenates each member into the one story that uses it. The member is
    // then listed again on its own with no id, like the dropped barrel, but its code is in the build.
    const buttonRoot = `${buttonStory} + 1 modules`;
    const cardRoot = `${cardStory} + 1 modules`;
    const concatenatedStats: Stats = {
      modules: [
        {
          id: 1,
          name: buttonRoot,
          modules: [{ name: buttonStory }, { name: button }],
          reasons: [{ moduleName: entry }],
        },
        {
          id: 2,
          name: cardRoot,
          modules: [{ name: cardStory }, { name: card }],
          reasons: [{ moduleName: entry }],
        },
        { id: null, name: barrel, reasons: [inactive(buttonRoot), inactive(cardRoot)] },
        { id: null, name: button, reasons: [active(buttonStory), inactive(barrel)] },
        { id: null, name: card, reasons: [active(cardStory), inactive(barrel)] },
        { id: 3, name: cx, reasons: [active(button), active(card)] },
      ],
    };

    it('recaptures only the story the edited member is concatenated into', async () => {
      expect(await changedStories(concatenatedStats, { [button]: 'B2' })).toEqual({
        stories: ['./src/Button.stories.tsx'],
        configChanged: false,
      });
    });

    it('recaptures every story when a file the members share changes', async () => {
      expect(await changedStories(concatenatedStats, { [cx]: 'X2' })).toEqual({
        stories: ['./src/Button.stories.tsx', './src/Card.stories.tsx'],
        configChanged: false,
      });
    });
  });
});
