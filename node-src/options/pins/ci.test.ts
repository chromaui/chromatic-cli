/**
 * The rules that read `--ci`, `--no-ci` and the CI variable: the build's `fromCI` and `interactive`
 * options, the `fromCI` gitInfo sends the index, `isCI` in build-failure analytics, and whether
 * doctor and init may ask a question. The middle two read the resolved `fromCI`, so `--ci` and
 * `--no-ci` win over `CI` there. Doctor asks by the build's `interactive` rule, where `CI` and
 * `--ci` both rule out questions and `--no-ci` doesn't bring them back. Init takes no build
 * options, so it reads `CI` itself.
 */
import { execFileSync } from 'child_process';
import { Command } from 'commander';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { canAsk, doctorCanAsk } from '../../../bin-src/setup/canAsk';
import { GitTimeout, openRepository } from '../../git';
import getCommitAndBranch from '../../lib/getCommitAndBranch';
import TestLogger from '../../lib/testLogger';
import { buildStorybook } from '../../tasks/build/buildStorybook';
import { addMainOptions, parseMainCommand } from '..';
import { FIXTURE_GIT } from './branchValues';
import { resolveThroughRun } from './runOptions';

vi.mock('../../renderer/steps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../renderer/steps')>()),
  runSteps: vi.fn(),
}));
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

const CI = { CI: 'true' };

const setTTY = (stream: NodeJS.ReadStream | NodeJS.WriteStream, isTTY: boolean) => {
  const original = Object.getOwnPropertyDescriptor(stream, 'isTTY');
  Object.defineProperty(stream, 'isTTY', { value: isTTY, configurable: true });
  return () =>
    original ? Object.defineProperty(stream, 'isTTY', original) : delete (stream as any).isTTY;
};

const restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  vi.unstubAllEnvs();
});

// A terminal outside the test runner, so only the inputs below rule out questions. The build reads
// only whether stdout is a terminal, so stdin isn't one.
const inTerminal = (isTTY: boolean) => {
  restores.push(setTTY(process.stdin, false), setTTY(process.stdout, isTTY));
  return { NODE_ENV: 'production', CHROMATIC_PROJECT_TOKEN: 'chpt_env' };
};

describe('the build options', () => {
  it.each<[string, string[], Record<string, string>, boolean, boolean, boolean]>([
    ['nothing set, in a terminal', [], {}, true, false, true],
    ['nothing set, without a terminal', [], {}, false, false, false],
    ['CI set', [], CI, true, true, false],
    ['--ci', ['--ci'], {}, true, true, false],
    ['--no-ci with CI set', ['--no-ci'], CI, true, false, false],
    ['--no-ci without CI', ['--no-ci'], {}, true, false, true],
    ['--debug', ['--debug'], {}, true, false, false],
    ['--no-interactive', ['--no-interactive'], {}, true, false, false],
  ])('%s', async (_, argv, variables, isTTY, fromCI, interactive) => {
    const { options } = await resolveThroughRun({
      argv,
      variables: { ...inTerminal(isTTY), ...variables },
      // A chromatic script, so an interactive run doesn't offer to add one.
      scripts: { 'build-storybook': 'sb build', chromatic: 'chromatic' },
    });
    expect({ fromCI: options?.fromCI, interactive: options?.interactive }).toEqual({
      fromCI,
      interactive,
    });
  });

  it('never asks questions under the test runner', async () => {
    restores.push(setTTY(process.stdout, true));
    const { options } = await resolveThroughRun({
      variables: { CHROMATIC_PROJECT_TOKEN: 'chpt_env' },
    });
    expect(options?.interactive).toBe(false);
  });
});

// A git repository with two commits, or one, as getCommitAndBranch reads it.
const repository = (commits: 1 | 2 = 2) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'option-pins-'));
  restores.push(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...arguments_: string[]) =>
    execFileSync('git', [...FIXTURE_GIT, ...arguments_], { cwd, timeout: 10_000 });
  git('init', '-q', '-b', 'main');
  // In CI, a repository with one commit stops the build.
  git('commit', '-q', '--allow-empty', '-m', 'one');
  if (commits === 2) git('commit', '-q', '--allow-empty', '-m', 'two');
  const log = new TestLogger();
  return { log, repository: openRepository({ log, timeout: GitTimeout.default(), cwd }) };
};

describe('the fromCI gitInfo sends the index, which also decides the one-commit check', () => {
  it.each<[string, boolean | undefined, Record<string, string>, boolean]>([
    ['nothing set', undefined, {}, false],
    ['fromCI', true, {}, true],
    ['CI set and fromCI false, as --no-ci leaves it', false, CI, false],
    // A provider env-ci finds by its own variables, without the CI variable.
    ['a Jenkins job, fromCI false', false, { JENKINS_URL: 'https://ci.example.com/' }, true],
    // env-ci finds Woodpecker by the CI variable itself, so --no-ci wins there too.
    ['a Woodpecker job, fromCI false', false, { CI: 'woodpecker' }, false],
    ['GITHUB_REPOSITORY set', false, { GITHUB_REPOSITORY: 'my-org/my-app' }, true],
    ["Netlify's REPOSITORY_URL set", false, { REPOSITORY_URL: 'https://example.com' }, true],
  ])('%s', async (_, ci, variables, fromCI) => {
    // env-ci reads dozens of CI providers' variables, so hide all of the host's but what git needs.
    for (const name of Object.keys(process.env)) {
      if (!['PATH', 'HOME', 'TMPDIR'].includes(name)) vi.stubEnv(name, undefined);
    }
    for (const [name, value] of Object.entries(variables)) vi.stubEnv(name, value);
    const result = await getCommitAndBranch(repository(), { ci });
    expect(result.fromCI).toBe(fromCI);
    // The same value decides whether a repository with one commit stops the build.
    const oneCommit = getCommitAndBranch(repository(1), { ci });
    await (fromCI
      ? expect(oneCommit).rejects.toThrow('Found only one commit')
      : expect(oneCommit).resolves.toMatchObject({ fromCI: false }));
  });
});

describe('isCI in build-failure analytics', () => {
  it.each<[string, Record<string, string>, boolean, boolean]>([
    ['nothing set', {}, false, false],
    ['--no-ci with CI set', CI, false, false],
    ['--ci without CI', {}, true, true],
  ])('%s', async (_, variables, fromCI, isCI) => {
    vi.stubEnv('CI', '');
    for (const [name, value] of Object.entries(variables)) vi.stubEnv(name, value);
    const trackEvent = vi.fn();
    const deps = {
      options: { fromCI },
      env: { STORYBOOK_BUILD_TIMEOUT: 60_000 },
      log: new TestLogger(),
      pkg: { version: '1.0.0' },
      analytics: { trackEvent },
    } as any;
    await expect(buildStorybook(deps, { buildCommand: 'false', git: {} } as any)).rejects.toThrow();
    expect(trackEvent.mock.calls[0][1]).toMatchObject({ isCI });
  });
});

// Unlike the build, doctor and init need both stdin and stdout to be a terminal.
type Terminal = [stdin: boolean, stdout: boolean];
const BOTH: Terminal = [true, true];

describe('whether doctor may ask', () => {
  it.each<[string, string[], Record<string, string>, Terminal, boolean]>([
    ['nothing set, in a terminal', [], {}, BOTH, true],
    ['without a terminal', [], {}, [false, false], false],
    ['with only stdin a terminal', [], {}, [true, false], false],
    ['with only stdout a terminal', [], {}, [false, true], false],
    ['CI set', [], CI, BOTH, false],
    ['--ci', ['--ci'], {}, BOTH, false],
    ['--no-ci with CI set', ['--no-ci'], CI, BOTH, false],
    ['--yes', ['--yes'], {}, BOTH, false],
    ['--debug', ['--debug'], {}, BOTH, false],
    ['--no-interactive', ['--no-interactive'], {}, BOTH, false],
  ])('%s', (_, argv, variables, [stdin, stdout], asks) => {
    // Outside the test runner, where a build may ask.
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CI', '');
    for (const [name, value] of Object.entries(variables)) vi.stubEnv(name, value);
    restores.push(setTTY(process.stdin, stdin), setTTY(process.stdout, stdout));
    const yes = argv.includes('--yes');
    const { flags } = parseMainCommand(
      addMainOptions(new Command()),
      argv.filter((argument) => argument !== '--yes')
    );
    expect(doctorCanAsk(flags, yes)).toBe(asks);
  });

  it('never asks under the test runner', () => {
    vi.stubEnv('CI', '');
    restores.push(setTTY(process.stdin, true), setTTY(process.stdout, true));
    const { flags } = parseMainCommand(addMainOptions(new Command()), []);
    expect(doctorCanAsk(flags)).toBe(false);
  });
});

describe('whether init may ask', () => {
  it.each<[string, Parameters<typeof canAsk>[0], Record<string, string>, Terminal, boolean]>([
    ['nothing set, in a terminal', {}, {}, BOTH, true],
    ['without a terminal', {}, {}, [false, false], false],
    ['with only stdin a terminal', {}, {}, [true, false], false],
    ['with only stdout a terminal', {}, {}, [false, true], false],
    ['CI set', {}, CI, BOTH, false],
    ['--yes', { yes: true }, {}, BOTH, false],
  ])('%s', (_, flags, variables, [stdin, stdout], asks) => {
    vi.stubEnv('CI', '');
    for (const [name, value] of Object.entries(variables)) vi.stubEnv(name, value);
    restores.push(setTTY(process.stdin, stdin), setTTY(process.stdout, stdout));
    expect(canAsk(flags)).toBe(asks);
  });
});
