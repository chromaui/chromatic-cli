import { writeFileSync } from 'node:fs';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { describe, expect, it, vi } from 'vitest';

import { commit, findCheck, root, turboSnapCheck } from './__fixtures__/doctorRepository';
import { collectChecks, main } from './doctor';
import type { DoctorInput } from './setup/doctorInput';
import type { PackageManager } from './setup/install';
import { onlyChangedChecks } from './setup/onlyChangedChecks';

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

/** Doctor's input for a root with no flags, as loadDoctorInput would read it. */
const inputFor = (input: Partial<DoctorInput>) =>
  ({
    cwd: '/repo',
    configFile: '/repo/chromatic.config.json',
    flagKeys: new Set(),
    options: {},
    sources: {},
    ...input,
  }) as DoctorInput;

describe('TurboSnap on by default', () => {
  it('names a package script that turns it off', async () => {
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'root', scripts: { chromatic: 'chromatic --no-only-changed' } })
    );
    commit();

    const check = await turboSnapCheck();
    expect(check).toMatchObject({
      status: 'warn',
      title: 'The "chromatic" script turns TurboSnap off',
    });
    expect(check?.fix).toBeUndefined();

    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'root',
        scripts: { chromatic: 'chromatic --no-only-changed release/** --debug' },
      })
    );
    commit();
    const perBranch = await turboSnapCheck();
    expect(perBranch?.title).not.toBe('The "chromatic" script turns TurboSnap off');
    expect(await turboSnapCheck(['--no-only-changed=*'])).toMatchObject({
      status: 'warn',
      title: 'TurboSnap is off on this branch',
    });
    const otherBranch = await turboSnapCheck(['--no-only-changed=release/**']);
    expect(otherBranch?.title).not.toBe('TurboSnap is off on this branch');
    expect(
      await turboSnapCheck(['--no-only-changed=release/**', '--branch-name', 'release/1.0'])
    ).toMatchObject({
      title: 'TurboSnap is off on this branch',
      detail: expect.stringContaining('the branch "release/1.0"'),
    });
    // A build reads --branch-name HEAD as the checkout's branch, which !HEAD matches.
    expect(
      await turboSnapCheck(['--no-only-changed=!HEAD', '--branch-name', 'HEAD'])
    ).toMatchObject({ title: 'TurboSnap is off on this branch' });
  });

  // Yarn 1 drops the -- before the script's arguments; Yarn 4 passes it, and the CLI stops there.
  it.each<[PackageManager, string]>([
    ['yarn-classic', 'The "ci" script turns TurboSnap off'],
    ['yarn', 'TurboSnap is on by default'],
  ])('reads what %s passes to the script it runs', (packageManager, title) => {
    // eslint-disable-next-line no-restricted-syntax -- Script text doctor reads, not a command the test spawns.
    const scripts = { chromatic: 'chromatic', ci: 'yarn run chromatic -- --no-only-changed' };
    expect(onlyChangedChecks(inputFor({ packageManager, packageJson: { scripts } }))).toEqual([
      expect.objectContaining({ title }),
    ]);
  });

  it("reads Yarn 1 from the packageManager field, so its script's --no-only-changed counts", async () => {
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'root',
        packageManager: 'yarn@1.22.22',
        // eslint-disable-next-line no-restricted-syntax -- Script text doctor reads, not a command the test spawns.
        scripts: { chromatic: 'chromatic', ci: 'yarn run chromatic -- --no-only-changed' },
      })
    );
    commit();

    expect(await turboSnapCheck()).toMatchObject({ title: 'The "ci" script turns TurboSnap off' });
  });

  it.each<[Record<string, string>, string]>([
    // Read as a build reads the chromatic script: only it, and only a build, with its flags parsed.
    [{ chromatic: 'chromatic', check: 'chromatic doctor --only-changed' }, 'TurboSnap is off'],
    [{ chromatic: 'echo chromatic --only-changed' }, 'TurboSnap is off'],
    // A build refuses both flags at once; the build command check names the error.
    [{ chromatic: 'chromatic --only-changed --no-only-changed' }, 'TurboSnap is off'],
    // Doctor can't read these as the shell passes them, so it can't say the config file is enough.
    ...[
      'chromatic --config-file other.json --only-changed',
      String.raw`chromatic --only-changed=\false`,
      'chromatic --only-changed --log-level $LEVEL',
      // A build reads these spellings as --only-changed.
      'chromatic --onlyChanged --log-level $LEVEL',
      'chromatic --ONLY_CHANGED=main --log-level $LEVEL',
      'chromatic --ONLY_CHANGED=false --only-changed=main --log-level $LEVEL',
      'chromatic --config-file other.json --only-changed=false/*',
      'chromatic --only-changed=$FLAG',
      // A quoted shell operator before the flag mustn't hide it.
      'chromatic -o out --build-command "npm run build-storybook -- && echo built" --only-changed',
      'chromatic --branch-name "alpha|beta" --only-changed',
      'chromatic --log-prefix "|" --only-changed',
      String.raw`chromatic --log-prefix build\| --only-changed`,
      String.raw`chromatic --log-prefix "foo\";bar" --only-changed`,
      // The later spelling, past the quoted operator, overrides the earlier false.
      'chromatic --ONLY_CHANGED=false --build-command "npm run build-storybook -- && echo built" --only-changed=true',
    ].map((chromatic): [Record<string, string>, string] => [
      { chromatic },
      `Doctor can't tell whether the "chromatic" script turns TurboSnap on`,
    ]),
    [{ chromatic: 'chromatic --config-file other.json' }, 'TurboSnap is off'],
    // The flag belongs to the next command, not chromatic's.
    [
      { chromatic: 'chromatic --config-file other.json && echo --only-changed' },
      'TurboSnap is off',
    ],
    [{ chromatic: 'chromatic --config-file other.json&&echo --only-changed' }, 'TurboSnap is off'],
    [{ chromatic: 'chromatic --only-changed false --log-level $LEVEL' }, 'TurboSnap is off'],
    [{ chromatic: 'chromatic --only-changed=false --log-level $LEVEL' }, 'TurboSnap is off'],
    [{ chromatic: 'chromatic --onlyChanged=false --log-level $LEVEL' }, 'TurboSnap is off'],
    [
      {
        chromatic:
          'chromatic --ONLY_CHANGED=false --build-command "npm run build-storybook -- && echo built" --only-changed=false',
      },
      'TurboSnap is off',
    ],
    [
      { chromatic: 'chromatic --only-changed release/*' },
      'The "chromatic" script turns TurboSnap on for branches matching "release/*"',
    ],
    [
      { chromatic: 'chromatic --only-changed --no-only-changed main' },
      'The "chromatic" script turns TurboSnap on except for branches matching "main"',
    ],
  ])('with "onlyChanged": false and scripts %j, says %s', (scripts, title) => {
    const input = inputFor({
      configJson: { onlyChanged: false },
      options: { onlyChanged: false },
      packageJson: { scripts },
    });
    expect(onlyChangedChecks(input)).toEqual([expect.objectContaining({ title })]);
  });

  // Doctor reads the script's flags into the options a build sees, and names where they came from.
  it.each([
    ['chromatic --only-changed="false"', 'The "chromatic" script turns TurboSnap off'],
    [
      'chromatic --only-changed=$FLAG',
      `Doctor can't tell whether the "chromatic" script turns TurboSnap on`,
    ],
    [
      'chromatic --only-changed release/*',
      'The "chromatic" script turns TurboSnap on for branches matching "release/*"',
    ],
  ])('with "onlyChanged": false and the script %j, reports %s', async (chromatic, title) => {
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'root', scripts: { chromatic } })
    );
    writeFileSync(path.join(root, 'chromatic.config.json'), '{ "onlyChanged": false }\n');
    commit();
    expect(await turboSnapCheck()).toMatchObject({ title });
  });

  it.each(['{}', '{ "onlyChanged": "false," }'])(
    "with config %s, checks the value the script's --only-changed sets instead",
    async (config) => {
      writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ name: 'root', scripts: { chromatic: 'chromatic --only-changed' } })
      );
      writeFileSync(path.join(root, 'chromatic.config.json'), `${config}\n`);
      commit();
      const checks = await collectChecks(root);
      const titles = checks.map((check) => check.title);
      expect(titles).toContain('TurboSnap is set in the "chromatic" script');
      expect(titles.join('\n')).not.toMatch(/script turns TurboSnap on|onlyChanged is the text/);
    }
  );

  it('reads TurboSnap as the build the chromatic script runs does', async () => {
    const setUp = (chromatic: string, config: object) => {
      writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ name: 'root', scripts: { chromatic } })
      );
      writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config));
    };
    setUp('chromatic --only-changed', { onlyChanged: false, externals: ['src/**/*.css'] });
    commit();
    // The script's --only-changed lets externals through, as in its build.
    const checks = await collectChecks(root);
    const titles = checks.map((check) => check.title);
    expect(titles).not.toContain("These options don't work together");
    expect(titles).toContain('The "chromatic" script turns TurboSnap on');

    // Its --branch-name is the branch its --only-changed is matched against.
    setUp('chromatic --only-changed release --branch-name release', {});
    expect(await turboSnapCheck()).toMatchObject({
      title: 'TurboSnap is set in the "chromatic" script',
    });
    setUp('chromatic --only-changed main --branch-name release', {});
    expect(await turboSnapCheck()).toMatchObject({
      title: 'TurboSnap is off on this branch',
      detail: expect.stringContaining('the branch "release"'),
    });

    setUp('chromatic --no-only-changed', { onlyChanged: true });
    expect(await turboSnapCheck()).toMatchObject({
      title: 'The "chromatic" script turns TurboSnap off',
      detail: 'Its flags turn it off, so every build captures every story.',
    });

    setUp('chromatic --only-changed=false,', {});
    expect(await findCheck('is the text')).toMatchObject({
      title: 'The "chromatic" script\'s --only-changed is the text "false,", not false',
      fix: undefined,
    });

    // Doctor's own --only-changed replaces both of the script's TurboSnap flags.
    setUp('chromatic --only-changed --no-only-changed main', {});
    expect(await turboSnapCheck(['--only-changed', '--branch-name', 'main'])).toMatchObject({
      title: 'TurboSnap is on',
    });
  });

  it('names a package script that turns it on over "onlyChanged": false', async () => {
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'root', scripts: { chromatic: 'chromatic --only-changed' } })
    );
    writeFileSync(path.join(root, 'chromatic.config.json'), '{ "onlyChanged": false }\n');
    commit();

    expect(await turboSnapCheck()).toMatchObject({
      status: 'warn',
      title: 'The "chromatic" script turns TurboSnap on',
      detail: expect.stringContaining('Replace its TurboSnap flags with one --no-only-changed'),
    });
    // Doctor's own flags win over the script's.
    expect(await turboSnapCheck(['--no-only-changed'])).toMatchObject({
      title: 'TurboSnap is off',
    });

    // The config file already says false, so the fix can't turn TurboSnap off; it isn't in place.
    process.chdir(root);
    const info = vi.spyOn(clack.log, 'info');
    await expect(
      main(['--skip-update-check', '--apply', 'onlyChanged.disable'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining("doesn't offer onlyChanged.disable"),
    });
    expect(info.mock.calls.map(([message]) => String(message))).not.toContainEqual(
      expect.stringContaining('Already in place')
    );
  });
});
