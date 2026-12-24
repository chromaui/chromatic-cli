/**
 * The temporary repository doctor's test files run doctor in, and the helpers that set it up and
 * read its checks. Importing this module registers the hooks that create the repository before
 * each test and remove it after.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, vi } from 'vitest';

import { collectChecks, main } from '../doctor';

/** The repository's root folder, new for each test. */
export let root: string;
export const uiConfig = () => path.join(root, 'packages', 'ui', 'chromatic.config.json');
const previous = process.cwd();

/** Writes packages/<name> with a Storybook, set up with Chromatic when `setUp` is true. */
export function writePackage(name: string, setUp: boolean) {
  const directory = path.join(root, 'packages', name);
  mkdirSync(path.join(directory, '.storybook'), { recursive: true });
  writeFileSync(path.join(directory, '.storybook', 'main.ts'), 'export default {}\n');
  writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({ name, scripts: { 'build-storybook': 'storybook build' } })
  );
  if (setUp) writeFileSync(path.join(directory, 'chromatic.config.json'), '{}\n');
}

/** Makes the folder a git repository and commits everything in it. */
export function commit() {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
}

/** Runs doctor on packages/ui without a terminal, applying the fixes with these IDs. */
export const applyToUi = (...ids: string[]) =>
  main([
    '--project',
    'packages/ui',
    '--skip-update-check',
    ...ids.flatMap((id) => ['--apply', id]),
  ]);

/** The TurboSnap check doctor reports for the root with these arguments. */
export async function turboSnapCheck(argv: string[] = []) {
  const checks = await collectChecks(root, argv);
  return checks.find((check) => check.title.includes('TurboSnap'));
}

/** The first check doctor reports for the root whose title includes `title`. */
export async function findCheck(title: string) {
  const checks = await collectChecks(root);
  return checks.find((check) => check.title.includes(title));
}

/**
 * Runs as if in a terminal outside the test runner, where doctor could ask questions, then puts
 * stdin and stdout back. afterEach unstubs NODE_ENV.
 */
export async function inTerminal<T>(run: () => Promise<T>) {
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

/** Writes the root package.json with this build-storybook script. */
export function script(build: string) {
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'root',
      scripts: { 'build-storybook': build },
      devDependencies: { chromatic: '^18.0.0' },
    })
  );
}

/** Writes a Storybook main config in this folder of the root. */
export function mainConfig(...folder: string[]) {
  mkdirSync(path.join(root, ...folder), { recursive: true });
  writeFileSync(path.join(root, ...folder, 'main.ts'), 'export default {}\n');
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
