import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { commit, findCheck, mainConfig, root, script } from './__fixtures__/doctorRepository';
import { collectChecks, main } from './doctor';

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

describe('fixes doctor holds back', () => {
  it("doesn't turn onlyChanged off while options that need it are set", async () => {
    writeFileSync(path.join(root, 'chromatic.config.json'), '{ "onlyChanged": "false," }\n');
    commit();
    const plain = await findCheck('onlyChanged is the text');
    expect(plain?.fix).toBeDefined();

    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      '{ "onlyChanged": "false,", "externals": ["assets/**"] }\n'
    );
    const withExternals = await findCheck('onlyChanged is the text');
    expect(withExternals?.fix).toBeUndefined();

    // A build rejects an empty list without onlyChanged too.
    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      '{ "onlyChanged": "false,", "untraced": [] }\n'
    );
    const withEmpty = await findCheck('onlyChanged is the text');
    expect(withEmpty?.fix).toBeUndefined();
  });

  it('checks the values the chromatic script passes, naming it, with no config fix for them', async () => {
    mkdirSync(path.join(root, '.storybook'));
    writeFileSync(path.join(root, '.storybook', 'main.ts'), 'export default {}\n');
    mkdirSync(path.join(root, 'src', 'x'), { recursive: true });
    writeFileSync(path.join(root, 'src', 'x', 'a.css'), '');
    const chromatic =
      'chromatic --build-script-name build-storybook --untraced "x/*.css" --project-token $TOKEN --storybook-config-dir ~/sb';
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'root', scripts: { 'build-storybook': 'storybook build', chromatic } })
    );
    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      '{ "buildScriptName": "nope", "untraced": ["src/*.css"] }\n'
    );
    commit();
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);

    const checks = await collectChecks(root);
    const titles = checks.map((check) => check.title);
    expect(titles).toContain('Builds Storybook with the "build-storybook" script');
    expect(titles.join('\n')).not.toMatch(/"nope" script|untraced src/);
    // Editing the config file wouldn't change the script's glob, so there's no retarget fix.
    expect(await findCheck('--untraced x/*.css')).toMatchObject({
      status: 'warn',
      title: 'The "chromatic" script\'s --untraced x/*.css matches no files',
      detail: expect.stringContaining('src/x/*.css matches 1'),
      fix: undefined,
    });
    // Doctor reads nothing the shell expands, so $TOKEN isn't taken as the token, and ~/sb isn't
    // looked for in the project.
    expect(titles).toContain('No project token in this environment');
    expect(titles.join('\n')).not.toMatch(/~\/sb/);
    // Nor a script that changes folders first, whose paths are relative to that folder.
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'root',
        scripts: { chromatic: 'cd app && chromatic --storybook-config-dir sb' },
      })
    );
    const moved = await collectChecks(root);
    expect(moved.map((check) => check.title).join('\n')).not.toMatch(/storybook-config-dir/);
    // Doctor's own flags stand for CI's and win over the script's.
    const flagged = await collectChecks(root, ['--untraced', 'other/*.css']);
    expect(flagged.map((check) => check.title)).toContain('untraced other/*.css matches no files');
  });

  it("builds from the build script's -c when the chromatic script uploads with -d", async () => {
    mkdirSync(path.join(root, 'config', 'sb'), { recursive: true });
    writeFileSync(path.join(root, 'config', 'sb', 'main.ts'), 'export default {}\n');
    const storybook = path.join(root, 'node_modules', 'storybook');
    mkdirSync(storybook, { recursive: true });
    writeFileSync(
      path.join(storybook, 'package.json'),
      JSON.stringify({ name: 'storybook', version: '9.1.0', bin: { storybook: './index.cjs' } })
    );
    writeFileSync(path.join(storybook, 'index.cjs'), '');
    const scripts = {
      'build-storybook': 'storybook build -c config/sb',
      chromatic: 'chromatic -d storybook-static',
    };
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root', scripts }));
    commit();

    // CI builds Storybook with the build script before the chromatic script uploads it, so doctor
    // can build from the same config folder.
    const stats = await findCheck('preview-stats.json');
    expect(stats).toMatchObject({ storybookBuild: expect.objectContaining({ cwd: root }) });
  });

  it("doesn't move the config's token when the environment has another one", async () => {
    writeFileSync(path.join(root, 'chromatic.config.json'), '{ "projectToken": "chpt_config1" }\n');
    commit();

    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_shell22');
    const other = await findCheck('token is in the config file');
    expect(other?.fix).toBeUndefined();
    expect(other?.detail).toContain('set to another token here');

    // The shell's token wins over .env either way, even when .env already has the same one.
    writeFileSync(path.join(root, '.env'), 'CHROMATIC_PROJECT_TOKEN=chpt_shell22\n');
    const both = await findCheck('token is in the config file');
    expect(both?.fix).toBeUndefined();

    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_config1');
    const same = await findCheck('token is in the config file');
    expect(same?.fix).toBeDefined();
  });
});

describe("a prebuilt Storybook and the build script's -c", () => {
  const prebuilt = ['--project', '.', '--storybook-build-dir', 'sb', '--skip-update-check'];
  const warning = async (argv = prebuilt) => {
    const checks = await collectChecks(root, argv);
    return checks.find((check) => check.title.startsWith('The build reads'));
  };

  beforeEach(() => {
    mainConfig('packages', 'ui', '.storybook');
    mkdirSync(path.join(root, 'sb'));
    writeFileSync(path.join(root, 'sb', 'iframe.html'), '<html></html>');
    writeFileSync(path.join(root, 'sb', 'index.html'), '<html></html>');
    writeFileSync(path.join(root, 'chromatic.config.json'), '{}\n');
    script('storybook build -c ./packages/ui/.storybook');
    commit();
    process.chdir(root);
  });

  it('warns when the build reads another folder, and sets storybookConfigDir to the -c', async () => {
    expect(await warning()).toMatchObject({
      status: 'warn',
      title:
        'The build reads .storybook, but the "build-storybook" script uses -c ./packages/ui/.storybook',
      detail:
        "With storybookBuildDir, Chromatic doesn't run the script, so TurboSnap 2.0 can't find your Storybook config and skips the build.",
      fix: {
        id: 'storybookConfigDir.fromScript',
        question: 'Does the "build-storybook" script build the Storybook in sb?',
      },
    });
    // Without a prebuilt Storybook, the build runs the script and reads its -c.
    expect(await warning(['--project', '.', '--skip-update-check'])).toBeUndefined();
    // The chromatic script's -d uploads the same way as doctor's own.
    const scripts = {
      'build-storybook': 'storybook build -c ./packages/ui/.storybook',
      chromatic: 'chromatic -d sb',
    };
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root', scripts }));
    expect(await warning(['--project', '.', '--skip-update-check'])).toMatchObject({
      title:
        'The build reads .storybook, but the "build-storybook" script uses -c ./packages/ui/.storybook',
      fix: { id: 'storybookConfigDir.fromScript' },
    });
    script('storybook build -c ./packages/ui/.storybook');

    await main([...prebuilt, '--apply', 'storybookConfigDir.fromScript']);
    expect(JSON.parse(readFileSync(path.join(root, 'chromatic.config.json'), 'utf8'))).toEqual({
      storybookConfigDir: './packages/ui/.storybook',
    });
    expect(await warning()).toBeUndefined();
    const info = vi.spyOn(clack.log, 'info');
    await expect(
      main([...prebuilt, '--apply', 'storybookConfigDir.fromScript'])
    ).resolves.toBeUndefined();
    expect(info.mock.calls.map(([message]) => String(message))).toContainEqual(
      "Already in place, so there's nothing to apply: storybookConfigDir.fromScript"
    );
  });

  it('warns only when the -c names another folder with a main config', async () => {
    // A -c that names the folder the build reads anyway, spelled differently, isn't a mismatch.
    mainConfig('.storybook');
    script('storybook build -c ./.storybook/');
    expect(await warning()).toBeUndefined();
    // With a config in both, the build reads the wrong one rather than none.
    script('storybook build -c packages/ui/.storybook');
    const both = await warning();
    expect(both?.detail).toBe(
      "With storybookBuildDir, Chromatic doesn't run the script, so it reads the Storybook config in .storybook instead."
    );
    // A -c with no main config in it, such as a typo, gets no fix that points the build there.
    script('storybook build -c packages/iu/.storybook');
    expect(await warning()).toBeUndefined();

    // With storybookBaseDir, the build reads -c and storybookConfigDir from that folder, not cwd.
    mainConfig('packages', 'ui', 'config');
    script('storybook build -c config');
    const based = await warning([...prebuilt, '--storybook-base-dir', 'packages/ui']);
    expect(based?.title).toBe(
      'The build reads packages/ui/.storybook, but the "build-storybook" script uses -c config'
    );
  });
});

describe('fixes already in place', () => {
  it('are named by the checks that show them, so naming one with --apply again does nothing', async () => {
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        scripts: { 'build-storybook': 'storybook build' },
        devDependencies: { chromatic: '^18.0.0' },
      })
    );
    mkdirSync(path.join(root, '.storybook'));
    writeFileSync(path.join(root, '.storybook', 'main.ts'), 'export default {}\n');
    const config = (json: object) =>
      writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(json));
    config({ onlyChanged: true, storybookConfigDir: '.storybook' });
    commit();
    const inPlace = async () => {
      const checks = await collectChecks(root);
      return checks.flatMap((c) => c.inPlace ?? []);
    };

    expect(await inPlace()).toEqual(
      expect.arrayContaining([
        'chromatic.addDependency',
        'buildScript.add',
        'buildScriptName.set',
        'onlyChanged.enable',
        'onlyChanged.setBoolean',
        'storybookConfigDir.rebase',
        'projectToken.moveToEnv',
      ])
    );

    config({ playwright: true });
    expect(await inPlace()).toEqual(
      expect.arrayContaining(['playwright.enable', 'onlyChanged.remove'])
    );
    config({ playwright: true, onlyChanged: true });
    expect(await inPlace()).not.toContain('onlyChanged.remove');
    // Each in-place ID is one the project no longer needs: the token isn't moved while it's there.
    config({ projectToken: 'chpt_x', onlyChanged: 'true,' });
    const left = await inPlace();
    expect(left).not.toContain('projectToken.moveToEnv');
    expect(left).not.toContain('onlyChanged.setBoolean');
  });
});
