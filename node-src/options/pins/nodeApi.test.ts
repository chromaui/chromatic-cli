/**
 * The options a build resolves from `run({ options })` and `run({ flags })`, as Node API callers
 * such as the Visual Tests addon call it, and how they combine with flags and the config file.
 */
import { describe, expect, it, vi } from 'vitest';

import getEnvironment from '../../lib/getEnvironment';
import TestLogger from '../../lib/testLogger';
import type { Options } from '../../types';
import { DISAGREEMENTS } from './disagreements';
import { CLI_DEFAULTS, resolveThroughRun } from './runOptions';

vi.mock('../../renderer/steps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../renderer/steps')>()),
  runSteps: vi.fn(),
}));
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

const variables = { CHROMATIC_PROJECT_TOKEN: 'chpt_env' };
const DEFAULTS = { ...CLI_DEFAULTS, originalArgv: [] };

// Options that have no flag and config key pair in DISAGREEMENTS, each with the flag or config key
// that sets it otherwise, if any, set to another value.
const KEPT: [keyof Options, unknown, string[], Record<string, unknown>][] = [
  ['noOnlyChanged', 'option/*', ['--no-only-changed', 'flag/*'], {}],
  ['forceRebuild', 'option/*', ['--force-rebuild', 'flag/*'], {}],
  ['fromCI', false, ['--ci'], {}],
  ['branchName', 'option', ['--branch-name', 'flag'], {}],
  ['ownerName', 'option', ['--branch-name', 'flag:branch'], {}],
  ['repositorySlug', 'option/repo', ['--repository-slug', 'flag/repo'], {}],
  ['patchHeadRef', 'option', ['--patch-build', 'head...base'], {}],
  ['patchBaseRef', 'option', ['--patch-build', 'head...base'], {}],
  ['list', false, ['--list'], {}],
  ['dryRun', false, ['--dry-run'], {}],
  ['originalArgv', ['option'], ['--zip'], {}],
  ['projectId', 'Project:option', [], { projectId: 'Project:config' }],
  // Milliseconds, as given; only the config file's seconds are converted.
  ['gitTimeout', 5000, [], { gitTimeout: 30 }],
  ['reactNative', { iosBuildCommand: 'option' }, [], { reactNative: { iosBuildCommand: 'c' } }],
  ['$schema', 'option.json', [], { $schema: 'config.json' }],
  ['isLocalBuild', true, [], {}],
  ['inAction', true, [], {}],
  ['url', 'https://example.com', [], {}],
  ['sessionId', 'session', [], {}],
  ['userToken', 'user', [], {}],
];

describe('run({ options }) beats flags and the config file', () => {
  it.each(DISAGREEMENTS.map((row) => [row.key, row] as const))('%s', async (key, row) => {
    const { options } = await resolveThroughRun({
      argv: row.flag[0],
      config: { [key]: row.config, ...row.with },
      options: { [key]: row.option },
      variables,
    });
    expect(options?.[key]).toEqual(row.option);
  });

  // An on/off row's option matches its config file, so it can't tell those two apart; this does.
  it.each(
    DISAGREEMENTS.filter((row) => row.option === row.config).map((row) => [row.key, row] as const)
  )('%s over a config file that sets the other value, with no flag', async (key, row) => {
    const { options } = await resolveThroughRun({
      config: { [key]: row.flag[1], ...row.with },
      options: { [key]: row.option },
      variables,
    });
    expect(options?.[key]).toEqual(row.option);
  });

  it.each(KEPT)('%s', async (key, option, argv, config) => {
    const { options } = await resolveThroughRun({
      argv,
      config,
      options: { [key]: option },
      variables,
    });
    expect(options?.[key]).toEqual(option);
  });
});

describe('run({ options })', () => {
  // Worked out after the options are merged, so a caller can't set them.
  it.each<Record<string, unknown>>([
    { interactive: true },
    { persistLogFile: true, persistDiagnosticsFile: true },
  ])('%j is ignored', async (options) => {
    const { options: resolved } = await resolveThroughRun({ options, variables });
    expect(resolved).toEqual(DEFAULTS);
  });

  // As a flag or the config file reads them, so validation and every reader see the boolean.
  it.each<[Partial<Options>, Partial<Options>]>([
    [{ exitOnceUploaded: 'false', junitReport: 'report.xml' }, { exitOnceUploaded: false }],
    [{ onlyChanged: 'false', onlyStoryFiles: ['Button.stories.tsx'] }, { onlyChanged: false }],
    [{ exitZeroOnChanges: 'true' }, { exitZeroOnChanges: true }],
  ])('reads true and false text in %j as booleans', async (options, expected) => {
    const { options: resolved, errors } = await resolveThroughRun({ options, variables });
    expect(errors).toEqual([]);
    expect(resolved).toMatchObject(expected);
  });

  it('keeps a user token and project ID in place of a project token', async () => {
    const options = { userToken: 'user', projectId: 'Project:1' };
    const { options: resolved, exitCode } = await resolveThroughRun({ options });
    expect(exitCode).toBe(0);
    expect(resolved).toEqual({ ...DEFAULTS, ...options, projectToken: undefined });
  });

  it('passes callbacks, the signal, the logger and the environment through as given', async () => {
    const options = {
      experimental_onTaskStart: vi.fn(),
      experimental_onTaskProgress: vi.fn(),
      experimental_onTaskComplete: vi.fn(),
      experimental_onTaskError: vi.fn(),
      experimental_abortSignal: new AbortController().signal,
      log: new TestLogger(),
      env: { ...getEnvironment(), CHROMATIC_PROJECT_TOKEN: 'chpt_option_env' },
      sessionId: 'session',
    };
    const { options: resolved, ctx } = await resolveThroughRun({ options, variables });
    // The run uses them, not only the options: the token comes from the environment it was given.
    expect(resolved).toEqual({ ...DEFAULTS, ...options, projectToken: 'chpt_option_env' });
    expect(ctx).toMatchObject({ env: options.env, log: options.log, sessionId: 'session' });
  });
});

// The logger and the config file are read before the options are merged, so these pin what the run
// does with each option, not only the value it resolves.
describe('run({ options }) beats flags where the run reads them early', () => {
  it("sets the run's log level from logLevel over --log-level", async () => {
    const { options, ctx, output } = await resolveThroughRun({
      argv: ['--log-level', 'error'],
      options: { logLevel: 'warn' },
      variables,
    });
    expect(options?.logLevel).toBe('warn');
    expect(ctx?.log.getLevel()).toBe('warn');
    expect(output).toEqual([]);
  });

  it('prefixes every message with logPrefix over --log-prefix', async () => {
    const { options, output } = await resolveThroughRun({
      argv: ['--log-prefix', 'flag', '--no-interactive'],
      options: { logPrefix: 'option' },
      variables,
    });
    expect(options?.logPrefix).toBe('option');
    expect(output.length).toBeGreaterThan(0);
    for (const message of output) expect(message).toMatch(/^option /);
  });

  it('reads the config file configFile names over --config-file', async () => {
    const { options: resolved } = await resolveThroughRun({
      argv: ['--config-file', 'flag.json'],
      options: { configFile: 'other.json' },
      config: { zip: true },
      configName: 'other.json',
      files: { 'flag.json': JSON.stringify({ zip: false }) },
      variables,
    });
    expect(resolved).toMatchObject({ zip: true, configFile: 'other.json' });
  });
});

describe('debug from run({ options })', () => {
  it('turns off the files --debug implies when it sets debug: false', async () => {
    const { options: resolved } = await resolveThroughRun({
      argv: ['--debug'],
      options: { debug: false },
      variables,
    });
    expect(resolved).toMatchObject({ persistLogFile: false, diagnosticsFile: undefined });
  });
});

describe('run({ flags })', () => {
  it('resolves the defaults from an empty flags object', async () => {
    const { options } = await resolveThroughRun({ flags: {}, variables });
    expect(options).toEqual(DEFAULTS);
  });

  it('reads flags in place of argv, which only originalArgv keeps', async () => {
    const { options } = await resolveThroughRun({
      argv: ['--zip'],
      flags: { onlyChanged: 'ma*', fileHashing: false },
      variables,
    });
    expect(options).toEqual({
      ...DEFAULTS,
      onlyChanged: 'ma*',
      fileHashing: false,
      originalArgv: ['--zip'],
    });
  });
});
