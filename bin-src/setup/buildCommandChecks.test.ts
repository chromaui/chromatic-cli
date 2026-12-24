import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import { collectChecks } from '../doctor';
import {
  buildCommandCheck,
  commit,
  install,
  project,
  root,
  titles,
  write,
} from './__fixtures__/buildCommandProject';
import { classify } from './buildCommandKind';

describe('build command check', () => {
  // The command's text decides what it does with the argument, so classify reads each row.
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
    'pnpm --filter ui exec turbo run sb --',
  ])('reads %s as passing the argument on', (buildCommand) => {
    expect(classify(buildCommand, true, {}, 0)).toEqual({ kind: 'forwards' });
  });

  // A command that already passes its own stats flag gets none, whatever its text.
  it.each(['npx storybook build -o out', 'npm run build-storybook --stats-json=out'])(
    'says nothing for %s',
    async (buildCommand) => {
      project({ buildCommand, outputDir: 'out' });
      expect(await buildCommandCheck()).toBeUndefined();
    }
  );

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
    ['npm run build-storybook', 'npm'],
    ['npm run-script build-storybook -w ui', 'npm'],
    ['npm exec storybook build', 'npm'],
    ['npx turbo@2 run sb', 'turbo'],
    ['node_modules/.bin/turbo run sb', 'turbo'],
    ['npx turbo run sb --filter=@myorg/ui', 'turbo'],
    ['yarn turbo run sb', 'turbo'],
    ['yarn run turbo run sb', 'turbo'],
    ['pnpm --filter ui exec turbo run sb', 'turbo'],
  ])('reads %s as %s, which needs -- to pass the argument on', (buildCommand, kind) => {
    expect(classify(buildCommand, true, {}, 0)).toEqual({ kind });
  });

  // Arguments without shell syntax, and never `--` itself.
  const argument = fc.stringMatching(/^[\w@/=.:-]{1,12}$/).filter((value) => value !== '--');
  const npmCommand = fc
    .tuple(
      fc.subarray(['-w packages/ui', '--workspace=ui', '--prefix ui', '-s', '--silent']),
      fc.constantFrom('run', 'run-script', 'exec'),
      fc.stringMatching(/^[a-z][\w:-]{0,15}$/),
      fc.array(argument, { maxLength: 4 })
    )
    .map(([options, verb, script, rest]) => ['npm', ...options, verb, script, ...rest].join(' '));
  const turboCommand = fc
    .tuple(
      fc.constantFrom(
        '',
        'npx ',
        'npx -y ',
        'bunx ',
        'yarn ',
        'yarn run ',
        'yarn dlx ',
        'pnpm ',
        'pnpm run ',
        'pnpm dlx ',
        'pnpm --filter ui exec ',
        './node_modules/.bin/',
        'node_modules/.bin/'
      ),
      fc.constantFrom('', '@2', '@latest'),
      fc.stringMatching(/^[a-z][\w:-]{0,15}$/),
      fc.array(argument, { maxLength: 4 })
    )
    .map(([runner, version, task, rest]) =>
      [`${runner}turbo${version} run`, task, ...rest].join(' ')
    );

  it('reads any npm run or turbo command as passing the argument on once it ends in --', async () => {
    await fc.assert(
      fc.property(
        fc.oneof(
          npmCommand.map((command) => ({ command, kind: 'npm' })),
          turboCommand.map((command) => ({ command, kind: 'turbo' }))
        ),
        ({ command, kind }) => {
          expect(classify(command, true, {}, 0)).toEqual({ kind });
          expect(classify(`${command} --`, true, {}, 0)).toEqual({ kind: 'forwards' });
        }
      )
    );
  });

  it.each([
    ['npm run build-storybook', 'fail', 'npm 12 and later reject it'],
    ['npx turbo run sb --filter=@myorg/ui', 'fail', 'turbo rejects'],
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
    ['npm run build-storybook --', 'turbo run sb', 'turbo'],
    ['yarn build-storybook', 'turbo run sb', 'turbo'],
    ['yarn build-storybook', 'cross-env NODE_ENV=production turbo run sb', 'turbo'],
    ['pnpm run build-storybook', 'npm run real', 'npm'],
    ['bun run build-storybook', 'node build.js', 'unknown'],
    ['yarn build-storybook', 'yarn build-storybook', 'unknown'],
    ['npm run build-storybook', 'turbo run sb', 'turbo'],
    ['yarn build-storybook', 'dotenv -e .env storybook build', 'unknown'],
  ])('follows %s into a script that runs %s, which reads as %s', (buildCommand, script, kind) => {
    expect(classify(buildCommand, true, { 'build-storybook': script }, 0)).toEqual({
      kind,
      script: 'build-storybook',
    });
  });

  it.each([
    ['npm run build-storybook --', 'turbo run sb', 'fail', "The build command doesn't take"],
    ['bun run build-storybook', 'node build.js', 'warn', 'The build command may not take'],
  ])('names the script %s runs, %s, in the check', async (buildCommand, script, status, title) => {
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
  ])('passes a runner whose script runs %s', (script) => {
    expect(classify('npm run build-storybook --', true, { 'build-storybook': script }, 0)).toEqual({
      kind: 'forwards',
      script: 'build-storybook',
    });
  });

  it('says nothing for a runner whose script passes the argument on', async () => {
    project(
      { buildCommand: 'npm run build-storybook --', outputDir: 'out' },
      { 'build-storybook': 'cross-env NODE_ENV=production storybook build' }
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
  ])("can't tell for %s", (buildCommand) => {
    expect(classify(buildCommand, true, {}, 0)).toEqual({ kind: 'unknown' });
  });

  it.each(['node strict.js', 'npm run a && npm run b'])(
    "can't tell for %s, and offers only onlyChanged",
    async (buildCommand) => {
      project({ buildCommand, outputDir: 'out' });
      expect(await buildCommandCheck()).toMatchObject({
        status: 'warn',
        title: 'The build command may not take --stats-json',
        fix: { id: 'onlyChanged.disable', question: expect.any(String) },
      });
    }
  );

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
});
