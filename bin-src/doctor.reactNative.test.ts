import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collectChecks, main } from './doctor';
import { startFakeIndex } from './setup/chromaticIndex.fake';

let root: string;
const previous = process.cwd();

function write(file: string, content: string | object) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(
    path.join(root, file),
    typeof content === 'string' ? content : JSON.stringify(content)
  );
}

const readPackageJson = () => JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const readConfig = () => JSON.parse(readFileSync(path.join(root, 'chromatic.config.json'), 'utf8'));

interface AppLayout {
  configDirectory?: string;
  main?: string;
  declared?: string;
  /** The version in node_modules, which the build checks; 9.1.2 when omitted. */
  installed?: string;
  config?: object;
  scripts?: Record<string, string>;
}

// An Expo app with React Native Storybook set up the way its docs describe, and Chromatic set up.
function reactNativeApp({
  configDirectory = '.rnstorybook',
  main: mainConfig = 'export default {}\n',
  declared = '^9.1.0',
  installed = '9.1.2',
  config = {},
  scripts = { chromatic: 'chromatic' },
}: AppLayout = {}) {
  write(`${configDirectory}/main.ts`, mainConfig);
  write('package.json', {
    name: 'my-app',
    scripts,
    dependencies: { expo: '~54.0.0', 'react-native': '0.81.0' },
    devDependencies: { '@storybook/react-native': declared, storybook: '^9.1.0', chromatic: '^18' },
  });
  write('chromatic.config.json', config);
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
  write('node_modules/@storybook/react-native/package.json', { version: installed });
  process.chdir(root);
}

const checksFor = async (argv: string[] = []) =>
  collectChecks(root, ['--skip-update-check', ...argv]);
const findCheck = async (text: string, argv: string[] = []) => {
  const checks = await checksFor(argv);
  return checks.find((check) => check.title.includes(text));
};
const turboSnapCheck = (argv: string[] = []) => findCheck('TurboSnap', argv);
const titlesOf = async () => {
  const checks = await checksFor();
  return checks.map((check) => check.title).join('\n');
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'doctor-rn-test-'));
  vi.stubEnv('CI', '1');
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_test');
  // No Chromatic to ask, so doctor decides from the files, unless a test starts a fake index.
  vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
});

afterEach(() => {
  process.chdir(previous);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('doctor on a React Native Storybook', () => {
  it("passes a working setup, and --fix adds nothing a React Native build doesn't use", async () => {
    reactNativeApp();

    const checks = await checksFor();
    expect(checks.filter((c) => c.status !== 'pass' && c.status !== 'info')).toEqual([]);
    const titles = checks.map((c) => c.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Found Storybook at .rnstorybook/main.ts',
        'React Native Storybook 9.1.2',
        'TurboSnap is off, as React Native builds need',
      ])
    );
    expect(titles.join('\n')).not.toMatch(/build-storybook|preview-stats|preview imports/);

    await expect(main(['--skip-update-check', '--fix', '--yes'])).resolves.toBeUndefined();
    expect(readPackageJson().scripts).toEqual({ chromatic: 'chromatic' });
    expect(readConfig()).toEqual({});
  });

  it('fails TurboSnap, which a React Native build rejects, and removes it', async () => {
    reactNativeApp({ config: { onlyChanged: true } });

    expect(await turboSnapCheck()).toMatchObject({
      status: 'fail',
      title: "TurboSnap doesn't work with React Native Storybook",
      fix: expect.objectContaining({ id: 'onlyChanged.remove' }),
    });
    // From a flag there's nothing in the config file to remove.
    const fromFlag = await turboSnapCheck(['--only-changed']);
    expect(fromFlag).toMatchObject({ status: 'fail' });
    expect(fromFlag?.fix).toBeUndefined();

    // Without Chromatic's answer this is a guess, so --yes leaves what may be a web Storybook alone.
    await expect(main(['--skip-update-check', '--fix', '--yes'])).rejects.toMatchObject({
      exitCode: 1,
    });
    expect(readConfig()).toEqual({ onlyChanged: true });

    await main(['--skip-update-check', '--apply', 'onlyChanged.remove']);
    expect(readConfig()).toEqual({});
    // Applying it again is a no-op, not an error.
    await expect(
      main(['--skip-update-check', '--apply', 'onlyChanged.remove'])
    ).resolves.toBeUndefined();
  });

  it("fails a script's --only-changed over the config's false, with no config fix", async () => {
    reactNativeApp({
      config: { onlyChanged: false },
      scripts: { chromatic: 'chromatic --only-changed' },
    });

    const check = await turboSnapCheck();
    expect(check).toMatchObject({
      status: 'fail',
      title: 'The "chromatic" script turns on TurboSnap',
    });
    expect(check?.fix).toBeUndefined();
  });

  it.each([
    ['the config', { config: { onlyChanged: 'release/*' } }],
    ['a script', { scripts: { chromatic: 'chromatic --only-changed=release/*' } }],
    ['a script, after a space', { scripts: { chromatic: "chromatic --only-changed 'release/*'" } }],
    [
      'a script another runs',
      { scripts: { ci: 'npm run visuals', visuals: 'chromatic --only-changed=release/*' } },
    ],
    [
      'a script that also runs a build without TurboSnap',
      {
        scripts: {
          chromatic: 'chromatic --only-changed=release/* && chromatic --exit-zero-on-changes',
        },
      },
    ],
  ])('only warns for a branch glob in %s that this branch is outside of', async (_name, layout) => {
    reactNativeApp(layout);

    expect(await turboSnapCheck()).toMatchObject({
      status: 'warn',
      detail: expect.stringContaining('on branches matching "release/*"'),
    });
  });

  it.each([
    ['without a glob', 'npm run release && chromatic --only-changed'],
    ['with a glob that matches', 'npm run release && chromatic --only-changed=ma*'],
  ])('fails a second build %s behind a branch-limited one', async (_name, ci) => {
    reactNativeApp({ scripts: { ci, release: 'chromatic --only-changed=release/*' } });

    expect(await turboSnapCheck()).toMatchObject({ status: 'fail' });
  });

  it('fails a build whose glob matches the branch --branch-name names', async () => {
    reactNativeApp({
      scripts: { ci: 'chromatic --only-changed=ma* && chromatic --only-changed=release/*' },
    });

    expect(await turboSnapCheck(['--branch-name', 'release/1'])).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('"release/*"'),
    });
  });

  it("fails a script's flag that the build refuses", async () => {
    reactNativeApp({ scripts: { chromatic: 'chromatic --no-such-flag' } });
    expect(await findCheck('stop the build')).toMatchObject({
      status: 'fail',
      detail: "unknown option '--no-such-flag'",
    });
  });

  it('fails a script glob that matches this branch', async () => {
    reactNativeApp({ scripts: { chromatic: 'chromatic --only-changed=ma*' } });

    expect(await turboSnapCheck()).toMatchObject({ status: 'fail' });
  });

  it.each([
    ['installed below the minimum, whatever the range says', '^9.1.0', '8.6.4', 'fail'],
    ['installed above it, with a range that allows older', '*', '9.1.2', 'pass'],
  ])('checks the version %s', async (_name, declared, installed, status) => {
    reactNativeApp({ declared, installed });

    expect(await findCheck(installed)).toMatchObject({ status });
  });

  it.each([
    ['a prerelease of a supported version', '10.0.0-beta.1', 'info'],
    ['a prerelease before the minimum', '9.0.0-beta.1', 'fail'],
  ])('checks %s declared when nothing is installed', async (_name, declared, status) => {
    reactNativeApp({ declared });
    rmSync(path.join(root, 'node_modules'), { recursive: true });

    expect(await findCheck('@storybook/react-native')).toMatchObject({ status });
  });

  it('fails a branch glob that the branch the build is given matches', async () => {
    reactNativeApp({ config: { onlyChanged: 'release/*' } });

    expect(await turboSnapCheck(['--branch-name', 'release/one'])).toMatchObject({
      status: 'fail',
    });
  });

  it('points a .storybook config at storybookConfigDir', async () => {
    reactNativeApp({
      configDirectory: '.storybook',
      main: "import type { StorybookConfig } from '@storybook/react-native';\nexport default {};\n",
      declared: '^8.6.0',
      installed: '8.6.4',
    });

    expect(await checksFor()).toContainEqual(
      expect.objectContaining({
        status: 'fail',
        title: 'No Storybook found at .rnstorybook',
        fix: expect.objectContaining({ id: 'storybookConfigDir.set' }),
      })
    );

    await expect(main(['--skip-update-check', '--fix', '--yes'])).rejects.toMatchObject({
      exitCode: 1,
    });
    expect(readConfig()).toEqual({});

    // The version still fails afterwards.
    await expect(
      main(['--skip-update-check', '--apply', 'storybookConfigDir.set'])
    ).rejects.toMatchObject({ exitCode: 1, message: 'Some checks failed' });
    expect(readConfig()).toEqual({ storybookConfigDir: '.storybook' });
    expect(await checksFor()).toContainEqual(
      expect.objectContaining({
        status: 'fail',
        title: '@storybook/react-native 8.6.4 is older than 9.0.0',
      })
    );
  });

  it("checks a prebuilt folder for the app's files, as the build reads it", async () => {
    reactNativeApp({ config: { storybookBuildDir: 'build' } });

    expect(await findCheck('storybookBuildDir build')).toMatchObject({
      status: 'warn',
      title: "storybookBuildDir build hasn't been built here",
      detail: expect.stringContaining('react-native-build'),
    });
    // An empty storybook.app has nothing to upload.
    mkdirSync(path.join(root, 'build', 'storybook.app'), { recursive: true });
    expect(await findCheck('storybookBuildDir build')).toMatchObject({
      status: 'fail',
      title: "storybookBuildDir build isn't an app build",
    });
    // The upload needs storybook.apk to be a file.
    mkdirSync(path.join(root, 'build', 'storybook.apk'));
    expect(await findCheck('storybookBuildDir build')).toMatchObject({
      status: 'fail',
      title: "storybookBuildDir build isn't an app build",
    });
    rmSync(path.join(root, 'build', 'storybook.apk'), { recursive: true });
    // Without manifest.json, the build generates it from the Storybook config.
    write('build/storybook.apk', 'apk');
    expect(await findCheck('built in build')).toMatchObject({
      status: 'pass',
      title: 'Uploads the app built in build',
    });
    // As in the build, a manifest.json folder isn't generated over, so the upload's check fails it.
    mkdirSync(path.join(root, 'build', 'manifest.json'));
    expect(await findCheck('storybookBuildDir build')).toMatchObject({
      status: 'fail',
      title: "storybookBuildDir build isn't an app build",
    });
    rmSync(path.join(root, 'build', 'manifest.json'), { recursive: true });
    write('build/manifest.json', '{}');
    expect(await findCheck('built in build')).toMatchObject({ status: 'pass' });
  });

  it('checks a prebuilt app with TurboSnap as React Native, which the build rejects', async () => {
    reactNativeApp({ config: { storybookBuildDir: 'build', onlyChanged: true } });
    write('build/storybook.apk', 'apk');

    expect(await turboSnapCheck()).toMatchObject({
      status: 'fail',
      title: "TurboSnap doesn't work with React Native Storybook",
    });
  });
});

describe('doctor keeps web checks', () => {
  it.each([
    // init's tests cover the other web configs detection keeps web.
    ['naming its framework', "{ framework: '@storybook/react-native-web-vite' }"],
    [
      'in .rnstorybook, built by its script',
      "{ framework: '@storybook/react-native-web-vite' }",
      '.rnstorybook',
      { 'build-storybook': 'storybook build -c .rnstorybook' },
    ],
  ])(
    'for a web Storybook %s next to a React Native one, and --fix keeps TurboSnap',
    async (
      _name,
      mainConfig,
      configDirectory = '.storybook',
      scripts: Record<string, string> = {}
    ) => {
      write('.rnstorybook/main.ts', 'export default {}\n');
      reactNativeApp({
        configDirectory,
        main: `export default ${mainConfig}\n`,
        config: { onlyChanged: true },
        scripts: { chromatic: 'chromatic', ...scripts },
      });

      const titles = await titlesOf();
      expect(titles).not.toMatch(/React Native/);
      expect(titles).toMatch(/TurboSnap is on/);
      await expect(main(['--skip-update-check', '--fix', '--yes'])).resolves.toBeUndefined();
      expect(readConfig()).toMatchObject({ onlyChanged: true });
    }
  );

  it.each([
    ['built', {}, true],
    ['with TurboSnap, not built yet', { onlyChanged: true }, false],
  ])(
    'for a prebuilt web Storybook %s in a package with React Native Storybook',
    async (_name, config, built) => {
      reactNativeApp({ config: { storybookBuildDir: 'storybook-static', ...config } });
      if (built) {
        write('storybook-static/index.html', '<html></html>');
        write('storybook-static/iframe.html', '<html></html>');
      }

      const titles = await titlesOf();
      expect(titles).toMatch(/storybook-static/);
      expect(titles).not.toMatch(/React Native|app build/);
    }
  );

  it('for a web Storybook built by a buildCommand in a package with React Native Storybook', async () => {
    reactNativeApp({ config: { buildCommand: 'nx run web:build-storybook', outputDir: 'dist' } });

    expect(await titlesOf()).not.toMatch(/React Native/);
  });

  it('for a web Storybook whose main config is a dangling symlink', async () => {
    reactNativeApp({ scripts: { 'build-storybook': 'storybook build' } });
    mkdirSync(path.join(root, '.storybook'));
    symlinkSync(path.join(root, 'shared/main.js'), path.join(root, '.storybook/main.js'));

    const titles = await titlesOf();
    expect(titles).toMatch(/Found Storybook at \.storybook/);
    expect(titles).not.toMatch(/React Native/);
  });

  it('for E2E tests in a React Native package', async () => {
    reactNativeApp({ config: { playwright: true } });

    const titles = await titlesOf();
    expect(titles).not.toMatch(/React Native|\.rnstorybook/);
  });
});

// Doctor looks each token up once per run, so each test names its own.
async function withIndex(
  token: string,
  isReactNativeApp: boolean | undefined,
  features?: 'error' | 'not-json'
) {
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', token);
  const index = await startFakeIndex(
    { [token]: '6af754c5146235893e94bea3' },
    { isReactNativeApp, features }
  );
  vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
  return index;
}

describe("doctor follows the project's own setting when the token tells it", () => {
  it('checks a React Native project as React Native, and removes TurboSnap without asking', async () => {
    reactNativeApp({ config: { onlyChanged: true } });
    const index = await withIndex('chpt_rn_project', true);
    try {
      const check = await turboSnapCheck();
      expect(check).toMatchObject({
        status: 'fail',
        title: "TurboSnap doesn't work with React Native Storybook",
      });
      expect(check?.fix?.question).toBeUndefined();
      expect(await titlesOf()).not.toMatch(/Chromatic builds this project/);

      await expect(main(['--skip-update-check', '--fix', '--yes'])).resolves.toBeUndefined();
      expect(readConfig()).toEqual({ projectId: 'Project:6af754c5146235893e94bea3' });
    } finally {
      await index.close();
    }
  });

  // Each of these alone makes doctor guess web, which the project's setting overrides.
  it.each([
    ['a prebuilt folder not built yet', 'chpt_rn_prebuilt', { storybookBuildDir: 'dist' }],
    [
      'a buildCommand',
      'chpt_rn_command',
      { buildCommand: 'nx run web:build-storybook', outputDir: 'dist' },
    ],
  ])(
    'checks a React Native project with %s as React Native, warns, and removes TurboSnap',
    async (_name, token, config) => {
      reactNativeApp({ config: { ...config, onlyChanged: true } });
      const index = await withIndex(token, true);
      try {
        const titles = await titlesOf();
        expect(titles).toMatch(/Chromatic builds this project as a React Native app/);
        expect(titles).toMatch(/TurboSnap doesn't work with React Native Storybook/);

        await main(['--skip-update-check', '--fix', '--yes']).catch(() => undefined);
        expect(readConfig()).not.toHaveProperty('onlyChanged');
      } finally {
        await index.close();
      }
    }
  );

  it('warns when a React Native project has a web Storybook config here, and --yes applies its fixes', async () => {
    reactNativeApp({
      configDirectory: '.storybook',
      main: "export default { framework: '@storybook/react-vite' }\n",
      config: { onlyChanged: true },
    });
    const index = await withIndex('chpt_rn_web_config', true);
    try {
      const checks = await checksFor();
      expect(checks).toContainEqual(
        expect.objectContaining({
          status: 'warn',
          title: 'Chromatic builds this project as a React Native app',
        })
      );
      expect(checks.map((check) => check.title)).toContain('No Storybook found at .rnstorybook');

      // The project's setting decides how Chromatic builds it, so its fixes don't ask.
      await main(['--skip-update-check', '--fix', '--yes']).catch(() => undefined);
      expect(readConfig()).toEqual({
        storybookConfigDir: '.storybook',
        projectId: 'Project:6af754c5146235893e94bea3',
      });
    } finally {
      await index.close();
    }
  });

  it('checks a React Native app linked to a web project as web, and warns', async () => {
    reactNativeApp({ config: { onlyChanged: true } });
    const index = await withIndex('chpt_web_project', undefined);
    try {
      const checks = await checksFor();
      const titles = checks.map((check) => check.title).join('\n');
      expect(titles).toMatch(/Chromatic builds this project as a web Storybook/);
      expect(titles).toMatch(/TurboSnap is on/);
      expect(titles).not.toMatch(/React Native Storybook 9/);
    } finally {
      await index.close();
    }
  });

  it("doesn't take a React Native token from the root's .env for a web package", async () => {
    write('.env', 'CHROMATIC_PROJECT_TOKEN=chpt_rn_root\n');
    write('package.json', { name: 'root', private: true });
    write(
      'packages/ui/.storybook/main.ts',
      "export default { framework: '@storybook/react-vite' }\n"
    );
    write('packages/ui/package.json', {
      name: 'ui',
      scripts: { 'build-storybook': 'storybook build' },
      devDependencies: { storybook: '^9.1.0', chromatic: '^18' },
    });
    write('packages/ui/chromatic.config.json', { onlyChanged: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
      cwd: root,
    });
    process.chdir(root);
    // The CLI doesn't load the token from the root's .env for doctor, so only that file has it.
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);
    const index = await startFakeIndex(
      { chpt_rn_root: '6af754c5146235893e94bea3' },
      { isReactNativeApp: true }
    );
    vi.stubEnv('CHROMATIC_INDEX_URL', index.url);
    try {
      await main(['--project', 'packages/ui', '--skip-update-check', '--fix', '--yes']);
      const config = JSON.parse(
        readFileSync(path.join(root, 'packages/ui/chromatic.config.json'), 'utf8')
      );
      expect(config).toEqual({ onlyChanged: true });
    } finally {
      await index.close();
    }
  });

  it("doesn't warn for a web build in a React Native package linked to a web project", async () => {
    reactNativeApp({ config: { buildCommand: 'nx run web:build-storybook', outputDir: 'dist' } });
    const index = await withIndex('chpt_web_command', undefined);
    try {
      expect(await titlesOf()).not.toMatch(/React Native/);
    } finally {
      await index.close();
    }
  });

  it.each(['error', 'not-json'] as const)(
    'guesses from the files when the lookup gets back %s',
    async (features) => {
      reactNativeApp({ config: { onlyChanged: true } });
      const index = await withIndex(`chpt_features_${features}`, undefined, features);
      try {
        const check = await turboSnapCheck();
        expect(check).toMatchObject({
          title: "TurboSnap doesn't work with React Native Storybook",
        });
        expect(check?.fix?.question).toMatch(/Does Chromatic build this package/);
        expect(await titlesOf()).not.toMatch(/Chromatic builds this project/);
      } finally {
        await index.close();
      }
    }
  );
});
