/**
 * What the readers of branch-glob options outside the build steps decide: `run()`'s check that
 * skips a build with no project token before auth, and doctor's TurboSnap check. Both read the
 * branch from a real git checkout. Option registry 5f decides these options once, so it changes
 * how these readers get their answer, not the table or the expectations.
 */
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collectChecks } from '../../../bin-src/doctor';
import { BRANCH, BRANCH_GLOBS, BRANCH_VALUES, FIXTURE_GIT } from './branchValues';
import { resolveThroughRun } from './runOptions';

vi.mock('../../renderer/steps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../renderer/steps')>()),
  runSteps: vi.fn(),
}));
vi.mock('../../lib/checkForUpdates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/checkForUpdates')>()),
  default: vi.fn(),
  // Doctor reads the registry for its version check; nothing newer is out.
  fetchReleases: async () => ({ latest: '0.0.0', published: {} }),
}));

const commitOn = (directory: string) => {
  const git = (...arguments_: string[]) =>
    execFileSync('git', [...FIXTURE_GIT, ...arguments_], { cwd: directory, timeout: 10_000 });
  git('init', '-q', '-b', BRANCH);
  git('add', '-A');
  git('commit', '-q', '-m', 'one');
};

// With no project token, a run that skips exits 0 before options; any other stops at the token.
const skipsWithoutToken = async (surfaces: {
  argv?: string[];
  config?: Record<string, unknown>;
}) => {
  const { exitCode, errors, options } = await resolveThroughRun({ ...surfaces, prepare: commitOn });
  expect(options).toBeUndefined();
  if (exitCode === 0) return true;
  expect(exitCode).toBe(254);
  expect(errors.join('\n')).toContain('Missing project token');
  return false;
};

describe('the skip check before auth', () => {
  it.each(BRANCH_VALUES)('skips when skip is %s: %s', async (_, skip, on) => {
    expect(await skipsWithoutToken({ config: { skip } })).toBe(on);
  });

  it('reads --skip <branch> from the flags', async () => {
    expect(await skipsWithoutToken({ argv: ['--skip', 'ma*'] })).toBe(true);
    expect(await skipsWithoutToken({ argv: ['--skip', 'release/*'] })).toBe(false);
  });
});

// "true" and "false" are booleans from the flags and the config file, not branch globs.
describe('"true" and "false" as text', () => {
  it.each([
    ['--skip=true', { argv: ['--skip=true'] }, true],
    ['--skip=false', { argv: ['--skip=false'] }, false],
    ['"skip": "true" in the config file', { config: { skip: 'true' } }, true],
    ['"skip": "false" in the config file', { config: { skip: 'false' } }, false],
  ])('%s', async (_, surfaces, on) => {
    expect(await skipsWithoutToken(surfaces)).toBe(on);
  });
});

describe("doctor's TurboSnap check", () => {
  let root: string;
  const previous = process.cwd();

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'option-pins-'));
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'my-app' }));
    commitOn(root);
    vi.stubEnv('CI', '1');
    vi.stubEnv('CHROMATIC_SHA', '');
    vi.stubEnv('CHROMATIC_BRANCH', '');
    // Nothing answers, so a token in the shell never reaches Chromatic.
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
  });

  afterEach(() => {
    process.chdir(previous);
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  const title = async (argv: string[]) => {
    const checks = await collectChecks(root, argv);
    return checks.find((check) => check.title.includes('TurboSnap'))?.title;
  };

  it.each<[string, string[], string]>([
    ['unset', [], 'TurboSnap is on by default'],
    ['true', ['--only-changed'], 'TurboSnap is on'],
    ['false', ['--no-only-changed'], 'TurboSnap is off'],
    ['a glob that matches the branch', ['--only-changed=ma*'], 'TurboSnap is on'],
    [
      'a glob that matches another branch',
      ['--only-changed=release/*'],
      'TurboSnap is off on this branch',
    ],
  ])('onlyChanged %s', async (_, argv, expected) => {
    expect(await title(argv)).toBe(expected);
  });

  it.each(BRANCH_GLOBS)('noOnlyChanged %s: %s', async (_, glob, matches) => {
    expect(await title([`--no-only-changed=${glob}`])).toBe(
      matches ? 'TurboSnap is off on this branch' : 'TurboSnap is on by default'
    );
  });
});
