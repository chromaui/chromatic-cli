import type { Options } from '../../types';

/**
 * One option set to a different value on each surface, so a test can tell which surface won.
 * Every option with both a flag and a config file key has a row, and each has an Action input.
 */
export interface Disagreement {
  key: keyof Options;
  /** The arguments that set it, and the value they resolve to. */
  flag: [argv: string[], value: unknown];
  /** The value in the config file, which the options carry as is. */
  config: unknown;
  /** The Action input's text, and the value it resolves to. */
  input: [text: string, value: unknown];
  /** The value `run({ options })` passes, different from the flag's. */
  option: unknown;
  /** Config file keys the option needs alongside it, such as --build-command's output dir. */
  with?: Record<string, unknown>;
}

const strings = (key: keyof Options, flag: string): Disagreement => ({
  key,
  flag: [[flag, 'flag'], 'flag'],
  config: 'config',
  input: ['input', 'input'],
  option: 'option',
});

const globs = (key: keyof Options, flag: string): Disagreement => ({
  key,
  flag: [[flag, 'flag/*'], 'flag/*'],
  config: 'config/*',
  input: ['input/*', 'input/*'],
  option: 'option/*',
});

const lists = (
  key: keyof Options,
  flag: string,
  name: (surface: string) => string
): Disagreement => ({
  key,
  flag: [[flag, name('flag')], [name('flag')]],
  config: [name('config')],
  input: [name('input'), [name('input')]],
  option: [name('option')],
});

// A flag that can only turn the option on, against a config file that turns it off.
const on = (key: keyof Options, flag: string): Disagreement => ({
  key,
  flag: [[flag], true],
  config: false,
  input: ['true', true],
  option: false,
});

// A --no- flag, against a config file that turns the option on.
const off = (key: keyof Options, flag: string): Disagreement => ({
  key,
  flag: [[flag], false],
  config: true,
  input: ['false', false],
  option: true,
});

const files = (key: keyof Options, flag: string, extension: string): Disagreement => ({
  key,
  flag: [[flag, `flag${extension}`], `flag${extension}`],
  config: `config${extension}`,
  input: [`input${extension}`, `input${extension}`],
  option: `option${extension}`,
});

export const DISAGREEMENTS: Disagreement[] = [
  {
    key: 'projectToken',
    flag: [['-t', 'chpt_flag'], 'chpt_flag'],
    config: 'chpt_config',
    input: ['chpt_input', 'chpt_input'],
    option: 'chpt_option',
  },
  strings('buildScriptName', '--build-script-name'),
  { ...strings('buildCommand', '--build-command'), with: { outputDir: 'out' } },
  strings('outputDir', '--output-dir'),
  strings('storybookBuildDir', '--storybook-build-dir'),
  on('playwright', '--playwright'),
  on('cypress', '--cypress'),
  on('vitest', '--vitest'),
  globs('onlyChanged', '--only-changed'),
  lists('externals', '--externals', (surface) => `${surface}.css`),
  lists('untraced', '--untraced', (surface) => `${surface}.json`),
  strings('storybookBaseDir', '--storybook-base-dir'),
  strings('storybookConfigDir', '--storybook-config-dir'),
  {
    key: 'traceChanged',
    flag: [['--trace-changed', 'expanded'], 'expanded'],
    config: true,
    input: ['expanded', 'expanded'],
    option: false,
  },
  globs('autoAcceptChanges', '--auto-accept-changes'),
  globs('exitZeroOnChanges', '--exit-zero-on-changes'),
  globs('exitOnceUploaded', '--exit-once-uploaded'),
  { ...globs('skip', '--skip'), option: false },
  globs('ignoreLastBuildOnBranch', '--ignore-last-build-on-branch'),
  lists('onlyStoryFiles', '--only-story-files', (surface) => `${surface}.stories.tsx`),
  lists('onlyStoryNames', '--only-story-names', (surface) => `${surface}/Story`),
  on('zip', '--zip'),
  off('fileHashing', '--no-file-hashing'),
  off('uploadMetadata', '--no-upload-metadata'),
  on('skipUpdateCheck', '--skip-update-check'),
  on('debug', '--debug'),
  files('logFile', '--log-file', '.log'),
  files('diagnosticsFile', '--diagnostics-file', '.json'),
  files('storybookLogFile', '--storybook-log-file', '.log'),
  files('junitReport', '--junit-report', '.xml'),
];
