import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collectChecks, main } from './doctor';
import { startFakeIndex } from './setup/chromaticIndex.fake';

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

let root: string;
const uiConfig = () => path.join(root, 'packages', 'ui', 'chromatic.config.json');
const previous = process.cwd();

function writePackage(name: string, setUp: boolean) {
  const directory = path.join(root, 'packages', name);
  mkdirSync(path.join(directory, '.storybook'), { recursive: true });
  writeFileSync(path.join(directory, '.storybook', 'main.ts'), 'export default {}\n');
  writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({ name, scripts: { 'build-storybook': 'storybook build' } })
  );
  if (setUp) writeFileSync(path.join(directory, 'chromatic.config.json'), '{}\n');
}

function commit() {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
}

// Runs doctor on packages/ui without a terminal, applying the fixes with these IDs.
const applyToUi = (...ids: string[]) =>
  main([
    '--project',
    'packages/ui',
    '--skip-update-check',
    ...ids.flatMap((id) => ['--apply', id]),
  ]);

async function turboSnapCheck(argv: string[] = []) {
  const checks = await collectChecks(root, argv);
  return checks.find((check) => check.title.includes('TurboSnap'));
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'doctor-test-'));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root' }));
  vi.stubEnv('CI', '1');
  // Nothing answers, so a token in the shell never reaches Chromatic.
  vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
});

afterEach(() => {
  process.chdir(previous);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('doctor without a terminal', () => {
  it('asks for --project at a monorepo root with several set-up projects', async () => {
    writePackage('ui', true);
    writePackage('web', true);
    writePackage('docs', false);
    commit();
    process.chdir(root);

    await expect(main([])).rejects.toMatchObject({
      exitCode: 2,
      message: 'Found 2 projects with Chromatic set up. Pass --project <directory> to check one.',
    });
  });

  it('asks for --project when no project is set up', async () => {
    writePackage('ui', false);
    commit();
    process.chdir(root);

    await expect(main([])).rejects.toMatchObject({
      exitCode: 2,
      message: 'Found no projects with Chromatic set up. Pass --project <directory> to check one.',
    });
  });
});

describe('doctor where there is no project', () => {
  it('stops before any check and points to init', async () => {
    mkdirSync(path.join(root, 'packages', 'lib'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'lib', 'package.json'), '{ "name": "lib" }');
    commit();
    process.chdir(root);

    await expect(main(['--project', 'packages/lib', '--fix', '--yes'])).rejects.toMatchObject({
      exitCode: 2,
      message:
        'No Storybook or test config found in packages/lib. Run npx chromatic init --project packages/lib to set one up.',
    });
    expect(existsSync(path.join(root, 'packages', 'lib', 'chromatic.config.json'))).toBe(false);
  });

  it("fails a check when the build script's -c names a file, not a folder", async () => {
    // Absolute, as a script can pass it; doctor checks it rather than finding no project.
    const readme = path.join(root, 'README.md');
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ scripts: { 'build-storybook': `storybook build -c ${readme}` } })
    );
    writeFileSync(readme, '# app\n');
    commit();
    process.chdir(root);

    expect(await collectChecks(root)).toContainEqual(
      expect.objectContaining({ status: 'fail', title: 'No Storybook found at README.md' })
    );
    await expect(main(['--skip-update-check'])).rejects.toMatchObject({ exitCode: 1 });
    expect(await collectChecks(root, ['--storybook-build-dir', 'README.md'])).toContainEqual(
      expect.objectContaining({
        status: 'fail',
        title: "storybookBuildDir README.md isn't a folder",
        detail: "Point it at Storybook's build folder.",
      })
    );

    // storybookConfigDir naming the same file fails once, with the option values.
    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      '{ "storybookConfigDir": "README.md" }'
    );
    const checks = await collectChecks(root);
    expect(checks).toContainEqual(
      expect.objectContaining({
        group: 'Values',
        status: 'fail',
        title: "storybookConfigDir README.md isn't a folder",
        detail: expect.stringContaining('.storybook'),
      })
    );
    const titles = checks.map((check) => check.title).join('\n');
    expect(titles).not.toMatch(/No Storybook found|README.md exists/);
  });

  it('points to init when a .storybook here or above is a file, not a folder', async () => {
    writeFileSync(path.join(root, '.storybook'), 'not a folder\n');
    mkdirSync(path.join(root, 'packages', 'lib'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'lib', 'package.json'), '{ "name": "lib" }');
    commit();
    process.chdir(root);

    await expect(main(['--project', 'packages/lib'])).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining('Run npx chromatic init --project packages/lib'),
    });
    await expect(main([])).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining('Run npx chromatic init to set one up'),
    });
    // --project names a folder.
    await expect(main(['--project', 'package.json'])).rejects.toMatchObject({
      exitCode: 1,
      message: 'No directory at package.json',
    });
    // Nor does it hide a set-up package from the root.
    writePackage('ui', true);
    commit();
    await expect(main(['--skip-update-check'])).resolves.toBeUndefined();
    // Unless the root's build script names it, which makes it the root's broken Storybook.
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ scripts: { 'build-storybook': 'storybook build -c .storybook' } })
    );
    commit();
    await expect(main(['--skip-update-check'])).rejects.toMatchObject({
      exitCode: 1,
      message: 'Some checks failed',
    });
  });

  it("offers no rebase onto a file, and fails a storybookBaseDir that's a file", async () => {
    const ui = path.join(root, 'packages', 'ui');
    mkdirSync(ui, { recursive: true });
    writeFileSync(path.join(ui, 'package.json'), '{ "name": "ui" }');
    writeFileSync(path.join(ui, '.storybook'), 'not a folder\n');
    writeFileSync(uiConfig(), '{ "storybookConfigDir": "packages/ui/.storybook" }\n');
    commit();

    const checks = await collectChecks(ui);
    const configDirectory = checks.find((c) => c.title.includes('ConfigDir'));
    expect(configDirectory?.status).toBe('fail');
    expect(configDirectory?.fix).toBeUndefined();
    // Relative to the repository root, where README.md is; packages/ui has none.
    writeFileSync(path.join(root, 'README.md'), '# app\n');
    expect(await collectChecks(ui, ['--storybook-base-dir', 'README.md'])).toContainEqual(
      expect.objectContaining({
        status: 'fail',
        title: "storybookBaseDir README.md isn't a folder",
      })
    );
  });

  it('checks a React Native Storybook in .rnstorybook', async () => {
    mkdirSync(path.join(root, '.rnstorybook'));
    writeFileSync(path.join(root, '.rnstorybook', 'main.ts'), 'export default {}\n');
    commit();
    process.chdir(root);

    await expect(main(['--skip-update-check'])).resolves.toBeUndefined();
    // Nor does a web build script whose -c folder is missing hide it.
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ scripts: { 'build-storybook': 'storybook build -c web' } })
    );
    await expect(main(['--skip-update-check'])).resolves.toBeUndefined();
    // From a folder inside it, doctor points up to it.
    mkdirSync(path.join(root, 'src'));
    await expect(main(['--project', 'src'])).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining('Storybook builds from the repository root (.rnstorybook)'),
    });
  });

  it('still checks a set-up folder without a Storybook', async () => {
    writeFileSync(path.join(root, 'chromatic.config.json'), '{}\n');
    commit();
    process.chdir(root);

    await expect(main([])).rejects.toMatchObject({ exitCode: 1, message: 'Some checks failed' });
  });
});

describe('tests that run from a folder above the project', () => {
  beforeEach(() => {
    mkdirSync(path.join(root, 'packages', 'app'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'app', 'package.json'), '{ "name": "app" }');
  });

  it('fails unless Chromatic runs there or is pointed at its archives', async () => {
    writeFileSync(path.join(root, 'vitest.config.ts'), 'export default {};\n');
    commit();
    const app = path.join(root, 'packages', 'app');
    const runsFrom = async (argv: string[]) => {
      const checks = await collectChecks(app, argv);
      return checks.find((check) => check.title.includes('runs from'))?.status;
    };

    expect(await runsFrom(['--vitest'])).toBe('fail');
    vi.stubEnv('CHROMATIC_ARCHIVE_LOCATION', '../../.vitest/chromatic');
    // Vitest names files from where it runs, so TurboSnap needs that folder too.
    expect(await runsFrom(['--vitest'])).toBe('fail');
    expect(await runsFrom(['--vitest', '--storybook-base-dir', '.'])).toBe('pass');
    vi.stubEnv('CHROMATIC_ARCHIVE_LOCATION', '../../test-results');
    expect(await runsFrom(['--vitest', '--storybook-base-dir', '.'])).toBe('fail');
  });

  it("reads the archive location from the project's .env, as a build from there does", async () => {
    writeFileSync(path.join(root, 'playwright.config.ts'), 'export default {};\n');
    const app = path.join(root, 'packages', 'app');
    writeFileSync(path.join(app, '.env'), 'CHROMATIC_ARCHIVE_LOCATION=../../test-results\n');
    commit();

    const status = async () => {
      const checks = await collectChecks(app, ['--playwright']);
      return checks.find((check) => check.title.includes('runs from'))?.status;
    };
    expect(await status()).toBe('pass');
    // A variable already set wins over .env, as it does for a build.
    vi.stubEnv('CHROMATIC_ARCHIVE_LOCATION', 'elsewhere');
    expect(await status()).toBe('fail');
    // The folder test-results links to is the same folder; another folder isn't.
    mkdirSync(path.join(root, 'real-results'));
    mkdirSync(path.join(root, 'other-results'));
    symlinkSync('real-results', path.join(root, 'test-results'));
    vi.stubEnv('CHROMATIC_ARCHIVE_LOCATION', '../../real-results');
    expect(await status()).toBe('pass');
    vi.stubEnv('CHROMATIC_ARCHIVE_LOCATION', '../../other-results');
    expect(await status()).toBe('fail');
  });

  it('fails a CHROMATIC_ARCHIVE_LOCATION that names a file, here or above', async () => {
    writeFileSync(path.join(root, 'playwright.config.ts'), 'export default {};\n');
    writeFileSync(path.join(root, 'test-results'), 'not a folder\n');
    commit();
    const failure = (location: string) =>
      expect.objectContaining({
        status: 'fail',
        title: `CHROMATIC_ARCHIVE_LOCATION ${location} isn't a folder`,
        detail: expect.stringContaining('the folder Playwright writes its test results to'),
      });

    vi.stubEnv('CHROMATIC_ARCHIVE_LOCATION', '../../test-results');
    const app = path.join(root, 'packages', 'app');
    expect(await collectChecks(app, ['--playwright'])).toContainEqual(
      failure('../../test-results')
    );
    // The config here doesn't skip it: a build from here reads the same location.
    vi.stubEnv('CHROMATIC_ARCHIVE_LOCATION', 'package.json');
    expect(await collectChecks(root, ['--playwright'])).toContainEqual(failure('package.json'));
  });

  it('keeps a root whose test config is a symlink to a folder, as findTestConfig does', async () => {
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'root', scripts: { chromatic: 'chromatic --playwright' } })
    );
    mkdirSync(path.join(root, 'config-folder'));
    writeFileSync(path.join(root, 'config-folder', '.keep'), '');
    symlinkSync('config-folder', path.join(root, 'playwright.config.ts'));
    const ui = path.join(root, 'packages', 'ui');
    mkdirSync(path.join(ui, '.storybook'), { recursive: true });
    writeFileSync(path.join(ui, '.storybook', 'main.ts'), 'export default {}\n');
    writeFileSync(path.join(ui, 'package.json'), '{ "name": "ui" }');
    writeFileSync(path.join(ui, 'chromatic.config.json'), '{}\n');
    commit();
    process.chdir(root);

    // doctor checks the root, so it doesn't add a script to packages/ui.
    await expect(main(['--skip-update-check', '--apply', 'buildScript.add'])).rejects.toMatchObject(
      { message: expect.stringContaining(". doesn't offer buildScript.add") }
    );
    expect(readFileSync(path.join(ui, 'package.json'), 'utf8')).toBe('{ "name": "ui" }');
  });

  it('points the no-project gate at that folder instead of init', async () => {
    writeFileSync(path.join(root, 'playwright.config.ts'), 'export default {};\n');
    commit();
    process.chdir(root);

    await expect(main(['--project', 'packages/app'])).rejects.toMatchObject({
      exitCode: 2,
      message:
        'No Storybook or test config found in packages/app. Playwright runs from the repository root (playwright.config.ts), so run doctor and Chromatic from the repository root.',
    });
  });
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

  it.each([
    // Yarn 1 drops the -- before the script's arguments; Yarn 4 passes it, and the CLI stops there.
    ['yarn@1.22.22', 'The "ci" script turns TurboSnap off'],
    ['yarn@4.5.0', 'TurboSnap is on by default'],
  ])('reads what %s passes to the script it runs', async (packageManager, title) => {
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'root',
        packageManager,
        // eslint-disable-next-line no-restricted-syntax -- Script text doctor reads, not a command the test spawns.
        scripts: { chromatic: 'chromatic', ci: 'yarn run chromatic -- --no-only-changed' },
      })
    );
    commit();

    expect(await turboSnapCheck()).toMatchObject({ title });
  });

  it.each<[Record<string, string>, string]>([
    // Read as a build reads the chromatic script: only it, and only a build, with its flags parsed.
    [{ chromatic: 'chromatic', check: 'chromatic doctor --only-changed' }, 'TurboSnap is off'],
    [{ chromatic: 'echo chromatic --only-changed' }, 'TurboSnap is off'],
    // The build takes false from the script's flag, so the finding names the script.
    [
      { chromatic: 'chromatic --only-changed="false"' },
      'The "chromatic" script turns TurboSnap off',
    ],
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
  ])('with "onlyChanged": false and scripts %j, says %s', async (scripts, title) => {
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root', scripts }));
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

async function findCheck(title: string) {
  const checks = await collectChecks(root);
  return checks.find((check) => check.title.includes(title));
}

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

// Runs as if in a terminal outside the test runner, where doctor could ask questions, then puts
// stdin and stdout back. afterEach unstubs NODE_ENV.
async function inTerminal<T>(run: () => Promise<T>) {
  vi.stubEnv('NODE_ENV', 'production');
  const streams = [process.stdin, process.stdout];
  const before = streams.map((stream) => stream.isTTY);
  for (const stream of streams) stream.isTTY = true;
  try {
    return await run();
  } finally {
    for (const [index, stream] of streams.entries()) stream.isTTY = before[index];
  }
}

describe('doctor at a monorepo root', () => {
  it.each([[['--ci']], [['--yes']], [['--fix', '--yes']]])(
    'requires --project with %j, even in a terminal',
    async (flags) => {
      writePackage('ui', true);
      writePackage('web', true);
      commit();
      process.chdir(root);
      vi.stubEnv('CI', '');

      await expect(inTerminal(() => main(flags))).rejects.toMatchObject({
        exitCode: 2,
        message: 'Found 2 projects with Chromatic set up. Pass --project <directory> to check one.',
      });
    }
  );

  it('asks no question with --debug, even in a terminal where it would offer to build Storybook', async () => {
    writePackage('ui', false);
    const ui = path.join(root, 'packages', 'ui');
    writeFileSync(path.join(ui, 'chromatic.config.json'), '{"onlyChanged":true}\n');
    // A Storybook doctor could build, so only --debug stops the question.
    const storybook = path.join(ui, 'node_modules', 'storybook');
    mkdirSync(storybook, { recursive: true });
    writeFileSync(
      path.join(storybook, 'package.json'),
      JSON.stringify({ name: 'storybook', version: '9.1.0', bin: { storybook: './index.cjs' } })
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CI', '');
    vi.mocked(clack.confirm).mockClear();

    await inTerminal(() => main(['--project', 'packages/ui', '--debug', '--skip-update-check']));
    expect(clack.confirm).not.toHaveBeenCalled();
  });

  // --apply previews the fix it names on its own path, so it needs the same check. --yes asks no
  // question, but someone is still at the terminal, so the diff shows.
  it.each([
    [['--ci', '--fix', '--yes'], false],
    [['--ci', '--apply', 'onlyChanged.setBoolean'], false],
    [['--fix', '--yes'], true],
  ])(
    'shows fixes as a diff in a terminal with %j: %s, and by file name only with --ci',
    async (flags, diff) => {
      writePackage('ui', false);
      const ui = path.join(root, 'packages', 'ui');
      writeFileSync(
        path.join(ui, 'package.json'),
        JSON.stringify({
          name: 'ui',
          scripts: { 'build-storybook': 'storybook build' },
          devDependencies: { chromatic: '^18.0.0' },
        })
      );
      // One line, so a diff would show the neighbouring value with the line it changes.
      writeFileSync(
        path.join(ui, 'chromatic.config.json'),
        '{"onlyChanged":"true,","storybookLogFile":"neighbour1234.log"}'
      );
      commit();
      process.chdir(root);
      vi.stubEnv('CI', '');
      const written: string[] = [];
      const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });

      try {
        await inTerminal(() => main(['--project', 'packages/ui', ...flags]));
      } finally {
        write.mockRestore();
      }
      const output = written.join('');
      expect(output).toContain('Applied: ');
      // The preview box names the file on a line of its own, with the diff below it or nothing.
      expect(stripVTControlCharacters(output)).toMatch(/^\S {2}chromatic\.config\.json +\S$/m);
      expect(output.includes('neighbour1234')).toBe(diff);
    }
  );

  it("hides the token in the checked project's .env wherever a fix's diff shows it", async () => {
    writePackage('ui', false);
    const ui = path.join(root, 'packages', 'ui');
    writeFileSync(
      path.join(ui, 'package.json'),
      JSON.stringify({
        name: 'ui',
        scripts: { 'build-storybook': 'storybook build' },
        devDependencies: { chromatic: '^18.0.0' },
      })
    );
    // Not chpt_ and not after a token flag, so only the token's own value can hide it.
    writeFileSync(path.join(ui, '.env'), 'CHROMATIC_PROJECT_TOKEN=legacytoken5678\n');
    writeFileSync(
      path.join(ui, 'chromatic.config.json'),
      '{"onlyChanged":"true,","storybookLogFile":"legacytoken5678.log"}'
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CI', '');
    // A token in the shell wins over .env.
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);
    const written: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });

    try {
      await inTerminal(() => main(['--project', 'packages/ui', '--fix', '--yes']));
    } finally {
      write.mockRestore();
    }
    const output = written.join('');
    expect(output).toContain('Applied: ');
    expect(output).toContain('…5678.log');
    expect(output).not.toContain('legacytoken5678');
  });

  it('checks a set-up package even when no package has a Storybook or test config', async () => {
    mkdirSync(path.join(root, 'packages', 'lib'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'lib', 'package.json'), '{ "name": "lib" }');
    writeFileSync(path.join(root, 'packages', 'lib', 'chromatic.config.json'), '{}\n');
    commit();
    process.chdir(root);

    await expect(main([])).rejects.toMatchObject({ message: 'Some checks failed' });
  });
});

// Sets the root build-storybook script.
function script(build: string) {
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'root',
      scripts: { 'build-storybook': build },
      devDependencies: { chromatic: '^18.0.0' },
    })
  );
}

// Writes a Storybook main config into a folder under the root.
function mainConfig(...folder: string[]) {
  mkdirSync(path.join(root, ...folder), { recursive: true });
  writeFileSync(path.join(root, ...folder, 'main.ts'), 'export default {}\n');
}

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

describe('doctor --apply', () => {
  it('applies a fix that asks a question, without a terminal', async () => {
    writePackage('ui', true);
    writeFileSync(uiConfig(), '{ "storybookConfigDir": "packages/ui/.storybook" }\n');
    commit();
    process.chdir(root);

    const again = ['--project', 'packages/ui', '--apply', 'storybookConfigDir.rebase'];
    await main([...again, '--skip-update-check']);

    expect(JSON.parse(readFileSync(uiConfig(), 'utf8'))).toEqual({
      storybookConfigDir: '.storybook',
    });
    // Only the named fix: chromatic.addDependency is offered too, but needs --yes.
    expect(readFileSync(path.join(root, 'packages', 'ui', 'package.json'), 'utf8')).not.toContain(
      'devDependencies'
    );

    // Naming it again, once it's in place, applies nothing and doesn't fail.
    const info = vi.spyOn(clack.log, 'info');
    const step = vi.spyOn(clack.log, 'step').mockClear();
    const config = readFileSync(uiConfig(), 'utf8');
    await expect(main([...again, '--skip-update-check'])).resolves.toBeUndefined();
    expect(readFileSync(uiConfig(), 'utf8')).toBe(config);
    expect(info.mock.calls.map(([message]) => String(message))).toContainEqual(
      "Already in place, so there's nothing to apply: storybookConfigDir.rebase"
    );
    // With nothing left to apply, there's no Fixes section.
    expect(step.mock.calls.map(([message]) => String(message)).join('\n')).not.toContain('Fixes');
  });

  it('names the fixes the applied ones made available, with their commands', async () => {
    writePackage('ui', true);
    const uiPackage = path.join(root, 'packages', 'ui', 'package.json');
    writeFileSync(uiPackage, JSON.stringify({ name: 'ui' }));
    writeFileSync(uiConfig(), '{ "storybookConfigDir": "packages/ui/.storybook" }\n');
    commit();
    process.chdir(root);
    const info = vi.spyOn(clack.log, 'info');
    const again = ['--project', 'packages/ui', '--skip-update-check'];

    // The build script is offered only once doctor finds the Storybook, so this run can't add it.
    await expect(main([...again, '--apply', 'storybookConfigDir.rebase'])).rejects.toMatchObject({
      message: 'Some checks failed',
    });
    expect(readFileSync(uiPackage, 'utf8')).not.toContain('build-storybook');
    const printed = info.mock.calls.map(([message]) => stripVTControlCharacters(String(message)));
    expect(printed).toContainEqual(
      expect.stringContaining(
        'npx chromatic doctor --skip-update-check --project packages/ui --apply buildScript.add'
      )
    );
    expect(printed.join('\n')).not.toContain('--apply chromatic.addDependency');

    // The printed command still names the rebase, now in place, with the fix it made available.
    await main([...again, '--apply', 'storybookConfigDir.rebase', '--apply', 'buildScript.add']);
    expect(JSON.parse(readFileSync(uiPackage, 'utf8')).scripts).toEqual({
      'build-storybook': 'storybook build',
    });
    // A fix in place doesn't hide an ID the project doesn't know.
    await expect(
      main([...again, '--apply', 'storybookConfigDir.rebase', '--apply', 'nope.fix'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining("doesn't offer nope.fix"),
    });
  });

  it('treats a retarget as in place once every glob of its kind matches', async () => {
    writePackage('ui', true);
    const ui = path.join(root, 'packages', 'ui');
    for (const file of ['src/a.css', 'lib/b.css']) {
      mkdirSync(path.dirname(path.join(ui, file)), { recursive: true });
      writeFileSync(path.join(ui, file), '');
    }
    // Globs match from the repository root, so these match nothing until they name packages/ui.
    // They need TurboSnap on.
    const config = (json: object) => writeFileSync(uiConfig(), JSON.stringify(json));
    config({ onlyChanged: true, untraced: ['src/*.css'], externals: ['./lib/*.css'] });
    commit();
    process.chdir(root);
    vi.mocked(clack.note).mockClear();

    await applyToUi('untraced.retarget:src/*.css', 'externals.retarget:./lib/*.css');
    // Quoted, so a copied ID reaches doctor as it is instead of a shell expanding its glob.
    const report = vi
      .mocked(clack.note)
      .mock.calls.map(([text]) => stripVTControlCharacters(String(text)).replaceAll('\u00A0', ' '))
      .join('\n');
    expect(report).toContain("(fixable: 'untraced.retarget:src/*.css')");
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8'))).toEqual({
      onlyChanged: true,
      untraced: ['packages/ui/src/*.css'],
      externals: ['packages/ui/lib/*.css'],
    });
    await expect(
      applyToUi('untraced.retarget:src/*.css', 'externals.retarget:./lib/*.css')
    ).resolves.toBeUndefined();

    // *.css is a shorter path of packages/ui/src/*.css, but doctor would have suggested **/*.css,
    // which matches in two folders, so that retarget isn't in place and nothing else applies.
    config({ onlyChanged: 'true,', untraced: ['packages/ui/src/*.css'] });
    commit();
    await expect(
      applyToUi('onlyChanged.setBoolean', 'untraced.retarget:*.css')
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining("doesn't offer untraced.retarget:*.css"),
    });
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8')).onlyChanged).toBe('true,');

    // Once src/*.css matches files of its own, doctor wouldn't have retargeted it, so it isn't in
    // place either.
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'src', 'b.css'), '');
    commit();
    await expect(
      applyToUi('onlyChanged.setBoolean', 'untraced.retarget:src/*.css')
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8')).onlyChanged).toBe('true,');
    rmSync(path.join(root, 'src'), { recursive: true });

    // Another untraced glob that matches nothing makes the old one unknown again.
    config({ onlyChanged: true, untraced: ['packages/ui/src/*.css', 'lib/*.css'] });
    commit();
    await expect(applyToUi('untraced.retarget:src/*.css')).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringMatching(
        /doesn't offer untraced\.retarget:src\/\*\.css\. It offers .*'untraced\.retarget:lib\/\*\.css'/
      ),
    });
  });

  it("exits 2 and applies nothing when a named fix isn't offered", async () => {
    writePackage('ui', true);
    writeFileSync(
      path.join(root, 'packages', 'ui', 'package.json'),
      JSON.stringify({ name: 'ui' })
    );
    writeFileSync(uiConfig(), '{ "storybookConfigDir": "packages/ui/.storybook" }\n');
    commit();
    process.chdir(root);
    const config = readFileSync(uiConfig(), 'utf8');

    await expect(
      main([
        '--project',
        'packages/ui',
        '--apply',
        'storybookConfigDir.rebase',
        '--apply',
        'buildScript.add',
        '--skip-update-check',
      ])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining(
        "doesn't offer buildScript.add yet. It offers chromatic.addDependency, storybookConfigDir.rebase. Some fixes appear only after another is applied. Apply storybookConfigDir.rebase first with npx chromatic doctor --skip-update-check --project packages/ui --apply storybookConfigDir.rebase, then run doctor again"
      ),
    });
    expect(readFileSync(uiConfig(), 'utf8')).toBe(config);
  });

  it('exits 2 and applies nothing when it names two choices of one fix', async () => {
    const packageJson = JSON.stringify({
      scripts: { 'build-storybook': 'storybook build' },
      devDependencies: { chromatic: '16.9.9' },
    });
    writeFileSync(path.join(root, 'package.json'), packageJson);
    mkdirSync(path.join(root, 'node_modules', 'chromatic'), { recursive: true });
    writeFileSync(
      path.join(root, 'node_modules', 'chromatic', 'package.json'),
      JSON.stringify({ name: 'chromatic', version: '16.9.9' })
    );
    mkdirSync(path.join(root, '.storybook'));
    writeFileSync(path.join(root, '.storybook', 'main.ts'), 'export default {}\n');
    writeFileSync(path.join(root, 'chromatic.config.json'), '{}\n');
    commit();
    process.chdir(root);

    await expect(
      main(['--apply', 'chromatic.update:minor', '--apply', 'chromatic.update:major'])
    ).rejects.toMatchObject({
      exitCode: 2,
      message:
        "Didn't apply any fixes: chromatic.update:minor and chromatic.update:major are different choices of one fix. Name only the one you want.",
    });
    expect(readFileSync(path.join(root, 'package.json'), 'utf8')).toBe(packageJson);
    expect(readFileSync(path.join(root, 'chromatic.config.json'), 'utf8')).toBe('{}\n');
  });

  it('exits 2 and applies nothing when an --apply names no fix', async () => {
    writePackage('ui', true);
    commit();
    process.chdir(root);

    for (const apply of [['--apply='], ['--apply', ''], ['--apply', ' '], ['--no-apply']]) {
      await expect(main(['--project', 'packages/ui', ...apply])).rejects.toMatchObject({
        exitCode: 2,
        message: expect.stringContaining('--apply needs the ID of a fix'),
      });
    }
    // A bare --apply at the end is missing its value, so doctor doesn't start.
    for (const apply of [['--apply'], ['--apply', 'chromatic.addDependency', '--apply']]) {
      await expect(main(['--project', 'packages/ui', ...apply])).rejects.toMatchObject({
        exitCode: 254,
        message: "option '--apply <id>' argument missing",
      });
    }
    expect(readFileSync(uiConfig(), 'utf8')).toBe('{}\n');
    // After --, it's an argument, not the flag.
    await expect(
      main(['--project', 'packages/ui', '--skip-update-check', '--', '--apply'])
    ).resolves.toBeUndefined();
  });
});

describe('projectId', () => {
  const id = '6af754c5146235893e94bea3';
  const other = '0123456789abcdef01234567';

  // Each test names its own token: doctor looks each one up once per run.
  async function projectIdCheck(
    config: object,
    token: string,
    project: { readsId?: boolean } = {}
  ) {
    writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config));
    commit();
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', token);
    const index = await startFakeIndex({ [token]: id }, project);
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
    try {
      const checks = await collectChecks(root, ['--skip-update-check']);
      return checks.find((check) => check.title.includes('projectId'));
    } finally {
      await index.close();
    }
  }

  it.each(['chpt_0123456789ab', 'Project:chpt_0123456789ab', ' project:chpt_0123456789ab'])(
    'catches a project token pasted in as %j, and masks it in the fix',
    async (projectId) => {
      const check = await projectIdCheck({ projectId }, `chpt_pasted${projectId.length}`);

      expect(check).toMatchObject({
        status: 'warn',
        title: 'projectId is a project token, not a project ID',
        fix: { id: 'projectId.set', secrets: expect.arrayContaining([projectId]) },
      });
      expect(check?.title + (check?.detail ?? '')).not.toContain('0123456789ab');
    }
  );

  it.each([
    id,
    `project:${id}`,
    `Project:${id.slice(1)}`,
    `Project:${id}0`,
    `App:${id}`,
    ` Project:${id}`,
  ])(
    "warns that %j isn't Project: and 24 hex characters, without showing it",
    async (projectId) => {
      const check = await projectIdCheck({ projectId }, '');

      expect(check).toMatchObject({
        status: 'warn',
        title: "projectId isn't Project: followed by 24 hex characters",
      });
    }
  );

  it('reports a missing projectId without a fix when there is no token to look it up', async () => {
    const check = await projectIdCheck({}, '');

    expect(check).toMatchObject({ status: 'info', title: 'No projectId in the config file' });
    expect(check?.fix).toBeUndefined();
  });

  it("passes a projectId that's the token's project, in either case", async () => {
    expect(await projectIdCheck({ projectId: `Project:${id}` }, 'chpt_same1')).toMatchObject({
      status: 'pass',
      title: `projectId Project:${id} is the project token's project`,
    });
    expect(
      await projectIdCheck({ projectId: `Project:${id.toUpperCase()}` }, 'chpt_same2')
    ).toMatchObject({ status: 'pass' });
  });

  it("warns about another project's ID and offers the token's, asking first", async () => {
    const check = await projectIdCheck({ projectId: `Project:${other}` }, 'chpt_other');

    expect(check).toMatchObject({
      status: 'warn',
      title: `projectId Project:${other} is another project's`,
    });
    expect(check?.fix?.question).toBeDefined();
    expect(JSON.parse(check?.fix?.edits[0].content ?? '{}')).toEqual({
      projectId: `Project:${id}`,
    });
  });

  it.each([
    ['another project', other, true],
    ['the same project', id, false],
  ])("asks before replacing a malformed ID that names %s, so --yes can't", async (_, hex, asks) => {
    for (const projectId of [hex, `project:${hex}`]) {
      const check = await projectIdCheck({ projectId }, `chpt_malformed${projectId.length}${asks}`);

      expect(check?.fix?.id).toBe('projectId.set');
      expect(check?.fix?.question !== undefined).toBe(asks);
    }
  });

  it("offers to add the token's project ID when the config has none", async () => {
    const check = await projectIdCheck({}, 'chpt_missing');

    expect(check).toMatchObject({ status: 'warn', fix: { id: 'projectId.add' } });
    expect(check?.fix?.question).toBeUndefined();
    expect(JSON.parse(check?.fix?.edits[0].content ?? '{}')).toEqual({
      projectId: `Project:${id}`,
    });
  });

  it("doesn't judge a projectId it can't compare with the token's project", async () => {
    const check = await projectIdCheck({ projectId: `Project:${other}` }, 'chpt_refused', {
      readsId: false,
    });

    expect(check).toMatchObject({
      status: 'info',
      title: `projectId is Project:${other}; doctor couldn't check it against the project token`,
    });
    expect(check?.fix).toBeUndefined();
  });

  it.each([
    ['--apply projectId.add', ['--apply', 'projectId.add']],
    ['--fix --yes', ['--fix', '--yes']],
  ])('adds the ID with %s, and a rerun changes nothing', async (_, flags) => {
    writePackage('ui', true);
    // chromatic is already a dependency, so --yes installs nothing.
    writeFileSync(
      path.join(root, 'packages', 'ui', 'package.json'),
      JSON.stringify({
        name: 'ui',
        scripts: { 'build-storybook': 'storybook build' },
        devDependencies: { chromatic: '^18.0.0' },
      })
    );
    commit();
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', `chpt_add${flags.length}${flags[1].length}`);
    const index = await startFakeIndex({ [`chpt_add${flags.length}${flags[1].length}`]: id });
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
    process.chdir(root);
    const run = () => main(['--project', 'packages/ui', '--skip-update-check', ...flags]);
    try {
      await run();
      const written = readFileSync(uiConfig(), 'utf8');
      expect(JSON.parse(written)).toMatchObject({ projectId: `Project:${id}` });

      await run();
      expect(readFileSync(uiConfig(), 'utf8')).toBe(written);
    } finally {
      await index.close();
    }
  });
});

describe('doctor and a git that never answers', () => {
  it('stops each git command after the gitTimeout in the config file', async () => {
    writePackage('ui', true);
    const ui = path.join(root, 'packages', 'ui');
    writeFileSync(path.join(ui, 'chromatic.config.json'), '{ "gitTimeout": 1 }\n');
    writeFileSync(
      path.join(ui, 'package.json'),
      JSON.stringify({ name: 'ui', devDependencies: { chromatic: '^18.0.0' } })
    );
    commit();
    const bin = mkdtempSync(path.join(tmpdir(), 'doctor-git-'));
    writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec sleep 60\n', { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);

    process.chdir(ui);

    const started = Date.now();
    try {
      await expect(main(['--skip-update-check'])).rejects.toThrow(
        'Git command timed out after 1000ms: git rev-parse --show-toplevel'
      );
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
    // A second to find the root while picking the project; the default is 20 seconds.
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 30_000);
});
