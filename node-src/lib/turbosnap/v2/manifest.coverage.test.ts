import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, projectRoot, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { buildManifest } from './manifest';

// Every file webpack built must reach the manifest: editing it moves the hash of every story it was
// built into, or the config hash when no story uses it, and the detected stories are exactly the
// built story files. The expected answer comes only from webpack's own module identities, not from
// the code under test, so a new builder quirk that splits a module's identity fails here whichever
// step it breaks. The webpack builds come from scripts/buildTurboSnapCoverageStats.mjs.

interface RawModule {
  id?: string | number | null;
  name?: string | null;
  modules?: RawModule[];
  reasons?: { moduleName?: string | null }[];
}

const STORY = /\.stories\.[cm]?[jt]sx?$|\.mdx$/;

/**
 * The project file a module's code comes from, read off its raw webpack name: without the
 * concatenation suffix, the loaders and match resource before the last `!`, and the query.
 *
 * @param name The raw stats module name.
 *
 * @returns The absolute path of the project file, or undefined for anything else.
 */
function resourceOf(name: string): string | undefined {
  const request =
    name
      .replace(/ \+ \d+ modules?$/, '')
      .split('!')
      .pop() ?? '';
  const file = request.replace(/^\0/, '').split('?')[0];
  if (!file.startsWith('./') || file.includes(' ') || file.includes('/node_modules/')) {
    return undefined;
  }
  return `${projectRoot}/${file.slice(2)}`;
}

/**
 * The modules in the bundle: those with an id, and the modules concatenated into them.
 *
 * @param modules The raw stats modules.
 *
 * @returns The built module names and each module's concatenated members.
 */
function builtModules(modules: RawModule[]) {
  const built = new Set<string>();
  const members = new Map<string, string[]>();
  for (const module of modules) {
    if (!module.name) continue;
    const nested = (module.modules ?? []).flatMap((inner) => (inner.name ? [inner.name] : []));
    members.set(module.name, nested);
    if (module.id !== null && module.id !== undefined) {
      built.add(module.name);
      for (const inner of nested) built.add(inner);
    }
  }
  return { built, members };
}

/**
 * The modules each built module imports, actively or not: an inactive import's value may still be
 * inlined into the importer.
 *
 * @param modules The raw stats modules.
 * @param built The built module names.
 *
 * @returns Each built module's imports.
 */
function importsOf(modules: RawModule[], built: Set<string>) {
  const children = new Map<string, Set<string>>();
  for (const module of modules) {
    for (const reason of module.reasons ?? []) {
      if (!module.name || !reason.moduleName || !built.has(reason.moduleName)) continue;
      const next = children.get(reason.moduleName) ?? new Set();
      next.add(module.name);
      children.set(reason.moduleName, next);
    }
  }
  return children;
}

/**
 * What webpack built into each story, from its module identities alone.
 *
 * @param modules The raw stats modules.
 *
 * @returns The built story files, the project files each reaches, and every built project file.
 */
function oracle(modules: RawModule[]) {
  const { built, members } = builtModules(modules);
  const children = importsOf(modules, built);
  const names = [...built];
  const files = new Set(names.flatMap((name) => resourceOf(name) ?? []));
  const stories = [...files].filter((file) => STORY.test(file));
  const reach = new Map<string, Set<string>>();
  for (const story of stories) {
    const seen = new Set<string>();
    const queue = names.filter((name) => resourceOf(name) === story);
    for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
      if (seen.has(name)) continue;
      seen.add(name);
      queue.push(...(members.get(name) ?? []), ...(children.get(name) ?? []));
    }
    reach.set(story, new Set([...seen].flatMap((name) => resourceOf(name) ?? [])));
  }
  // A source webpack inlined completely has no id of its own, but a built module still imports it,
  // so it is edited too, whether a story or only the preview uses it.
  for (const imported of children.values()) {
    for (const name of imported) {
      const file = resourceOf(name);
      if (file) files.add(file);
    }
  }
  return { stories, reach, files };
}

const key = (file: string) => `.${file.slice(projectRoot.length)}`;

/**
 * Builds the manifest for `stats`, edits each built project file in turn, and lists every way the
 * manifest disagrees with what webpack built.
 *
 * @param stats The stats, rooted at the fixture's project root.
 *
 * @returns The disagreements; empty when the manifest covers every built file.
 */
async function findMisses(stats: { modules: RawModule[] }) {
  const truth = oracle(stats.modules);
  const onDisk = [...truth.files].filter((file) => !syntheticAbsent(file));
  const baseHashes = Object.fromEntries(onDisk.map((file, index) => [file, `h${index}`]));
  const { disk, input } = createFixture({
    isAbsent: (candidate) =>
      syntheticAbsent(candidate) ||
      (candidate.startsWith(`${projectRoot}/src/`) && !onDisk.includes(candidate)),
  });
  const build = (hashes: Record<string, string>) => {
    disk.fileHashes = hashes;
    return buildManifest(stats as unknown as Stats, input);
  };

  const before = await build(baseHashes);
  const expected = truth.stories.map((story) => key(story)).sort();
  const detected = [...before.storyFileHashes.keys()].sort();
  const misses = [
    ...detected
      .filter((story) => !expected.includes(story))
      .map((story) => `${story}: not a story`),
    ...expected
      .filter((story) => !detected.includes(story))
      .map((story) => `${story}: not detected`),
  ];

  // Story files are edited too: a story's own args and render code feed its hash.
  for (const file of onDisk) {
    const after = await build({ ...baseHashes, [file]: `${baseHashes[file]}-edited` });
    const moved = new Set(
      expected.filter(
        (story) => before.storyFileHashes.get(story) !== after.storyFileHashes.get(story)
      )
    );
    const configMoved = [...after.storybookConfigHashes].some(
      ([name, hash]) => before.storybookConfigHashes.get(name) !== hash
    );
    const owners = truth.stories
      .filter((story) => truth.reach.get(story)?.has(file))
      .map((story) => key(story));
    const missed = owners.filter((story) => !moved.has(story));
    if (missed.length > 0) misses.push(`${key(file)}: missed ${missed.join(', ')}`);
    if (owners.length === 0 && !configMoved) {
      misses.push(`${key(file)}: used by no story, but the config hash didn't move`);
    }
  }
  return misses;
}

// Paths are relative to the repository root, where vitest runs.
const builds = 'node-src/lib/turbosnap/v2/__fixtures__/webpackBuilds';
const readBuild = (name: string) =>
  JSON.parse(readFileSync(path.join(builds, `${name}.json`), 'utf8')) as { modules: RawModule[] };

describe('every file webpack built reaches the manifest', () => {
  it.each([
    ['a `?query` copy next to the module itself (#1800)', 'query-copy'],
    ['a match resource next to a dropped `?dup` copy (CAP-6072)', 'match-resource-and-query-copy'],
    ['a constant webpack inlined into its only story, without concatenation', 'inlined-constant'],
    [
      'a constant webpack inlined into a preview annotation, without concatenation',
      'inlined-global-constant',
    ],
    ['a preview annotation through a match resource (CAP-6075)', 'annotation-match-resource'],
    [
      'a preview annotation through a match resource, without concatenation (CAP-6075)',
      'annotation-match-resource-unconcatenated',
    ],
  ])('%s', async (_name, build) => {
    expect(await findMisses(readBuild(build))).toEqual([]);
  });

  // Known misses, pinned to what each gets wrong today, so a crash fails here too. When a fix
  // changes a row's misses, update the row, and move it up once it has none.
  const aliasMisses = [
    './src/palette.js: not a story',
    "./src/annotation.js: used by no story, but the config hash didn't move",
    "./src/palette.js: used by no story, but the config hash didn't move",
  ];
  it.each([
    [
      'a file a story imports only through a match resource (CAP-6076)',
      'match-resource-only',
      ['./src/card.js: missed ./src/Alias.stories.js'],
    ],
    [
      'an annotation alias spelled like an rspack context (CAP-6100)',
      'annotation-alias-like-rspack-context',
      aliasMisses,
    ],
    [
      'an annotation alias spelled like a webpack context (CAP-6100)',
      'annotation-alias-like-webpack-context',
      aliasMisses,
    ],
  ])('%s', async (_name, build, misses) => {
    expect(await findMisses(readBuild(build))).toEqual(misses);
  });

  it('a real Storybook 8 webpack build', async () => {
    const statsRoot = '/Users/reuben/source/chromaui/chromatic-cli';
    const text = readFileSync('bin-src/__mocks__/previewStatsJson/preview-stats.json', 'utf8');
    const stats = JSON.parse(text.split(statsRoot).join(projectRoot)) as { modules: RawModule[] };

    expect(await findMisses(stats)).toEqual([]);
  }, 60_000);
});
