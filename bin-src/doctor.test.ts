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

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { commit, root, uiConfig, writePackage } from './__fixtures__/doctorRepository';
import { collectChecks, main } from './doctor';
import { inputFor } from './setup/__fixtures__/doctorInput';
import { testConfigChecks } from './setup/testConfigChecks';

// The registry, as doctor's update check reads it: releases a year old, past any release-age gate.
vi.mock('../node-src/lib/checkForUpdates', async (importOriginal) => {
  const original = await importOriginal<typeof import('../node-src/lib/checkForUpdates')>();
  const old = '2025-01-01T00:00:00.000Z';
  const published = { '16.9.9': old, '16.9.12': old, '16.14.0': old, '18.0.1': old };
  return { ...original, fetchReleases: async () => ({ latest: '18.0.1', published }) };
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

  it.each([
    [undefined, undefined, 'fail'],
    // Vitest names files from where it runs, so TurboSnap needs that folder too.
    ['../../.vitest/chromatic', undefined, 'fail'],
    ['../../.vitest/chromatic', '.', 'pass'],
    ['../../test-results', '.', 'fail'],
  ])(
    'with CHROMATIC_ARCHIVE_LOCATION %s and storybookBaseDir %s, Vitest from the root reports %s',
    (location, baseDirectory, status) => {
      writeFileSync(path.join(root, 'vitest.config.ts'), 'export default {};\n');
      const checks = testConfigChecks({
        ...inputFor(path.join(root, 'packages', 'app')),
        gitRoot: root,
        options: { vitest: true, storybookBaseDir: baseDirectory },
        environment: { CHROMATIC_ARCHIVE_LOCATION: location },
      });
      expect(checks).toEqual([
        expect.objectContaining({ status, title: expect.stringContaining('runs from') }),
      ]);
    }
  );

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
