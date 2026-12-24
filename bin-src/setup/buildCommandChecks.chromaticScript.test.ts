import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { collectChecks, main } from '../doctor';
import {
  buildCommandCheck,
  commit,
  project,
  root,
  titles,
  write,
} from './__fixtures__/buildCommandProject';

describe('build command check', () => {
  it("doesn't follow a script another package runs", async () => {
    project(
      { buildCommand: 'npm run build-storybook -w packages/ui --', outputDir: 'out' },
      { 'build-storybook': 'turbo run sb' }
    );
    expect(await buildCommandCheck()).toBeUndefined();
  });

  it.each([
    ['chromatic --no-only-changed --no-only-changed', {}],
    ['chromatic --config-file other.json', { 'other.json': '{}' }],
  ])("says nothing about %s when there's no build command", async (chromatic, files) => {
    project({}, { chromatic });
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(root, name), text);
    const lines = await titles();
    expect(lines.filter((title) => /options don't work|Doctor can't check/.test(title))).toEqual(
      []
    );
  });

  it('reads the chromatic script as a build does: its flags over the config, other scripts ignored', async () => {
    const turbo = { buildCommand: 'npx turbo run sb', outputDir: 'out' };
    project({});
    commit();
    write(
      { ...turbo, onlyChanged: true },
      {
        chromatic: 'chromatic',
        'chromatic:full': 'chromatic --no-only-changed',
      }
    );
    expect(await buildCommandCheck()).toMatchObject({ status: 'fail' });

    write({ ...turbo, onlyChanged: false }, { chromatic: 'chromatic --only-changed' });
    expect(await buildCommandCheck()).toMatchObject({ status: 'fail' });

    write(turbo, { chromatic: 'chromatic --no-only-changed=*' });
    expect(await buildCommandCheck()).toBeUndefined();
    // Flags doctor got describe the build instead, such as the one CI runs.
    expect(await buildCommandCheck(['--only-changed'])).toMatchObject({ status: 'fail' });

    write(
      { ...turbo, buildCommand: 'storybook build', onlyChanged: true },
      {
        chromatic: 'chromatic --build-command "npx turbo run sb" -o out',
      }
    );
    expect(await buildCommandCheck()).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('Command: npx turbo run sb'),
    });

    write(
      { buildScriptName: 'build-storybook' },
      {
        chromatic: 'chromatic --build-command "storybook build" -o out',
      }
    );
    const checks = await collectChecks(root, ['--skip-update-check']);
    expect(checks.find((check) => check.title.includes('"chromatic" script'))).toMatchObject({
      status: 'fail',
      title: 'The "chromatic" script\'s options don\'t work',
      detail: expect.stringContaining('--build-script-name'),
    });
  });

  it('offers no onlyChanged fix when the script passes externals', async () => {
    project(
      { buildCommand: 'npm run build-storybook', outputDir: 'out' },
      { chromatic: 'chromatic --externals "src/**"' }
    );
    const check = await buildCommandCheck();
    expect(check?.fix?.id).toBe('buildCommand.addSeparator');
    expect(check?.fix?.choices).toBeUndefined();
  });

  it.each([['--untraced', 'src/**'], ['--trace-changed'], ['--externals', 'src/**']])(
    'offers no onlyChanged fix when doctor gets %s, whatever the script passes',
    async (...flag) => {
      project(
        { buildCommand: 'npm run build-storybook', outputDir: 'out' },
        { chromatic: 'chromatic --exit-zero-on-changes' }
      );
      const check = await buildCommandCheck(flag);
      expect(check?.fix?.id).toBe('buildCommand.addSeparator');
      expect(check?.fix?.choices).toBeUndefined();
    }
  );

  it('skips a prebuilt Storybook doctor gets with -d, whatever the script passes', async () => {
    project(
      { buildCommand: 'npm run build-storybook', outputDir: 'out' },
      { chromatic: 'chromatic --exit-zero-on-changes' }
    );
    expect(await buildCommandCheck(['-d', 'storybook-static'])).toBeUndefined();
  });

  it("doesn't say it can't check a script that turns TurboSnap off", async () => {
    project({}, { chromatic: 'chromatic --config-file other.json --no-only-changed' });
    expect(await titles()).not.toContain(
      'Doctor can\'t check the build command in the "chromatic" script'
    );
  });

  it('ignores a prebuilt upload in another script', async () => {
    project({}, { chromatic: 'chromatic', 'chromatic:prebuilt': 'chromatic -d storybook-static' });
    const argv = ['--build-command', 'npx turbo run sb', '-o', 'out'];
    expect(await buildCommandCheck(argv)).toMatchObject({ status: 'fail' });
  });

  it.each([
    ['chromatic --config-file alternate.json', 'Run doctor with --config-file alternate.json'],
    ['chromatic --build-command "storybook build && node post.js" -o out', 'it quotes &&'],
    ["chromatic --build-command 'storybook build; node post.js' -o out", 'it quotes &&'],
  ])("says it can't check the build %s runs", async (script, reason) => {
    project({ buildCommand: 'storybook build', outputDir: 'out' }, { chromatic: script });
    const checks = await collectChecks(root, ['--skip-update-check']);
    expect(checks.find((check) => check.title.startsWith("Doctor can't check"))).toMatchObject({
      status: 'warn',
      title: 'Doctor can\'t check the build command in the "chromatic" script',
      detail: expect.stringContaining(reason),
    });
    expect(checks.find((check) => check.title.startsWith("Doctor can't check"))?.detail).toContain(
      'Chromatic adds --stats-json=<output dir> (--webpack-stats-json before Storybook 8.5) to it'
    );
    expect(checks.map((check) => check.title)).not.toContain(
      'The build command takes --stats-json'
    );
  });

  it("reports a script the CLI can't parse and keeps checking", async () => {
    project(
      { buildCommand: 'npx turbo run sb', outputDir: 'out' },
      { chromatic: 'chromatic --no-only-changed --no-only-changed' }
    );
    const checks = await collectChecks(root, ['--skip-update-check']);
    expect(checks.find((check) => check.title.includes('stop the build'))).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('can only be set once'),
    });
    expect(checks.length).toBeGreaterThan(1);
  });

  it('reads a quote inside the other kind as text', async () => {
    project({ onlyChanged: true }, { chromatic: 'chromatic --build-command "echo it\'s" -o out' });
    expect(await buildCommandCheck()).toMatchObject({
      title: 'The build command may not take --stats-json',
      detail: expect.stringContaining("Command: echo it's"),
    });
  });

  it('checks the build a script with --config-file runs when doctor reads that file', async () => {
    project(
      { buildCommand: 'storybook build', outputDir: 'out' },
      { chromatic: 'chromatic --config-file alternate.json' }
    );
    const alternate = { buildCommand: 'npx turbo run sb', outputDir: 'out' };
    writeFileSync(path.join(root, 'alternate.json'), JSON.stringify(alternate));
    process.chdir(root);
    expect(await buildCommandCheck(['--config-file', 'alternate.json'])).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('Command: npx turbo run sb'),
    });
  });

  it.each(['npx turbo run sb', 'npm run build-storybook'])(
    "keeps the script's --build-command %s when doctor gets --only-changed",
    async (command) => {
      project({}, { chromatic: `chromatic --build-command "${command}" -o out` });
      expect(await buildCommandCheck(['--only-changed'])).toMatchObject({
        status: 'fail',
        detail: expect.stringContaining(`Command: ${command}`),
      });
    }
  );

  it('leaves the config alone when the command comes from the script', async () => {
    project(
      { buildCommand: 'storybook build', outputDir: 'out' },
      { chromatic: 'chromatic --build-command "npm run build-storybook" -o out' }
    );
    const check = await buildCommandCheck();
    expect(check?.detail).toContain(
      'Add -- to the end of --build-command in the "chromatic" script'
    );
    expect(check?.fix?.id).toBe('onlyChanged.disable');
  });

  it("can't tell a script command with escaped quotes, which it may misread", async () => {
    project(
      { onlyChanged: true },
      { chromatic: String.raw`chromatic --build-command "npm run sb --label=\\"demo\\" --" -o out` }
    );
    expect(await buildCommandCheck()).toMatchObject({
      status: 'warn',
      title: 'The build command may not take --stats-json',
    });
  });

  it('offers no onlyChanged fix when externals, untraced or traceChanged need TurboSnap', async () => {
    project({ buildCommand: 'npm run build-storybook', outputDir: 'out', externals: ['src/**'] });
    const check = await buildCommandCheck();
    expect(check?.fix?.id).toBe('buildCommand.addSeparator');
    expect(check?.fix?.choices).toBeUndefined();
    expect(check?.detail).not.toContain('onlyChanged');
  });

  it('reads --build-command from the chromatic script, and gives advice without a rewrite', async () => {
    project(
      {},
      { chromatic: 'chromatic --build-command "npx turbo run sb" -o out --only-changed' }
    );
    const check = await buildCommandCheck();
    expect(check).toMatchObject({
      status: 'fail',
      title: "The build command doesn't take --stats-json",
      fix: undefined,
    });
    expect(check?.detail).toContain(
      'Add -- to the end of --build-command in the "chromatic" script'
    );
    expect(check?.detail).toContain('replace --only-changed in the script with --no-only-changed');
  });

  it('applies the trailing -- and the onlyChanged fix through --apply', async () => {
    project({ buildCommand: 'npm run build-storybook', outputDir: 'out' });
    process.chdir(root);
    const config = () => JSON.parse(readFileSync(path.join(root, 'chromatic.config.json'), 'utf8'));

    // A rerun, as a script retries, finds each fix in place and changes nothing.
    await main(['--skip-update-check', '--apply', 'buildCommand.addSeparator']);
    expect(config().buildCommand).toBe('npm run build-storybook --');
    expect(await buildCommandCheck()).toBeUndefined();
    await main(['--skip-update-check', '--apply', 'buildCommand.addSeparator']);
    expect(config().buildCommand).toBe('npm run build-storybook --');

    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      JSON.stringify({ buildCommand: 'node strict.js', outputDir: 'out' })
    );
    await main(['--skip-update-check', '--apply', 'onlyChanged.disable']);
    expect(config()).toMatchObject({ buildCommand: 'node strict.js', onlyChanged: false });
    await main(['--skip-update-check', '--apply', 'onlyChanged.disable']);
    expect(config()).toMatchObject({ buildCommand: 'node strict.js', onlyChanged: false });
  });
});
