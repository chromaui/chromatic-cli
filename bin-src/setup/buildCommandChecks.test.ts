import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collectChecks, main } from '../doctor';

let root: string;
const previous = process.cwd();

// Installs a package as a build resolves it, from the Storybook config directory.
function install(name: string, version: string, folder = root) {
  const directory = path.join(folder, 'node_modules', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, version }));
}

function project(
  config: Record<string, unknown>,
  scripts: Record<string, string> = {},
  storybook: [string, string] | null = ['storybook', '9.1.0']
) {
  if (storybook) install(...storybook);
  mkdirSync(path.join(root, '.storybook'));
  writeFileSync(path.join(root, '.storybook', 'main.ts'), 'export default {}\n');
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'ui', devDependencies: { chromatic: '^18.0.0' }, scripts })
  );
  writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config, undefined, 2));
  execFileSync('git', ['init', '-q'], { cwd: root });
}

// The finding about the build command, if any; a command that takes the argument passes.
async function buildCommandCheck(argv: string[] = []) {
  const checks = await collectChecks(root, ['--skip-update-check', ...argv]);
  return checks.find((check) => check.title.includes('build command') && check.status !== 'pass');
}

function write(config: Record<string, unknown>, scripts: Record<string, string>) {
  writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'ui', scripts }));
}

async function titles() {
  const checks = await collectChecks(root, ['--skip-update-check']);
  return checks.map((check) => check.title);
}

function commit() {
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'build-command-'));
  vi.stubEnv('CI', '1');
  vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
});

afterEach(() => {
  process.chdir(previous);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('build command check', () => {
  it.each([
    'npx storybook build -o out',
    'storybook build',
    'build-storybook -o out',
    'npm run build-storybook -- -o out',
    'npm run build-storybook --',
    'npm -w packages/ui run build-storybook --',
    'npx nx run @myorg/ui:build-storybook',
    'yarn build-storybook',
    'pnpm --filter ui build-storybook',
    'npx turbo run sb --filter=@myorg/ui --force --',
    'npm run build-storybook --stats-json=out',
    'pnpm --filter ui exec turbo run sb --',
  ])('says nothing for %s', async (buildCommand) => {
    project({ buildCommand, outputDir: 'out' });
    expect(await buildCommandCheck()).toBeUndefined();
  });

  it('passes a command that takes the argument, but not one that already passes its own', async () => {
    project({ buildCommand: 'npm run build-storybook --', outputDir: 'out' });
    expect(await titles()).toContain('The build command takes --stats-json');
    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      JSON.stringify({ buildCommand: 'npm run build-storybook --stats-json=out', outputDir: 'out' })
    );
    const after = await titles();
    expect(after.filter((title) => title.includes('build command'))).toEqual([]);
  });

  // npm 12 and later reject the argument without --, and turbo always does.
  it.each([
    ['npm run build-storybook', 'fail', 'npm 12 and later reject it'],
    ['npm run-script build-storybook -w ui', 'fail', 'npm 12 and later reject it'],
    ['npm exec storybook build', 'fail', 'npm 12 and later reject it'],
    ['npx turbo@2 run sb', 'fail', 'turbo rejects'],
    ['node_modules/.bin/turbo run sb', 'fail', 'turbo rejects'],
    ['npx turbo run sb --filter=@myorg/ui', 'fail', 'turbo rejects'],
    ['yarn turbo run sb', 'fail', 'turbo rejects'],
    ['yarn run turbo run sb', 'fail', 'turbo rejects'],
    ['pnpm --filter ui exec turbo run sb', 'fail', 'turbo rejects'],
  ])('flags %s, with both fixes', async (buildCommand, status, reason) => {
    project({ buildCommand, outputDir: 'out' });
    const check = await buildCommandCheck();
    expect(check).toMatchObject({
      status,
      title: "The build command doesn't take --stats-json",
      fix: { id: 'buildCommand.addSeparator' },
    });
    expect(check?.detail).toContain('Chromatic adds --stats-json=<output dir> to the end');
    expect(check?.detail).toContain(reason);
    expect(check?.fix?.choices?.map((choice) => choice.fix.id)).toEqual([
      'buildCommand.addSeparator',
      'onlyChanged.disable',
    ]);
  });

  describe('the stats flag it names', () => {
    const config = { buildCommand: 'npm run build-storybook', outputDir: 'out' };

    // A build adds --webpack-stats-json before Storybook 8.5, and when it finds no Storybook.
    it.each([
      ['@storybook/react', '6.2.0', '--webpack-stats-json'],
      ['storybook', '8.4.7', '--webpack-stats-json'],
      ['storybook', '8.5.0', '--stats-json'],
      [undefined, undefined, '--webpack-stats-json'],
    ])('is the one a build adds for %s %s: %s', async (name, version, flag) => {
      project(config, {}, name && version ? [name, version] : null);
      const check = await buildCommandCheck();
      expect(check?.title).toBe(`The build command doesn't take ${flag}`);
      expect(check?.detail).toContain(`Chromatic adds ${flag}=<output dir> to the end`);

      write({ ...config, buildCommand: 'npm run build-storybook --' }, {});
      expect(await titles()).toContain(`The build command takes ${flag}`);
    });

    it('is none before Storybook 6.2, which still reports the script', async () => {
      project(config, {}, ['@storybook/react', '6.1.21']);
      expect(await titles()).not.toContainEqual(expect.stringContaining('build command'));
      // The script's own problems don't depend on the version.
      write(config, { chromatic: 'chromatic --no-only-changed --no-only-changed' });
      const checks = await collectChecks(root, ['--skip-update-check']);
      expect(checks).toContainEqual(
        expect.objectContaining({
          status: 'fail',
          title: expect.stringContaining('"chromatic" script'),
          detail: expect.stringContaining('can only be set once'),
        })
      );
      write(config, { chromatic: 'chromatic --config-file alternate.json' });
      expect(await titles()).toContain(
        'Doctor can\'t check the build command in the "chromatic" script'
      );
    });

    it('is for the Storybook the chromatic script builds', async () => {
      // The root has a newer Storybook than the package the script builds.
      const ui = path.join(root, 'packages', 'ui');
      mkdirSync(path.join(ui, '.storybook'), { recursive: true });
      writeFileSync(path.join(ui, '.storybook', 'main.ts'), 'export default {}\n');
      install('storybook', '8.4.7', ui);
      project(config, { chromatic: 'chromatic --storybook-base-dir packages/ui' });
      expect(await buildCommandCheck()).toMatchObject({
        title: "The build command doesn't take --webpack-stats-json",
      });
      install('storybook', '6.1.21', ui);
      expect(await buildCommandCheck()).toBeUndefined();
    });

    it("is for a Yarn Plug'n'Play project's Storybook on doctor's first run", async () => {
      // Storybook resolves only once doctor loads this .pnp.cjs, which it may do only once allowed.
      project(config, {}, null);
      const setup = `const fs = require('fs'); const dir = __dirname + '/node_modules/storybook';
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(dir + '/package.json', '{"name":"storybook","version":"9.1.0"}');`;
      writeFileSync(path.join(root, '.pnp.cjs'), `module.exports = { setup() { ${setup} } };\n`);
      // A fresh module graph, where nothing has allowed the runtime yet.
      vi.resetModules();
      const doctor = await import('../doctor');
      const checks = await doctor.collectChecks(root, ['--skip-update-check']);
      expect(checks.map((check) => check.title)).toContain(
        "The build command doesn't take --stats-json"
      );
    });
  });

  // A runner passes the argument on to the script, so the script's own text decides.
  it.each([
    ['npm run build-storybook --', 'turbo run sb', 'fail', "The build command doesn't take"],
    ['yarn build-storybook', 'turbo run sb', 'fail', "The build command doesn't take"],
    [
      'yarn build-storybook',
      'cross-env NODE_ENV=production turbo run sb',
      'fail',
      "The build command doesn't take",
    ],
    ['pnpm run build-storybook', 'npm run real', 'fail', "The build command doesn't take"],
    ['bun run build-storybook', 'node build.js', 'warn', 'The build command may not take'],
    ['yarn build-storybook', 'yarn build-storybook', 'warn', 'The build command may not take'],
    ['npm run build-storybook', 'turbo run sb', 'fail', "The build command doesn't take"],
    [
      'yarn build-storybook',
      'dotenv -e .env storybook build',
      'warn',
      'The build command may not take',
    ],
  ])('follows %s into a script that runs %s', async (buildCommand, script, status, title) => {
    project({ buildCommand, outputDir: 'out' }, { 'build-storybook': script });
    const check = await buildCommandCheck();
    expect(check).toMatchObject({ status, title: expect.stringContaining(title) });
    expect(check?.detail).toContain(`The "build-storybook" script: ${script}`);
    // -- at the end of the build command doesn't reach the script, so only TurboSnap off is offered.
    expect(check?.fix?.id).toBe('onlyChanged.disable');
  });

  it.each([
    'storybook build',
    'NODE_OPTIONS=--max-old-space-size=4096 storybook build',
    'cross-env NODE_ENV=production storybook build',
    'dotenv -e .env -- storybook build',
  ])('passes a runner whose script runs %s', async (script) => {
    project(
      { buildCommand: 'npm run build-storybook --', outputDir: 'out' },
      { 'build-storybook': script }
    );
    expect(await buildCommandCheck()).toBeUndefined();
  });

  it('fails npm run without -- when the user turned TurboSnap on', async () => {
    project({ buildCommand: 'npm run build-storybook', outputDir: 'out', onlyChanged: true });
    const check = await buildCommandCheck();
    expect(check?.status).toBe('fail');
    expect(check?.detail).toContain('unless it comes after --, so the build fails.');
  });

  it.each([
    'node strict.js',
    'make storybook',
    'npm run a && npm run b',
    'npm start',
    'pnpm --filter ui exec node strict.js',
    // turbo may be an option's value here, or a program; doctor can't tell which.
    'pnpm --filter ui turbo run sb',
    'pnpm --filter turbo build-storybook',
    'node build.js turbo target',
    'npx nx run-many -t build-storybook',
  ])("can't tell for %s, and offers only onlyChanged", async (buildCommand) => {
    project({ buildCommand, outputDir: 'out' });
    expect(await buildCommandCheck()).toMatchObject({
      status: 'warn',
      title: 'The build command may not take --stats-json',
      fix: { id: 'onlyChanged.disable', question: expect.any(String) },
    });
  });

  it('skips when TurboSnap is off: onlyChanged false, a script that turns it off, or Vitest', async () => {
    project({ buildCommand: 'npm run build-storybook', outputDir: 'out', onlyChanged: false });
    expect(await buildCommandCheck()).toBeUndefined();
    const config = { buildCommand: 'npm run build-storybook', outputDir: 'out' };
    writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config));
    expect(await buildCommandCheck(['--no-only-changed'])).toBeUndefined();
    expect(await buildCommandCheck(['--vitest'])).toBeUndefined();
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'ui', scripts: { chromatic: 'chromatic --no-only-changed' } })
    );
    expect(await buildCommandCheck()).toBeUndefined();
  });

  describe('a script whose flags the build refuses', () => {
    // A script with a flag the build refuses fails its check, and doctor still reports the rest.
    it('fails a script whose flags stop the build, such as an unknown one', async () => {
      project({}, { chromatic: 'chromatic --no-such-flag' });
      const checks = await collectChecks(root);
      expect(checks.find((check) => check.title.includes('stop the build'))).toMatchObject({
        status: 'fail',
        title: 'The "chromatic" script\'s flags stop the build before it starts',
        detail: "unknown option '--no-such-flag'",
      });
      expect(checks.length).toBeGreaterThan(1);
    });

    // The build refuses a word after its flags; `chromatic main` and words after -- still run.
    it.each([
      ['chromatic --ci extra', 'fail'],
      ['chromatic main --ci', undefined],
      ['chromatic --ci -- extra', undefined],
    ])('reads words after the flags in %s', async (script, status) => {
      project({}, { chromatic: script });
      const checks = await collectChecks(root);
      expect(checks.find((check) => check.title.includes('stop the build'))?.status).toBe(status);
    });

    // The shell fills in $CI, which doctor reads as written, so doctor can't tell.
    it.each([
      ['chromatic --ci=$CI', 'warn'],
      [String.raw`chromatic --ci=tr\ue`, 'warn'],
      ['chromatic --log-level $LEVEL', 'warn'],
      // A variable elsewhere doesn't hide a flag the build refuses whatever the shell fills in.
      ['chromatic --no-such-flag --branch-name $BRANCH', 'fail'],
      ['chromatic --ci=yes --branch-name $BRANCH', 'fail'],
    ])('reads shell variables and escapes in %s as unknown', async (script, status) => {
      project({}, { chromatic: script });
      const checks = await collectChecks(root);
      expect(checks.find((check) => check.title.includes("script's flags"))).toMatchObject({
        status,
      });
    });
  });

  it('skips a prebuilt Storybook, which runs no build command', async () => {
    project({ buildCommand: 'npm run build-storybook', outputDir: 'out' });
    expect(await buildCommandCheck(['--storybook-build-dir', 'out'])).toBeUndefined();
  });

  it('skips a branch TurboSnap is off on, and checks the branch the build names', async () => {
    project({ buildCommand: 'npx turbo run sb', outputDir: 'out', onlyChanged: 'release/*' });
    commit();
    expect(await buildCommandCheck()).toBeUndefined();
    expect(await buildCommandCheck(['--branch-name', 'release/1'])).toMatchObject({
      status: 'fail',
    });
    // As in a build, --branch-name HEAD means the checkout's branch.
    execFileSync('git', ['checkout', '-qb', 'release/1'], { cwd: root });
    expect(await buildCommandCheck(['--branch-name', 'HEAD'])).toMatchObject({ status: 'fail' });
    expect(await buildCommandCheck(['--only-changed', '*'])).toMatchObject({ status: 'fail' });
    expect(await buildCommandCheck(['--only-changed', '--no-only-changed', '*'])).toBeUndefined();
    // As in a build, CHROMATIC_BRANCH counts only with CHROMATIC_SHA.
    vi.stubEnv('CHROMATIC_BRANCH', 'feature');
    expect(await buildCommandCheck()).toMatchObject({ status: 'fail' });
    vi.stubEnv('CHROMATIC_SHA', 'abc123');
    expect(await buildCommandCheck()).toBeUndefined();
  });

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
