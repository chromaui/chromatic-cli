/**
 * Which surfaces each option is set from today: a CLI flag, a `chromatic.config.json` key, a
 * GitHub Action input, or only `run({ options })`. The table names every field of `Options` (the
 * type check fails otherwise) and its config keys must equal `Configuration`'s; the tests check its
 * flags and inputs against the real parser, `action.yml` and the inputs the Action reads. Those
 * surfaces are generated from the option rows since registry 5e-1 and 5e-2, so this table is the
 * record of today's surfaces they're checked against, with the differences listed at the end.
 */
import { Command } from 'commander';
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import type { Configuration, Options } from '../../types';
import { addMainOptions, readActionInputs } from '..';

interface Surface {
  /** The parser's names for the flags that set it, such as `ci` for --ci and --no-ci. */
  flags?: string[];
  /** It's a key of the config file. */
  config?: true;
  /** The Action input that sets it. */
  action?: string;
}

const all = (name: string) => ({ flags: [name], config: true as const, action: name });

// An empty surface means only run({ options }) sets it, or the run works it out.
const SURFACES = {
  $schema: { config: true },
  projectId: { config: true },
  projectToken: all('projectToken'),
  userToken: {},
  configFile: { flags: ['configFile'], action: 'configFile' },
  gitTimeout: { config: true },
  reactNative: { config: true },

  buildScriptName: all('buildScriptName'),
  buildCommand: all('buildCommand'),
  outputDir: all('outputDir'),
  storybookBuildDir: all('storybookBuildDir'),
  playwright: all('playwright'),
  cypress: all('cypress'),
  vitest: all('vitest'),

  onlyChanged: all('onlyChanged'),
  // --no-only-changed <branch>, held in a hidden option until parsing ends.
  noOnlyChanged: { flags: ['onlyChangedOff'] },
  externals: all('externals'),
  untraced: all('untraced'),
  storybookBaseDir: all('storybookBaseDir'),
  storybookConfigDir: all('storybookConfigDir'),
  traceChanged: all('traceChanged'),

  autoAcceptChanges: all('autoAcceptChanges'),
  exitZeroOnChanges: all('exitZeroOnChanges'),
  exitOnceUploaded: all('exitOnceUploaded'),
  skip: all('skip'),
  fromCI: { flags: ['ci'] },
  branchName: { flags: ['branchName'], action: 'branchName' },
  repositorySlug: { flags: ['repositorySlug'], action: 'repositorySlug' },
  ownerName: { flags: ['branchName', 'repositorySlug'] },
  patchHeadRef: { flags: ['patchBuild'] },
  patchBaseRef: { flags: ['patchBuild'] },
  ignoreLastBuildOnBranch: all('ignoreLastBuildOnBranch'),
  forceRebuild: { flags: ['forceRebuild'], action: 'forceRebuild' },

  onlyStoryFiles: all('onlyStoryFiles'),
  onlyStoryNames: all('onlyStoryNames'),
  list: { flags: ['list'] },

  zip: all('zip'),
  fileHashing: all('fileHashing'),
  uploadMetadata: all('uploadMetadata'),
  skipUpdateCheck: all('skipUpdateCheck'),

  dryRun: { flags: ['dryRun'], action: 'dryRun' },
  debug: all('debug'),
  // The flag and input set the logger's level and prefix; only run({ options }) sets these.
  logLevel: { flags: ['logLevel'], action: 'logLevel' },
  logPrefix: { flags: ['logPrefix'], action: 'logPrefix' },
  logFile: all('logFile'),
  persistLogFile: {},
  diagnosticsFile: all('diagnosticsFile'),
  persistDiagnosticsFile: {},
  storybookLogFile: all('storybookLogFile'),
  junitReport: all('junitReport'),
  interactive: { flags: ['interactive'] },

  inAction: {},
  isLocalBuild: {},
  originalArgv: {},
  url: {},
  experimental_onTaskStart: {},
  experimental_onTaskError: {},
  experimental_onTaskProgress: {},
  experimental_onTaskComplete: {},
  experimental_abortSignal: {},
  log: {},
  sessionId: {},
  env: {},
} satisfies { [K in keyof Options]-?: Surface };

type Name = keyof typeof SURFACES;
type ConfigKey = { [K in Name]: (typeof SURFACES)[K] extends { config: true } ? K : never }[Name];
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
// Fails to compile when the config file's keys and the table's disagree.
const configKeysMatch: Same<ConfigKey, keyof Configuration> = true;

const rows = Object.entries(SURFACES) as [Name, Surface][];
const sorted = (names: Iterable<string>) => [...new Set(names)].sort();

const parserFlags = () =>
  sorted(addMainOptions(new Command()).options.map((option) => option.attributeName()));

const declaredInputs = () => {
  const yml = readFileSync(path.join(import.meta.dirname, '../../../action.yml'), 'utf8');
  const inputs = yml.slice(yml.indexOf('\ninputs:\n'), yml.indexOf('\noutputs:\n'));
  return sorted([...inputs.matchAll(/^ {2}(\w+):$/gm)].map(([, name]) => name));
};

// The inputs readActionInputs asks for, and those action-src/main.ts reads itself.
const readInputs = () => {
  const asked: string[] = [];
  readActionInputs((name) => {
    asked.push(name);
    return '';
  });
  const main = readFileSync(path.join(import.meta.dirname, '../../../action-src/main.ts'), 'utf8');
  const own = [...main.matchAll(/get(?:Multiline)?Input\('(\w+)'\)/g)].map(([, name]) => name);
  return sorted([...asked, ...own]);
};

// Action inputs that set where and on what the Action runs, not an option.
const ACTION_ONLY = ['chromaticSha', 'workingDir'];

describe('surfaces agree with the table', () => {
  it('the config keys match Configuration', () => {
    expect(configKeysMatch).toBe(true);
  });

  it("the parser's flags", () => {
    expect(parserFlags()).toEqual(sorted(rows.flatMap(([, surface]) => surface.flags ?? [])));
  });

  it("action.yml's inputs", () => {
    const inputs = rows.flatMap(([, surface]) => (surface.action ? [surface.action] : []));
    expect(declaredInputs()).toEqual(sorted([...inputs, ...ACTION_ONLY]));
  });
});

const names = (keep: (surface: Surface) => boolean) =>
  sorted(rows.filter(([, surface]) => keep(surface)).map(([name]) => name));

describe("today's differences", () => {
  it('action-src/main.ts reads workingDirectory, which action.yml does not declare', () => {
    expect(readInputs()).toEqual(sorted([...declaredInputs(), 'workingDirectory']));
  });

  it('config keys with no flag', () => {
    expect(names((s) => !!s.config && !s.flags)).toEqual([
      '$schema',
      'gitTimeout',
      'projectId',
      'reactNative',
    ]);
  });

  it('flags with no config key', () => {
    expect(names((s) => !!s.flags && !s.config)).toEqual([
      'branchName',
      'configFile',
      'dryRun',
      'forceRebuild',
      'fromCI',
      'interactive',
      'list',
      'logLevel',
      'logPrefix',
      'noOnlyChanged',
      'ownerName',
      'patchBaseRef',
      'patchHeadRef',
      'repositorySlug',
    ]);
  });

  it('flags with no Action input', () => {
    expect(names((s) => !!s.flags && !s.action)).toEqual([
      'fromCI',
      'interactive',
      'list',
      'noOnlyChanged',
      'ownerName',
      'patchBaseRef',
      'patchHeadRef',
    ]);
  });

  it('options only run({ options }) sets, or the run works out', () => {
    expect(names((s) => !s.flags && !s.config && !s.action)).toEqual([
      'env',
      'experimental_abortSignal',
      'experimental_onTaskComplete',
      'experimental_onTaskError',
      'experimental_onTaskProgress',
      'experimental_onTaskStart',
      'inAction',
      'isLocalBuild',
      'log',
      'originalArgv',
      'persistDiagnosticsFile',
      'persistLogFile',
      'sessionId',
      'url',
      'userToken',
    ]);
  });
});
