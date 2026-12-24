/**
 * The temporary React Native app doctor's React Native test files run doctor in, and the helpers
 * that set it up and read its checks. Importing this module registers the hooks that create the
 * folder before each test and remove it after.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, vi } from 'vitest';

import { collectChecks } from '../doctor';

/** The app's root folder, new for each test. */
export let root: string;
const previous = process.cwd();

/** Writes a file in the root, as text or as JSON. */
export function write(file: string, content: string | object) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(
    path.join(root, file),
    typeof content === 'string' ? content : JSON.stringify(content)
  );
}

export const readPackageJson = () =>
  JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
export const readConfig = () =>
  JSON.parse(readFileSync(path.join(root, 'chromatic.config.json'), 'utf8'));

interface AppLayout {
  configDirectory?: string;
  main?: string;
  declared?: string;
  /** The version in node_modules, which the build checks; 9.1.2 when omitted. */
  installed?: string;
  config?: object;
  scripts?: Record<string, string>;
}

/** An Expo app with React Native Storybook set up the way its docs describe, and Chromatic set up. */
export function reactNativeApp({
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

export const checksFor = async (argv: string[] = []) =>
  collectChecks(root, ['--skip-update-check', ...argv]);
export const findCheck = async (text: string, argv: string[] = []) => {
  const checks = await checksFor(argv);
  return checks.find((check) => check.title.includes(text));
};
export const turboSnapCheck = (argv: string[] = []) => findCheck('TurboSnap', argv);
export const titlesOf = async () => {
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
