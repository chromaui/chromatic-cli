import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { describe, expect, it, vi } from 'vitest';

import {
  commit,
  root,
  turboSnapCheck,
  uiConfig,
  writePackage,
} from './__fixtures__/doctorRepository';
import { main } from './doctor';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return { ...original, note: vi.fn(original.note), confirm: vi.fn(original.confirm) };
});

// The registry, as doctor's update check reads it: releases a year old, past any release-age gate.
vi.mock('../node-src/lib/checkForUpdates', async (importOriginal) => {
  const original = await importOriginal<typeof import('../node-src/lib/checkForUpdates')>();
  const old = '2025-01-01T00:00:00.000Z';
  const published = { '16.9.9': old, '16.9.12': old, '16.14.0': old, '18.0.1': old };
  return { ...original, fetchReleases: async () => ({ latest: '18.0.1', published }) };
});

describe('TurboSnap for Vitest', () => {
  it('leaves TurboSnap off until onlyChanged is set, and fails it when chromaticPlugin writes nothing', async () => {
    const config = (plugin: string) =>
      writeFileSync(
        path.join(root, 'vitest.config.ts'),
        `export default { plugins: [${plugin}] };\n`
      );
    writeFileSync(path.join(root, 'chromatic.config.json'), '{ "vitest": true }\n');
    config('chromaticPlugin({ turboSnap: true })');
    commit();

    expect(await turboSnapCheck()).toMatchObject({
      status: 'warn',
      title: 'TurboSnap is off for Vitest until you turn it on',
      fix: { id: 'onlyChanged.enable' },
    });
    expect(await turboSnapCheck(['--only-changed'])).toMatchObject({
      status: 'pass',
      title: 'TurboSnap is on',
    });
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'root', scripts: { test: 'chromatic --vitest --only-changed' } })
    );
    expect(await turboSnapCheck()).toMatchObject({
      status: 'pass',
      title: 'TurboSnap is set in the "test" script',
    });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root' }));

    config('chromaticPlugin()');
    expect(await turboSnapCheck()).not.toHaveProperty('fix.id');
    expect(await turboSnapCheck()).toMatchObject({
      detail: expect.stringContaining('Add turboSnap: true to it.'),
    });
    const on = await turboSnapCheck(['--only-changed']);
    expect(on?.status).toBe('fail');
    expect(on?.detail).toContain('a build with onlyChanged fails');
    expect(await turboSnapCheck(['--no-only-changed'])).toMatchObject({
      title: 'TurboSnap is off',
    });
  });

  it.each([
    '{ turboSnap: isCI }',
    '{ turboSnap }',
    '{ turboSnap: false || isCI }',
    '{ ...options }',
    '{ turboSnap: true, ...options }',
    '{\n    // turboSnap: true\n  }',
  ])("doesn't fail TurboSnap when chromaticPlugin(%s) leaves turboSnap to CI", async (options) => {
    writeFileSync(
      path.join(root, 'vitest.config.ts'),
      `export default { plugins: [chromaticPlugin(${options})] };\n`
    );
    writeFileSync(path.join(root, 'chromatic.config.json'), '{ "vitest": true }\n');
    commit();

    expect(await turboSnapCheck(['--only-changed'])).toMatchObject({ status: 'pass' });
  });
});

describe('TurboSnap on by default', () => {
  it('warns when a prebuilt Storybook may have no stats file', async () => {
    const scripts = (build: string) =>
      writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ name: 'root', scripts: { 'build-storybook': build } })
      );
    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      '{ "storybookBuildDir": "storybook-static" }\n'
    );
    scripts('storybook build');
    commit();

    const check = await turboSnapCheck();
    expect(check?.status).toBe('warn');
    expect(check?.detail).toContain('Build it with --stats-json');

    scripts('storybook build --stats-json');
    expect(await turboSnapCheck()).toMatchObject({ title: 'TurboSnap is on by default' });
  });

  it('fails TurboSnap turned on when the prebuilt Storybook it uploads has no stats file', async () => {
    const files = (config: object, scripts: Record<string, string>) => {
      writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config));
      writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root', scripts }));
    };
    const prebuilt = { storybookBuildDir: 'storybook-static', onlyChanged: true };
    files(prebuilt, { 'build-storybook': 'storybook build' });
    commit();

    // Turned on on purpose, a missing stats file stops the build, so doctor fails it too.
    const check = await turboSnapCheck();
    expect(check).toMatchObject({
      status: 'fail',
      title: 'TurboSnap is on, but may have no stats file to read',
    });
    expect(check?.detail).toContain('each build stops');

    // The same folder named by doctor's flags, or by the chromatic script's -d.
    files({}, { 'build-storybook': 'storybook build' });
    expect(
      await turboSnapCheck(['--storybook-build-dir', 'storybook-static', '--only-changed'])
    ).toMatchObject({ status: 'fail' });
    files(
      {},
      {
        'build-storybook': 'storybook build',
        chromatic: 'chromatic -d storybook-static --only-changed',
      }
    );
    expect(await turboSnapCheck()).toMatchObject({
      status: 'fail',
      title: 'TurboSnap is set in the "chromatic" script, but may have no stats file to read',
    });

    files(prebuilt, { 'build-storybook': 'storybook build --stats-json' });
    expect(await turboSnapCheck()).toMatchObject({ status: 'pass', title: 'TurboSnap is on' });

    // The build skips .chromatic, so a stats file only there doesn't count.
    files(prebuilt, { 'build-storybook': 'storybook build' });
    mkdirSync(path.join(root, 'storybook-static', '.chromatic'), { recursive: true });
    writeFileSync(path.join(root, 'storybook-static', '.chromatic', 'preview-stats.json'), '{}');
    expect(await turboSnapCheck()).toMatchObject({ status: 'fail' });

    // A stats file already in the folder, even a subfolder, is what the build reads.
    mkdirSync(path.join(root, 'storybook-static', 'stats'), { recursive: true });
    writeFileSync(path.join(root, 'storybook-static', 'stats', 'preview-stats.json'), '{}');
    expect(await turboSnapCheck()).toMatchObject({ status: 'pass' });

    // Building from source, Chromatic adds --stats-json itself, whatever another script uploads.
    rmSync(path.join(root, 'storybook-static'), { recursive: true });
    files(
      { onlyChanged: true },
      {
        'build-storybook': 'storybook build',
        chromatic: 'chromatic',
        'chromatic:prebuilt': 'chromatic -d storybook-static',
      }
    );
    expect(await turboSnapCheck()).toMatchObject({ status: 'pass', title: 'TurboSnap is on' });
  });

  it('keeps onlyChanged.enable working as a no-op', async () => {
    writePackage('ui', true);
    commit();
    process.chdir(root);
    const info = vi.spyOn(clack.log, 'info');

    await main([
      '--project',
      'packages/ui',
      '--apply',
      'onlyChanged.enable',
      '--skip-update-check',
    ]);

    expect(readFileSync(uiConfig(), 'utf8')).toBe('{}\n');
    expect(info.mock.calls.map(([message]) => String(message))).toContainEqual(
      "Already in place, so there's nothing to apply: onlyChanged.enable"
    );
  });

  it('is off when the build names its stories', async () => {
    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      '{ "onlyStoryNames": ["Example/Button"] }\n'
    );
    commit();

    expect(await turboSnapCheck()).toMatchObject({
      title: 'TurboSnap is off, because the build names its stories',
    });
  });
});
