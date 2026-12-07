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
  return { ...original, note: vi.fn(original.note) };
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
const uiProjectId = () => JSON.parse(readFileSync(uiConfig(), 'utf8')).projectId;
const addId = () => applyToUi('projectId.add');
const checkUi = () => collectChecks(path.join(root, 'packages', 'ui'), ['--skip-update-check']);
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
  it('turns TurboSnap on only when chromaticPlugin writes what it reads', async () => {
    const config = (plugin: string) =>
      writeFileSync(
        path.join(root, 'vitest.config.ts'),
        `export default { plugins: [${plugin}] };\n`
      );
    writeFileSync(path.join(root, 'chromatic.config.json'), '{ "vitest": true }\n');
    config('chromaticPlugin({ turboSnap: true })');
    commit();

    const readable = await turboSnapCheck();
    expect(readable?.fix?.summary).toContain('onlyChanged');
    expect(readable?.fix?.question).toBeUndefined();

    config('chromaticPlugin()');
    const missing = await turboSnapCheck();
    expect(missing?.fix).toBeUndefined();
    const on = await turboSnapCheck(['--only-changed']);
    expect(on?.status).toBe('fail');

    config('chromaticPlugin(options)');
    const unreadable = await turboSnapCheck();
    expect(unreadable?.fix?.question).toContain('turboSnap: true');
  });

  it.each([
    '{ turboSnap: isCI }',
    '{ turboSnap }',
    '{ turboSnap: false || isCI }',
    '{ ...options }',
    '{ turboSnap: true, ...options }',
    '{\n    // turboSnap: true\n  }',
  ])(
    "asks when chromaticPlugin(%s) leaves turboSnap to CI, and doesn't fail TurboSnap",
    async (options) => {
      writeFileSync(
        path.join(root, 'vitest.config.ts'),
        `export default { plugins: [chromaticPlugin(${options})] };\n`
      );
      writeFileSync(path.join(root, 'chromatic.config.json'), '{ "vitest": true }\n');
      commit();

      const off = await turboSnapCheck();
      expect(off?.fix?.question).toContain('turboSnap: true');
      const on = await turboSnapCheck(['--only-changed']);
      expect(on?.status).toBe('pass');
    }
  );
});

describe('TurboSnap without a project', () => {
  it("isn't offered where doctor found no Storybook or Vitest config", async () => {
    commit();

    for (const argv of [[], ['--vitest']]) {
      const check = await turboSnapCheck(argv);
      expect(check?.title).toBe("TurboSnap isn't on here");
      expect(check?.fix).toBeUndefined();
    }
  });
});

async function findCheck(title: string) {
  const checks = await collectChecks(root);
  return checks.find((check) => check.title.includes(title));
}

describe('fixes doctor holds back', () => {
  it("doesn't turn onlyChanged off while options that need it are set", async () => {
    writeFileSync(path.join(root, 'chromatic.config.json'), '{ "onlyChanged": "false" }\n');
    commit();
    const plain = await findCheck('onlyChanged is the text');
    expect(plain?.fix).toBeDefined();

    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      '{ "onlyChanged": "false", "externals": ["assets/**"] }\n'
    );
    const withExternals = await findCheck('onlyChanged is the text');
    expect(withExternals?.fix).toBeUndefined();

    // A build rejects an empty list without onlyChanged too.
    writeFileSync(
      path.join(root, 'chromatic.config.json'),
      '{ "onlyChanged": "false", "untraced": [] }\n'
    );
    const withEmpty = await findCheck('onlyChanged is the text');
    expect(withEmpty?.fix).toBeUndefined();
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

describe('doctor at a monorepo root', () => {
  it('asks no question with --ci, even in a terminal', async () => {
    writePackage('ui', true);
    writePackage('web', true);
    commit();
    process.chdir(root);
    vi.stubEnv('CI', '');
    const tty = [process.stdin, process.stdout].map((stream) => {
      const before = stream.isTTY;
      stream.isTTY = true;
      return () => (stream.isTTY = before);
    });

    try {
      await expect(main(['--ci'])).rejects.toMatchObject({ exitCode: 2 });
    } finally {
      for (const restore of tty) restore();
    }
  });

  it('shows fixes by file name only with --ci, even in a terminal', async () => {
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
      '{"onlyChanged":"true","storybookLogFile":"neighbour1234.log"}'
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CI', '');
    const written: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    const tty = [process.stdin, process.stdout].map((stream) => {
      const before = stream.isTTY;
      stream.isTTY = true;
      return () => (stream.isTTY = before);
    });

    try {
      await main(['--project', 'packages/ui', '--ci', '--fix', '--yes']);
    } finally {
      for (const restore of tty) restore();
      write.mockRestore();
    }
    const output = written.join('');
    expect(output).toContain('Applied: ');
    expect(output).not.toContain('neighbour1234');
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
    config({ projectToken: 'chpt_x', onlyChanged: 'true' });
    const left = await inPlace();
    expect(left).not.toContain('projectToken.moveToEnv');
    expect(left).not.toContain('onlyChanged.setBoolean');
  });
});

describe('doctor --apply', () => {
  it('applies a fix that asks a question, without a terminal', async () => {
    writePackage('ui', true);
    commit();
    process.chdir(root);

    await main([
      '--project',
      'packages/ui',
      '--apply',
      'onlyChanged.enable',
      '--skip-update-check',
    ]);

    expect(JSON.parse(readFileSync(uiConfig(), 'utf8'))).toMatchObject({ onlyChanged: true });
    // Only the named fix: chromatic.addDependency is offered too, but needs --yes.
    expect(readFileSync(path.join(root, 'packages', 'ui', 'package.json'), 'utf8')).not.toContain(
      'devDependencies'
    );

    // Naming it again, once TurboSnap is on, applies nothing and doesn't fail.
    const info = vi.spyOn(clack.log, 'info');
    const step = vi.spyOn(clack.log, 'step').mockClear();
    const config = readFileSync(uiConfig(), 'utf8');
    await expect(
      main(['--project', 'packages/ui', '--apply', 'onlyChanged.enable', '--skip-update-check'])
    ).resolves.toBeUndefined();
    expect(readFileSync(uiConfig(), 'utf8')).toBe(config);
    expect(info.mock.calls.map(([message]) => String(message))).toContainEqual(
      "Already in place, so there's nothing to apply: onlyChanged.enable"
    );
    // With nothing left to apply, there's no Fixes section.
    expect(step.mock.calls.map(([message]) => String(message)).join('\n')).not.toContain('Fixes');
  });

  it('names the fixes the applied ones made available, with their commands', async () => {
    writePackage('ui', true);
    writeFileSync(uiConfig(), '{ "storybookConfigDir": "packages/ui/.storybook" }\n');
    commit();
    process.chdir(root);
    const info = vi.spyOn(clack.log, 'info');

    await main([
      '--project',
      'packages/ui',
      '--apply',
      'storybookConfigDir.rebase',
      '--skip-update-check',
    ]);

    // TurboSnap is offered only once doctor finds the Storybook, so this run can't apply it.
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8'))).toEqual({
      storybookConfigDir: '.storybook',
    });
    const printed = info.mock.calls.map(([message]) => stripVTControlCharacters(String(message)));
    expect(printed).toContainEqual(
      expect.stringContaining(
        'npx chromatic doctor --skip-update-check --project packages/ui --apply onlyChanged.enable'
      )
    );
    expect(printed.join('\n')).not.toContain('--apply chromatic.addDependency');

    // The printed command still names the rebase, now in place, with the fix it made available.
    const again = ['--project', 'packages/ui', '--skip-update-check'];
    await main([...again, '--apply', 'storybookConfigDir.rebase', '--apply', 'onlyChanged.enable']);
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8'))).toEqual({
      storybookConfigDir: '.storybook',
      onlyChanged: true,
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
    config({ onlyChanged: 'true', untraced: ['packages/ui/src/*.css'] });
    commit();
    await expect(
      applyToUi('onlyChanged.setBoolean', 'untraced.retarget:*.css')
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining("doesn't offer untraced.retarget:*.css"),
    });
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8')).onlyChanged).toBe('true');

    // Once src/*.css matches files of its own, doctor wouldn't have retargeted it, so it isn't in
    // place either.
    mkdirSync(path.join(root, 'src'));
    writeFileSync(path.join(root, 'src', 'b.css'), '');
    commit();
    await expect(
      applyToUi('onlyChanged.setBoolean', 'untraced.retarget:src/*.css')
    ).rejects.toMatchObject({ exitCode: 2 });
    expect(JSON.parse(readFileSync(uiConfig(), 'utf8')).onlyChanged).toBe('true');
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
    commit();
    process.chdir(root);

    await expect(
      main([
        '--project',
        'packages/ui',
        '--apply',
        'onlyChanged.enable',
        '--apply',
        'storybookConfigDir.rebase',
        '--skip-update-check',
      ])
    ).rejects.toMatchObject({
      exitCode: 2,
      message: expect.stringContaining(
        "doesn't offer storybookConfigDir.rebase yet. It offers chromatic.addDependency, onlyChanged.enable. Some fixes appear only after another is applied. Apply onlyChanged.enable first with npx chromatic doctor --skip-update-check --project packages/ui --apply onlyChanged.enable, then run doctor again"
      ),
    });
    expect(readFileSync(uiConfig(), 'utf8')).toBe('{}\n');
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

    // onlyChanged.enable is offered too, and isn't applied either.
    await expect(
      main([
        '--apply',
        'chromatic.update:minor',
        '--apply',
        'chromatic.update:major',
        '--apply',
        'onlyChanged.enable',
      ])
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

    for (const apply of [
      ['--apply'],
      ['--apply='],
      ['--apply', ''],
      ['--apply', ' '],
      ['--no-apply'],
      ['--apply', 'onlyChanged.enable', '--apply'],
    ]) {
      await expect(main(['--project', 'packages/ui', ...apply])).rejects.toMatchObject({
        exitCode: 2,
        message: expect.stringContaining('--apply needs the ID of a fix'),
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
      const checks = await collectChecks(root, ['--skip-update-check'], true);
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
        fix: { id: 'projectId.set', secrets: [projectId] },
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

  // The CLI's dotenv/config loads the .env where it starts, here the root, but a build of
  // packages/ui runs there and loads its .env instead.
  describe('reads the token a build of the checked package sees', () => {
    const shellId = 'abcdefabcdefabcdefabcdef';
    const tokens = { chpt_root: other, chpt_ui: id, chpt_shell: shellId };

    // Runs doctor on packages/ui from the root, where loaded is what the CLI has in the environment.
    async function fromRoot<T>(
      files: { dotEnvironmentName?: string; rootEnv?: string; uiEnv?: string; uiConfig?: object },
      loaded: string,
      run: () => Promise<T>
    ) {
      writePackage('ui', true);
      const dotEnvironmentName = files.dotEnvironmentName ?? '.env';
      if (files.rootEnv) writeFileSync(path.join(root, dotEnvironmentName), files.rootEnv);
      if (files.uiEnv)
        writeFileSync(path.join(root, 'packages', 'ui', dotEnvironmentName), files.uiEnv);
      if (files.uiConfig) writeFileSync(uiConfig(), JSON.stringify(files.uiConfig));
      commit();
      vi.stubEnv('CHROMATIC_PROJECT_TOKEN', loaded);
      const index = await startFakeIndex(tokens);
      vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
      process.chdir(root);
      try {
        return await run();
      } finally {
        await index.close();
      }
    }

    it("uses the package's .env, not the root's", async () => {
      await fromRoot(
        {
          rootEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_root\n',
          uiEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_ui\n',
        },
        'chpt_root',
        addId
      );
      expect(uiProjectId()).toBe(`Project:${id}`);
    });

    it("uses a token from the shell over the package's .env, as dotenv does", async () => {
      await fromRoot({ uiEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_ui\n' }, 'chpt_shell', addId);
      expect(uiProjectId()).toBe(`Project:${shellId}`);
    });

    it('uses the root .env when DOTENV_CONFIG_PATH names it, as every build then loads it', async () => {
      vi.stubEnv('DOTENV_CONFIG_PATH', path.join(root, '.env'));
      await fromRoot(
        {
          rootEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_root\n',
          uiEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_ui\n',
        },
        'chpt_root',
        addId
      );
      expect(uiProjectId()).toBe(`Project:${other}`);
    });

    it('reads a relative DOTENV_CONFIG_PATH from the package, as a build there does', async () => {
      vi.stubEnv('DOTENV_CONFIG_PATH', '.env.ci');
      await fromRoot(
        {
          dotEnvironmentName: '.env.ci',
          rootEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_root\n',
          uiEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_ui\n',
        },
        'chpt_root',
        addId
      );
      expect(uiProjectId()).toBe(`Project:${id}`);
    });

    it("uses the shell's token when the root .env can't be read", async () => {
      mkdirSync(path.join(root, '.env'));
      await fromRoot({}, 'chpt_shell', addId);
      expect(uiProjectId()).toBe(`Project:${shellId}`);
    });

    it("says there's no token when only the root's .env has one", async () => {
      const checks = await fromRoot(
        { rootEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_root\n' },
        'chpt_root',
        checkUi
      );
      const titles = checks.map((check) => check.title);
      expect(titles).toContain('No project token in this environment');
      expect(titles).not.toContain('Project token is set');
    });

    // A shell token equal to the root .env's would still win over the package's .env.
    it("doesn't move the package's token to .env when the root's .env has another", async () => {
      const checks = await fromRoot(
        { rootEnv: 'CHROMATIC_PROJECT_TOKEN=chpt_root\n', uiConfig: { projectToken: 'chpt_ui' } },
        'chpt_root',
        checkUi
      );
      const fixes = checks.map((check) => check.fix?.id);
      expect(fixes).not.toContain('projectToken.moveToEnv');
    });
  });
});
