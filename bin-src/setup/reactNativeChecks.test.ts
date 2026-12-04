import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collectChecks, main } from '../doctor';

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

// An Expo app with React Native Storybook set up the way its docs describe, and Chromatic set up.
function reactNativeApp({
  configDirectory = '.rnstorybook',
  version = '^9.1.0',
  config = {},
}: { configDirectory?: string; version?: string; config?: object } = {}) {
  write(`${configDirectory}/main.ts`, 'export default {}\n');
  write('package.json', {
    name: 'my-app',
    scripts: { chromatic: 'chromatic' },
    dependencies: { expo: '~54.0.0', 'react-native': '0.81.0' },
    devDependencies: { '@storybook/react-native': version, storybook: '^9.1.0', chromatic: '^18' },
  });
  write('chromatic.config.json', config);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
  process.chdir(root);
}

const checksFor = async (argv: string[] = []) =>
  collectChecks(root, ['--skip-update-check', ...argv], true);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'doctor-rn-test-'));
  vi.stubEnv('CI', '1');
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_test');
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
        'React Native Storybook ^9.1.0',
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

    expect(await checksFor()).toContainEqual(
      expect.objectContaining({
        status: 'fail',
        title: "TurboSnap doesn't work with React Native Storybook",
        fix: expect.objectContaining({ id: 'onlyChanged.remove' }),
      })
    );
    // From a flag there's nothing in the config file to remove.
    const fromFlag = await checksFor(['--only-changed']);
    expect(fromFlag.find((c) => c.title.includes('TurboSnap'))).toMatchObject({ status: 'fail' });
    expect(fromFlag.find((c) => c.title.includes('TurboSnap'))?.fix).toBeUndefined();

    await main(['--skip-update-check', '--apply', 'onlyChanged.remove']);
    expect(readConfig()).toEqual({});
    // Applying it again is a no-op, not an error.
    await expect(
      main(['--skip-update-check', '--apply', 'onlyChanged.remove'])
    ).resolves.toBeUndefined();
  });

  it('fails a version the build rejects, and points a .storybook config at storybookConfigDir', async () => {
    reactNativeApp({ configDirectory: '.storybook', version: '^8.6.0' });

    const checks = await checksFor();
    expect(checks).toContainEqual(
      expect.objectContaining({
        status: 'fail',
        title: 'No Storybook found at .rnstorybook',
        fix: expect.objectContaining({ id: 'storybookConfigDir.set' }),
      })
    );

    await main(['--skip-update-check', '--apply', 'storybookConfigDir.set']).catch(() => {});
    expect(readConfig()).toEqual({ storybookConfigDir: '.storybook' });
    expect(await checksFor()).toContainEqual(
      expect.objectContaining({
        status: 'fail',
        title: '@storybook/react-native ^8.6.0 is older than 9.0.0',
      })
    );
  });

  it("checks a prebuilt folder for the app's files, not a web Storybook's", async () => {
    reactNativeApp({ config: { storybookBuildDir: 'build' } });
    write('build/storybook.apk', 'apk');

    expect(await checksFor()).toContainEqual(
      expect.objectContaining({
        status: 'fail',
        title: "storybookBuildDir build isn't a Storybook build",
        detail: expect.stringMatching(/manifest\.json/),
      })
    );

    write('build/manifest.json', '{}');
    expect(await checksFor()).toContainEqual(
      expect.objectContaining({ status: 'pass', title: 'Uploads the Storybook built in build' })
    );
  });
});
