/**
 * The options a build resolves from each key of `chromatic.config.json`, through `run()` as
 * `chromatic` calls it, and which wins when a flag or the environment disagrees with the file.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import { getConfiguration } from '../../lib/getConfiguration';
import { DISAGREEMENTS } from './disagreements';
import { CLI_DEFAULTS, resolveThroughRun } from './runOptions';

vi.mock('../../renderer/steps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../renderer/steps')>()),
  runSteps: vi.fn(),
}));
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

const variables = { CHROMATIC_PROJECT_TOKEN: 'chpt_env' };
const DEFAULTS = { ...CLI_DEFAULTS, configFile: 'chromatic.config.json', originalArgv: [] };
const DIAGNOSTICS = 'chromatic-diagnostics.json';
const LOG = 'chromatic.log';
const E2E_LOG = { storybookLogFile: 'build-archive.log' };

const fromConfig = async (config: Record<string, unknown>, argv: string[] = []) => {
  const { options, errors } = await resolveThroughRun({ argv, config, variables });
  expect(errors).toEqual([]);
  return options;
};

const read = async (text: string) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'option-pins-'));
  const file = path.join(directory, 'c.json');
  writeFileSync(file, text);
  try {
    return await getConfiguration(file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

describe('getConfiguration', () => {
  it('returns only the keys the file sets, with no defaults', async () => {
    expect(await read('{}')).toEqual({ configFile: expect.stringMatching(/c\.json$/) });
  });

  it('keeps gitTimeout in seconds', async () => {
    expect(await read('{ "gitTimeout": 30 }')).toMatchObject({ gitTimeout: 30 });
  });

  it('refuses a key it does not know, naming the one it was likely meant to be', async () => {
    await expect(read('{ "onlychanged": true }')).rejects.toThrow(/onlyChanged/);
  });
});

describe('config file keys', () => {
  it.each<[Record<string, unknown>, Record<string, unknown>]>([
    [{ $schema: 'https://example.com/s.json' }, { $schema: 'https://example.com/s.json' }],
    [{ projectId: 'Project:1' }, { projectId: 'Project:1' }],
    [{ onlyChanged: true }, { onlyChanged: true }],
    [{ onlyChanged: 'ma*' }, { onlyChanged: 'ma*' }],
    [{ onlyChanged: false }, { onlyChanged: false }],
    [{ onlyStoryFiles: ['a.stories.tsx'] }, { onlyStoryFiles: ['a.stories.tsx'] }],
    [{ onlyStoryNames: ['Path/Story'] }, { onlyStoryNames: ['Path/Story'] }],
    [{ traceChanged: 'expanded' }, { traceChanged: 'expanded' }],
    [{ untraced: ['package.json'] }, { untraced: ['package.json'] }],
    [{ externals: ['a.css'] }, { externals: ['a.css'] }],
    [
      { debug: true },
      {
        debug: true,
        diagnosticsFile: DIAGNOSTICS,
        persistLogFile: true,
        persistDiagnosticsFile: true,
      },
    ],
    [{ diagnosticsFile: true }, { diagnosticsFile: DIAGNOSTICS, persistDiagnosticsFile: true }],
    [{ diagnosticsFile: 'd.json' }, { diagnosticsFile: 'd.json', persistDiagnosticsFile: true }],
    [{ diagnosticsFile: false }, { diagnosticsFile: false }],
    [{ fileHashing: true }, {}],
    [{ fileHashing: false }, { fileHashing: false }],
    [{ junitReport: true }, { junitReport: 'chromatic-build-{buildNumber}.xml' }],
    [{ junitReport: 'r.xml' }, { junitReport: 'r.xml' }],
    [{ junitReport: false }, { junitReport: false }],
    [{ zip: true }, { zip: true }],
    [{ autoAcceptChanges: 'ma*' }, { autoAcceptChanges: 'ma*' }],
    [{ exitZeroOnChanges: true }, { exitZeroOnChanges: true }],
    [{ exitOnceUploaded: 'ma*' }, { exitOnceUploaded: 'ma*' }],
    // "true" and "false" are booleans, not branch globs.
    [{ onlyChanged: 'false' }, { onlyChanged: false }],
    [{ autoAcceptChanges: 'true' }, { autoAcceptChanges: true }],
    [{ exitZeroOnChanges: 'false' }, { exitZeroOnChanges: false }],
    [{ exitOnceUploaded: 'true' }, { exitOnceUploaded: true }],
    [{ skip: 'true' }, { skip: true }],
    [{ ignoreLastBuildOnBranch: 'feat' }, { ignoreLastBuildOnBranch: 'feat' }],
    // Seconds in the file, milliseconds in the options.
    [{ gitTimeout: 30 }, { gitTimeout: 30_000 }],
    [{ buildScriptName: 'build:sb' }, { buildScriptName: 'build:sb' }],
    [
      { buildCommand: 'nx sb', outputDir: 'out' },
      { buildCommand: 'nx sb', outputDir: 'out', buildScriptName: undefined },
    ],
    // E2E builds log to their own file, as the flags do, unless the file names one.
    [{ playwright: true }, { playwright: true, buildScriptName: undefined, ...E2E_LOG }],
    [{ cypress: true }, { cypress: true, buildScriptName: undefined, ...E2E_LOG }],
    [{ vitest: true }, { vitest: true, buildScriptName: undefined, ...E2E_LOG }],
    [
      { playwright: true, storybookLogFile: 'sb.log' },
      { playwright: true, buildScriptName: undefined, storybookLogFile: 'sb.log' },
    ],
    [{ outputDir: 'out' }, { outputDir: 'out' }],
    [{ skip: true }, { skip: true }],
    [{ skipUpdateCheck: true }, { skipUpdateCheck: true }],
    [{ storybookBuildDir: 'sb' }, { storybookBuildDir: 'sb', buildScriptName: undefined }],
    [{ storybookBaseDir: 'packages/ui' }, { storybookBaseDir: 'packages/ui' }],
    [{ storybookConfigDir: 'sb' }, { storybookConfigDir: 'sb' }],
    [{ storybookLogFile: 'sb.log' }, { storybookLogFile: 'sb.log' }],
    [{ storybookLogFile: true }, {}],
    [{ storybookLogFile: false }, { storybookLogFile: false }],
    [{ logFile: 'my.log' }, { logFile: 'my.log', persistLogFile: true }],
    [{ logFile: true }, { logFile: LOG, persistLogFile: true }],
    [{ logFile: false }, { logFile: false }],
    [{ uploadMetadata: true }, { uploadMetadata: true, diagnosticsFile: DIAGNOSTICS }],
    [{ reactNative: { iosBuildCommand: 'x' } }, { reactNative: { iosBuildCommand: 'x' } }],
  ])('%j', async (config, changed) => {
    expect(await fromConfig(config)).toEqual({ ...DEFAULTS, ...changed });
  });
});

describe('which file', () => {
  it.each(['chromatic.config.jsonc', 'chromatic.config.json5'])('reads %s', async (configName) => {
    const { options } = await resolveThroughRun({ config: { zip: true }, configName, variables });
    expect(options).toMatchObject({ zip: true, configFile: configName });
  });

  it.each([
    ['chromatic.config.json', 'chromatic.config.jsonc'],
    ['chromatic.config.json', 'chromatic.config.json5'],
    ['chromatic.config.jsonc', 'chromatic.config.json5'],
  ])('reads %s over %s', async (configName, other) => {
    const { options } = await resolveThroughRun({
      config: { buildScriptName: 'read' },
      configName,
      files: { [other]: '{ "buildScriptName": "ignored" }' },
      variables,
    });
    expect(options).toMatchObject({ buildScriptName: 'read', configFile: configName });
  });

  it('reads --config-file over chromatic.config.json', async () => {
    const { options } = await resolveThroughRun({
      argv: ['--config-file', 'other.json'],
      config: { buildScriptName: 'read' },
      configName: 'other.json',
      files: { 'chromatic.config.json': '{ "buildScriptName": "ignored" }' },
      variables,
    });
    expect(options).toMatchObject({ buildScriptName: 'read', configFile: 'other.json' });
  });

  it('stops with exit 254 when --config-file names a missing file', async () => {
    const { options, exitCode } = await resolveThroughRun({
      argv: ['--config-file', 'missing.json'],
      variables,
    });
    expect(options).toBeUndefined();
    expect(exitCode).toBe(254);
  });
});

describe('a flag beats the config file', () => {
  it.each(DISAGREEMENTS.map((row) => [row.key, row] as const))('%s', async (key, row) => {
    const [argv, value] = row.flag;
    const options = await fromConfig({ [key]: row.config, ...row.with }, argv);
    expect(options?.[key]).toEqual(value);
  });

  it.each<[string[], Record<string, unknown>, Record<string, unknown>]>([
    [['--no-only-changed'], { onlyChanged: true }, { onlyChanged: false }],
    [['--no-log-file'], { logFile: 'config.log' }, { logFile: false }],
  ])('%j over %j', async (argv, config, expected) => {
    expect(await fromConfig(config, argv)).toMatchObject(expected);
  });
});

describe('the project token', () => {
  it.each<[string, Parameters<typeof resolveThroughRun>[0], string]>([
    [
      'the flag over the file and the variable',
      { argv: ['-t', 'f'], config: { projectToken: 'c' }, variables },
      'f',
    ],
    ['the file over the variable', { config: { projectToken: 'c' }, variables }, 'c'],
    ['the variable alone', { variables }, 'chpt_env'],
  ])('%s', async (_, surfaces, token) => {
    const { options } = await resolveThroughRun(surfaces);
    expect(options?.projectToken).toBe(token);
  });

  it('stops with exit 254 when none is set', async () => {
    const { options, exitCode } = await resolveThroughRun({});
    expect(options).toBeUndefined();
    expect(exitCode).toBe(254);
  });
});
