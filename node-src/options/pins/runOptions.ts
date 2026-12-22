import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { stripVTControlCharacters } from 'util';
import { expect, vi } from 'vitest';

import { isFile } from '../../lib/pathKind';
import type { Context, Flags, Options } from '../../types';

/**
 * What a run resolved before its first step: the options and the context the steps would start
 * with, or none when option handling stopped it, with the exit code and what it printed.
 */
export interface Resolved {
  options?: Options;
  ctx?: Context;
  /** The `CHROMATIC_*` variables set when the steps would start, such as the Action's commit. */
  variables: Record<string, string | undefined>;
  exitCode?: number;
  errors: string[];
  /** Every other line printed to the console. */
  output: string[];
}

/** A project for a run to start in, as a user has it. */
export interface Project {
  /** The contents of the config file, or none. */
  config?: Record<string, unknown>;
  /** The config file's name. Defaults to `chromatic.config.json`. */
  configName?: string;
  /** More files to write, by name, such as a second config file. */
  files?: Record<string, string>;
  /** Variables set for the run, such as `CI` or `CHROMATIC_PROJECT_TOKEN`. */
  variables?: Record<string, string>;
  /** The project's package.json scripts. */
  scripts?: Record<string, string>;
  /** Changes the directory before the run, such as making it a git repository. */
  prepare?: (directory: string) => void;
}

/**
 * What a build resolves with nothing set, in a project with a `build-storybook` script and
 * `CHROMATIC_PROJECT_TOKEN=chpt_env`.
 */
export const CLI_DEFAULTS = {
  autoAcceptChanges: false,
  branchName: '',
  buildScriptName: 'build-storybook',
  debug: false,
  dryRun: false,
  exitOnceUploaded: false,
  exitZeroOnChanges: false,
  fileHashing: true,
  fromCI: false,
  inAction: false,
  interactive: false,
  isLocalBuild: false,
  logFile: 'chromatic.log',
  persistDiagnosticsFile: false,
  persistLogFile: false,
  projectToken: 'chpt_env',
  storybookLogFile: 'build-storybook.log',
};

// Variables a run reads, cleared so a CI job running these tests sees what a laptop sees.
const CLEARED = [
  'CI',
  'CHROMATIC_PROJECT_TOKEN',
  'CHROMATIC_TURBOSNAP_DISABLE_HASHES',
  'CHROMATIC_SHA',
  'CHROMATIC_BRANCH',
  'CHROMATIC_SLUG',
  'CHROMATIC_ACTION',
  'CHROMATIC_PULL_REQUEST_SHA',
  'GITHUB_ACTIONS',
  'GITHUB_EVENT_NAME',
  'GITHUB_REPOSITORY',
  'GITHUB_REF',
  'GITHUB_HEAD_REF',
  'GITHUB_BASE_REF',
  'GITHUB_SHA',
];

// Keeps what the CLI's logger prints, instead of printing it.
function captureConsole() {
  const errors: string[] = [];
  const output: string[] = [];
  const spies = [
    ...(['log', 'info', 'warn', 'debug'] as const).map((type) =>
      vi.spyOn(console, type).mockImplementation((...messages) => {
        output.push(stripVTControlCharacters(messages.join(' ')));
      })
    ),
    vi.spyOn(console, 'error').mockImplementation((...messages) => {
      errors.push(stripVTControlCharacters(messages.join(' ')));
    }),
  ];
  return {
    errors,
    output,
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

// Writes the project's files to a new directory.
function writeProject(project: Project) {
  const { config, configName = 'chromatic.config.json', files = {}, scripts, prepare } = project;
  const directory = mkdtempSync(path.join(tmpdir(), 'option-pins-'));
  const packageJson = { name: 'my-app', scripts: scripts ?? { 'build-storybook': 'sb build' } };
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify(packageJson));
  if (config) writeFileSync(path.join(directory, configName), JSON.stringify(config));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(directory, name), text);
  prepare?.(directory);
  return directory;
}

/**
 * Makes a project directory, sets the run's variables, and loads the CLI fresh, since
 * getEnvironment reads variables when it loads. The calling test file must mock `renderer/steps`
 * so `runSteps` is a `vi.fn()`, and `lib/checkForUpdates`. No build step runs then, but `runAll`'s
 * own work after the steps does, such as writing diagnostics and removing the log file.
 *
 * @param project The project and variables.
 *
 * @returns The directory, the freshly loaded `run`, what the steps would have started with, what
 * the run printed, and a cleanup that removes the directory and restores the process.
 */
export async function makeProject(project: Project = {}) {
  const directory = writeProject(project);
  for (const name of CLEARED) vi.stubEnv(name, '');
  for (const [name, value] of Object.entries(project.variables ?? {})) vi.stubEnv(name, value);
  // The CLI's logger adds a rejection listener each time it loads.
  const listeners = new Set(process.listeners('unhandledRejection'));
  vi.resetModules();
  const { run } = await import('../../index');
  const { runSteps } = await import('../../renderer/steps');
  const seen: { ctx?: Context; variables: Record<string, string | undefined> } = { variables: {} };
  vi.mocked(runSteps).mockImplementation(async (ctx) => {
    seen.ctx = ctx;
    // The CLI's logger opens its file a few callbacks after the run sets it, which a build's steps
    // outlast. Wait for it, so it opens in the project rather than wherever the test is by then.
    const { logFile } = ctx.options;
    if (logFile && !vi.isMockFunction(ctx.log.setLogFile)) {
      await vi.waitFor(() => expect(isFile(path.resolve(logFile))).toBe(true));
    }
    seen.variables = Object.fromEntries(
      Object.entries(process.env).filter(([name, value]) => name.startsWith('CHROMATIC_') && value)
    );
  });

  const { errors, output, restore } = captureConsole();
  const cleanup = () => {
    rmSync(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
    restore();
    for (const listener of process.listeners('unhandledRejection')) {
      if (!listeners.has(listener)) process.removeListener('unhandledRejection', listener);
    }
  };
  return { directory, run, seen, errors, output, cleanup };
}

/**
 * Runs `run()` from `chromatic/node` in a fresh project and returns the options it resolved before
 * its first step, as the CLI (argv), the Action (flags) or a Node API caller (options) starts it.
 *
 * @param input What the user set: the run's arguments, plus the project.
 * @param input.argv What the CLI passes `run()`.
 * @param input.flags What the Action passes `run()` in place of argv.
 * @param input.options What a Node API caller, such as the Visual Tests addon, passes `run()`.
 *
 * @returns The options and context, or the exit code and errors when option handling stopped it.
 */
export async function resolveThroughRun(
  input: Project & { argv?: string[]; flags?: Flags; options?: Partial<Options> } = {}
): Promise<Resolved> {
  const { argv, flags, options, ...project } = input;
  const { directory, run, seen, errors, output, cleanup } = await makeProject(project);
  const previous = process.cwd();
  process.chdir(directory);
  try {
    const { code } = await run({ argv, flags, options });
    const { ctx, variables } = seen;
    return { options: ctx?.options, ctx, variables, exitCode: code, errors, output };
  } finally {
    process.chdir(previous);
    cleanup();
  }
}
