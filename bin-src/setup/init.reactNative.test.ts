import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startFakeIndex } from './chromaticIndex.fake';
import { findProjects } from './detect';
import { main } from './init';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return {
    ...original,
    confirm: vi.fn(),
    log: { ...original.log, error: vi.fn(), info: vi.fn(), success: vi.fn(), warn: vi.fn() },
  };
});

let root: string;
let written: string[];
const previous = process.cwd();

function write(file: string, content: string) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
  written.push(file);
}

// What init finds in the package at relative, from the files written so far.
const projectAt = (relative: string) =>
  findProjects(root, written).find((project) => project.relative === relative);

function commit() {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'init-rn-test-'));
  written = [];
  vi.stubEnv('CI', '1');
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_test');
});

afterEach(() => {
  process.chdir(previous);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('init finds a React Native Storybook', () => {
  it.each([
    ['in .rnstorybook', '.rnstorybook', 'export default {}\n'],
    // React Native Storybook before 9 used .storybook.
    [
      'in .storybook, by its main config',
      '.storybook',
      "import type { StorybookConfig } from '@storybook/react-native';\nexport default {} satisfies StorybookConfig;\n",
    ],
    [
      'in .storybook, by an on-device addon',
      '.storybook',
      "module.exports = { addons: ['@storybook/addon-ondevice-controls'] };\n",
    ],
    ['in .storybook, by its framework', '.storybook', "{ framework: '@storybook/react-native' }"],
    // A key that only ends in framework isn't the framework.
    [
      'in .storybook, by an on-device addon next to another framework-like key',
      '.storybook',
      "module.exports = { docsframework: '@storybook/react-vite', addons: ['@storybook/addon-ondevice-controls'] };\n",
    ],
    [
      'in .storybook, by requiring it',
      '.storybook',
      "const { start } = require('@storybook/react-native');\nmodule.exports = {};\n",
    ],
    // What looks like a comment inside a string isn't one.
    [
      'in .storybook, by an on-device addon after a URL',
      '.storybook',
      "module.exports = { docs: 'https://storybook.js.org', addons: ['@storybook/addon-ondevice-controls'] };\n",
    ],
    [
      'in .storybook, by an on-device addon between globs',
      '.storybook',
      "module.exports = { stories: ['../src/*.stories.js'], addons: ['@storybook/addon-ondevice-controls'], staticDirs: ['../public/*/'] };\n",
    ],
  ])('%s', async (_name, folder, mainConfig) => {
    write(`packages/app/${folder}/main.ts`, mainConfig);
    write(
      'packages/app/package.json',
      JSON.stringify({
        name: 'app',
        devDependencies: { storybook: '^9.1.0', '@storybook/react-native': '^9.1.0' },
      })
    );
    write('packages/web/.storybook/main.ts', 'export default {}\n');
    write('packages/web/package.json', JSON.stringify({ name: 'web' }));

    expect(projectAt('packages/app')).toMatchObject({ reactNative: true });
    expect(projectAt('packages/web')).toMatchObject({ reactNative: false });
  });

  it("even with a web build script whose -c folder isn't there", async () => {
    write('.rnstorybook/main.ts', 'export default {}\n');
    write(
      'package.json',
      JSON.stringify({ name: 'app', scripts: { 'build-storybook': 'storybook build -c web' } })
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await expect(main(['--yes', '--dry-run'])).resolves.toBeUndefined();
    expect(clack.log.info).toHaveBeenCalledWith(
      expect.stringMatching(/^Found the repository root .*React Native Storybook/)
    );
  });

  // A shared config that isn't installed yet: a build script's .storybook doesn't count without it.
  it.each([
    ['', /^Found the repository root .*React Native Storybook/],
    ['without one', /^Set up Storybook first/],
  ])('next to a dangling .storybook main config %s', async (rn, found) => {
    if (rn === '') write('.rnstorybook/main.ts', 'export default {}\n');
    write(
      'package.json',
      JSON.stringify({ name: 'app', scripts: { 'build-storybook': 'storybook build' } })
    );
    mkdirSync(path.join(root, '.storybook'));
    symlinkSync(path.join(root, 'shared/main.js'), path.join(root, '.storybook/main.js'));
    commit();
    process.chdir(root);
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await main(['--yes', '--dry-run']).catch(() => undefined);
    expect(vi.mocked(clack.log.info).mock.calls.flat().join('\n')).toMatch(found);
  });

  // As a build reads storybookConfigDir, a main config there that can't be read isn't the config.
  it('next to a dangling main config in storybookConfigDir', () => {
    write('.storybook/main.ts', "export default { framework: '@storybook/react-vite' };\n");
    write('chromatic.config.json', JSON.stringify({ storybookConfigDir: 'web' }));
    write('package.json', JSON.stringify({ name: 'app' }));
    mkdirSync(path.join(root, 'web'));
    symlinkSync(path.join(root, 'shared/main.js'), path.join(root, 'web/main.js'));
    written.push('web/main.js');

    expect(projectAt('.')).toMatchObject({ evidence: '.storybook/main.ts' });
  });

  it.each([
    ['in .storybook', '.storybook', {}, "{ framework: '@storybook/react-vite' }"],
    [
      'named by storybookConfigDir',
      'web',
      { storybookConfigDir: 'web' },
      "{ framework: '@storybook/react-vite' }",
    ],
    ['with a quoted framework key', '.storybook', {}, "{ 'framework': '@storybook/react-vite' }"],
    [
      'whose framework goes through getAbsolutePath',
      '.storybook',
      {},
      "{ framework: { name: getAbsolutePath('@storybook/react-native-web-vite'), options: {} } }",
    ],
    ['whose framework is a variable', '.storybook', {}, '{ framework }'],
    ['with no framework field', '.storybook', {}, "{ stories: ['../src/**/*.stories.tsx'] }"],
    // Storybook 5 and 6 ran React Native stories on the web by aliasing the package.
    [
      'that aliases @storybook/react-native',
      '.storybook',
      {},
      "{ webpackFinal: (c) => ({ ...c, resolve: { alias: { '@storybook/react-native': '@storybook/react' } } }) }",
    ],
    [
      'that names a web framework and aliases @storybook/react-native',
      '.storybook',
      {},
      "{ framework: { name: '@storybook/react-vite' }, viteFinal: (c) => ({ ...c, resolve: { alias: { '@storybook/react-native': '@storybook/react' } } }) }",
    ],
    [
      'with a commented-out React Native import',
      '.storybook',
      {},
      "{}\n// import type { StorybookConfig } from '@storybook/react-native';\n/* require('@storybook/react-native') */",
    ],
    [
      'that aliases an on-device addon',
      '.storybook',
      {},
      "{ webpackFinal: (c) => ({ ...c, resolve: { alias: { '@storybook/addon-ondevice-knobs': '@storybook/addon-knobs' } } }) }",
    ],
    [
      'built by a script not named build-storybook',
      '.storybook-web',
      {},
      "{ framework: '@storybook/react-vite' }",
      { 'build:storybook': 'storybook build -c .storybook-web' },
    ],
    ['in .rnstorybook', '.rnstorybook', {}, "{ framework: '@storybook/react-native-web-vite' }"],
    [
      'that aliases an on-device addon by key',
      '.storybook',
      {},
      "{ webpackFinal: (c) => { c.resolve.alias['@storybook/addon-ondevice-knobs'] = '@storybook/addon-knobs'; return c; } }",
    ],
    [
      'that aliases an on-device addon with find and replacement',
      '.storybook',
      {},
      "{ framework: getAbsolutePath('@storybook/react-vite'), viteFinal: (c) => ({ ...c, resolve: { alias: [{ find: '@storybook/addon-ondevice-actions', replacement: '@storybook/addon-actions' }] } }) }",
    ],
    [
      'that transpiles an on-device addon, with no framework field',
      '.storybook',
      {},
      String.raw`{ addons: ['@storybook/addon-essentials'], babel: (o) => ({ ...o, only: ['src', /@storybook\/addon-ondevice-controls/, '@storybook/addon-ondevice-controls'] }) }`,
    ],
    [
      'that names a web framework and lists an on-device addon',
      '.storybook',
      {},
      "{ framework: '@storybook/react-vite', addons: ['@storybook/addon-ondevice-controls'] }",
    ],
    [
      'typed by @storybook/react-native-web-vite, with no framework field',
      '.storybook',
      {},
      "{} satisfies StorybookConfig;\nimport type { StorybookConfig } from '@storybook/react-native-web-vite'",
    ],
    // On-device addons in an addons list a script builds for the web.
    [
      'whose web addon transpiles an on-device addon',
      '.storybook',
      {},
      "{ framework: getAbsolutePath('@storybook/react-vite'), addons: [{ name: '@storybook/addon-react-native-web', options: { modulesToTranspile: ['@storybook/addon-ondevice-actions'] } }] }",
      { 'build-storybook': 'storybook build' },
    ],
    [
      'that switches to on-device addons',
      '.storybook',
      {},
      "{ addons: [...(process.env.DEVICE ? ['@storybook/addon-ondevice-actions'] : ['@storybook/addon-essentials'])] }",
      { 'build-storybook': 'build-storybook -c .storybook' },
    ],
  ])(
    'but not a web Storybook %s in a package that also has one',
    async (_name, folder, config, mainConfig, scripts: Record<string, string> = {}) => {
      write('.rnstorybook/main.ts', 'export default {}\n');
      write(`${folder}/main.ts`, `export default ${mainConfig}\n`);
      write('chromatic.config.json', JSON.stringify(config));
      write(
        'package.json',
        JSON.stringify({
          name: 'app',
          scripts,
          devDependencies: { storybook: '^9.1.0', '@storybook/react-native': '^9.1.0' },
        })
      );

      expect(projectAt('.')).toMatchObject({ reactNative: false, evidence: `${folder}/main.ts` });
    }
  );

  it("applies only the fixes a React Native build needs, after it's written the setup", async () => {
    write('.rnstorybook/main.ts', 'export default {}\n');
    write(
      'package.json',
      JSON.stringify({ name: 'app', devDependencies: { '@storybook/react-native': '^9.1.0' } })
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await expect(main(['--skip-install'])).resolves.toBeUndefined();
    const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(packageJson.scripts).toEqual({ chromatic: 'chromatic' });
    const config = JSON.parse(readFileSync(path.join(root, 'chromatic.config.json'), 'utf8'));
    expect(config.onlyChanged).toBeUndefined();
  });

  it('asks before removing TurboSnap or setting storybookConfigDir, so it changes neither', async () => {
    write(
      '.storybook/main.ts',
      "import type { StorybookConfig } from '@storybook/react-native';\nexport default {};\n"
    );
    write('chromatic.config.json', JSON.stringify({ onlyChanged: true }));
    write(
      'package.json',
      JSON.stringify({ name: 'app', devDependencies: { '@storybook/react-native': '^9.1.0' } })
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await expect(main(['--skip-install', '--yes'])).rejects.toMatchObject({ exitCode: 1 });
    const config = JSON.parse(readFileSync(path.join(root, 'chromatic.config.json'), 'utf8'));
    expect(config).toMatchObject({ onlyChanged: true });
    expect(config.storybookConfigDir).toBeUndefined();
    for (const skipped of [
      /- Remove onlyChanged from the config file\. It asks: Does Chromatic build/,
      /- Set storybookConfigDir to \.storybook\. It asks: Does Chromatic build/,
    ]) {
      expect(clack.log.warn).toHaveBeenCalledWith(expect.stringMatching(skipped));
    }
  });

  it("doesn't ask before React Native fixes when the token's project is React Native", async () => {
    write(
      '.storybook/main.ts',
      "import type { StorybookConfig } from '@storybook/react-native';\nexport default {};\n"
    );
    write('chromatic.config.json', JSON.stringify({ onlyChanged: true }));
    write(
      'package.json',
      JSON.stringify({ name: 'app', devDependencies: { '@storybook/react-native': '^9.1.0' } })
    );
    commit();
    process.chdir(root);
    const index = await startFakeIndex(
      { chpt_test: '6af754c5146235893e94bea3' },
      { isReactNativeApp: true }
    );
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
    try {
      await expect(main(['--skip-install', '--yes'])).rejects.toMatchObject({ exitCode: 1 });
    } finally {
      await index.close();
    }
    const [skipped] = vi
      .mocked(clack.log.warn)
      .mock.calls.find(([message]) =>
        String(message).startsWith("Didn't apply doctor's fixes")
      ) ?? [''];
    expect(skipped).toMatch(/- Remove onlyChanged from the config file\n/);
    expect(skipped).not.toContain('Does Chromatic build');
  });

  it('with the version of @storybook/react-native, not storybook', async () => {
    write('.rnstorybook/main.ts', 'export default {}\n');
    write(
      'package.json',
      JSON.stringify({
        name: 'app',
        devDependencies: { storybook: '^10.0.0', '@storybook/react-native': '~9.1.2' },
      })
    );
    commit();
    process.chdir(root);
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');

    await expect(main(['--yes', '--dry-run'])).resolves.toBeUndefined();
    expect(clack.log.info).toHaveBeenCalledWith(
      expect.stringMatching(/^Found the repository root .*React Native Storybook 9\.1/)
    );
  });
});
