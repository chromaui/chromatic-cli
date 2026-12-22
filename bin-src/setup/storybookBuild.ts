import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as clack from '@clack/prompts';
import semver from 'semver';
import { parseArgsStringToArgv } from 'string-argv';

import getEnvironment from '../../node-src/lib/getEnvironment';
import { getStorybookProjectRoot } from '../../node-src/lib/getStorybookProjectRoot';
import { ensurePnpRuntime, findPnpFile } from '../../node-src/lib/installedPackages';
import { readInstalledPackage } from '../../node-src/lib/installedPackages/readInstalledVersion';
import { createLogger } from '../../node-src/lib/log';
import { isDirectory, isFile } from '../../node-src/lib/pathKind';
import { runCommand } from '../../node-src/lib/shell/shell';
import { CLI_COLORS as color } from '../../node-src/renderer/engine/clack/colors';
import { findBuildScriptName } from '../../node-src/storybook';
import { getStatsFlag } from '../../node-src/tasks/build/setBuildCommand';
import { SubcommandFailure } from '../subcommandFailure';
import type { Check } from './checks';
import type { DoctorInput } from './doctorInput';
import { answered } from './shared';

/** What doctor runs to build Storybook's stats: Storybook's own binary, from the project. */
export interface StorybookBuildTarget {
  /** Where Storybook builds, and where the binary resolved from: storybookBaseDir when it's set. */
  cwd: string;
  configDirectory: string;
  /** Storybook's CLI entry, a JavaScript file run with this Node. */
  entry: string;
  version: string;
  /**
   * Variables to add to Storybook's environment: the ones the build script sets before `storybook
   * build`, such as `NODE_OPTIONS=…`, with Yarn Plug'n'Play's hooks added to NODE_OPTIONS.
   */
  env: Partial<Record<string, string>>;
}

// Frameworks whose Storybook doesn't build with `storybook build`, or builds no web preview.
const UNBUILDABLE = ['@storybook/angular', '@storybook/react-native'];

const quoteIfNeeded = (value: string) => (/\s/.test(value) ? JSON.stringify(value) : value);

/**
 * The variables a build script sets before its command, such as `NODE_OPTIONS=… storybook build`
 * or `cross-env STORYBOOK_FULL=1 storybook build`, also with assignments on both sides of
 * `cross-env`.
 *
 * @param script The build script.
 *
 * @returns The variables, in the order the script sets them.
 */
function scriptEnvironment(script: string | undefined) {
  const words = parseArgsStringToArgv(script ?? '');
  const variables: Partial<Record<string, string>> = {};
  for (const word of words) {
    // cross-env may come before, after or between the assignments: `A=1 cross-env B=2 storybook`.
    if (word === 'cross-env') continue;
    const match = /^([A-Z_a-z]\w*)=(.*)$/s.exec(word);
    if (!match) break;
    variables[match[1]] = match[2];
  }
  return variables;
}

/**
 * Yarn Plug'n'Play's hooks for NODE_OPTIONS, as `yarn` passes them. Every Node process Storybook
 * starts needs them; passed as arguments to the first one only, the build stalls.
 *
 * @param cwd Where the build runs.
 * @param nodeOptions The NODE_OPTIONS Storybook gets otherwise: the script's, else this process's.
 *
 * @returns The hooks, or undefined when the project doesn't use Plug'n'Play or NODE_OPTIONS
 * already has them, as under `yarn chromatic`.
 */
function pnpHooks(cwd: string, nodeOptions: string | undefined) {
  const pnpFile = findPnpFile(cwd);
  if (!pnpFile || nodeOptions?.includes(pnpFile)) return undefined;
  const loader = pnpFile.replace(/\.cjs$/, '.loader.mjs');
  return [
    `--require ${quoteIfNeeded(pnpFile)}`,
    ...(isFile(loader) ? [`--experimental-loader ${quoteIfNeeded(loader)}`] : []),
  ].join(' ');
}

/**
 * Storybook's CLI entry, resolved from where doctor builds, which in a monorepo may differ from
 * where the config folder is.
 *
 * @param cwd Where the build runs.
 *
 * @returns The entry and version, or undefined when Storybook 7 or later doesn't resolve.
 */
function storybookEntry(cwd: string) {
  const log = createLogger({}, { logLevel: 'silent' });
  const pnp = ensurePnpRuntime(cwd, log);
  if (pnp.status === 'failed' || pnp.status === 'not-allowed') return undefined;
  const storybook = readInstalledPackage(log, cwd, 'storybook');
  if (!storybook || !semver.gte(semver.coerce(storybook.version) ?? '0.0.0', '7.0.0')) {
    return undefined;
  }
  const entry = binEntry(storybook.packageJsonPath);
  return entry ? { entry, version: storybook.version } : undefined;
}

function binEntry(packageJsonPath: string) {
  const { bin } = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  const entry = typeof bin === 'string' ? bin : (bin?.storybook ?? bin?.sb);
  return typeof entry === 'string' ? path.join(path.dirname(packageJsonPath), entry) : undefined;
}

// Whether doctor may try `storybook build` from the config folder it found. A chromatic script's -d
// only says what that script uploads, so it doesn't rule the build out.
function buildsFromSource({ options, packageJson, storybookConfigDirectory }: DoctorInput) {
  const declared = { ...packageJson?.dependencies, ...packageJson?.devDependencies };
  return (
    !options.storybookBuildDir &&
    !options.buildCommand &&
    // eslint-disable-next-line no-restricted-syntax -- Doctor offers the build for whatever is at the config path, and the build reports what's wrong with it.
    existsSync(storybookConfigDirectory) &&
    !UNBUILDABLE.some((name) => name in declared)
  );
}

/**
 * Where doctor can build the project's Storybook itself, without its package manager, script or
 * npm hooks: none of them can then write to the user's own output folder. Only for a project that
 * builds Storybook from source with `storybook build`, from Storybook 7 on.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The target, or undefined when doctor shouldn't build this project.
 */
export function storybookBuildTarget(input: DoctorInput): StorybookBuildTarget | undefined {
  const { options, packageJson } = input;
  // Storybook names the files in its stats from the folder it builds in, and doctor reads them from
  // storybookBaseDir when it's set, as a build's TurboSnap does.
  const cwd = options.storybookBaseDir
    ? getStorybookProjectRoot({
        storybookBaseDir: options.storybookBaseDir,
        gitRootPath: input.gitRoot,
      })
    : input.cwd;
  // A storybookBaseDir that isn't a folder fails its own check, and no build can start in it.
  const storybook = buildsFromSource(input) && isDirectory(cwd) ? storybookEntry(cwd) : undefined;
  if (!storybook) return undefined;
  // The script a build runs, found as the build finds it when no --build-script-name is given.
  const scripts = packageJson?.scripts;
  const fromScript = scriptEnvironment(
    scripts?.[findBuildScriptName(scripts, options.buildScriptName)]
  );
  const nodeOptions = fromScript.NODE_OPTIONS ?? process.env.NODE_OPTIONS;
  const hooks = pnpHooks(cwd, nodeOptions);
  return {
    ...storybook,
    cwd,
    configDirectory: input.storybookConfigDirectory,
    env: {
      ...fromScript,
      ...(hooks && { NODE_OPTIONS: [nodeOptions, hooks].filter(Boolean).join(' ') }),
    },
  };
}

/** The result of a build: the stats file, or why there's none. */
type StorybookBuild =
  | { statsFile: string; seconds: string }
  | { error: string; logFile: string; outOfMemory: boolean; seconds: string };

/**
 * Runs Storybook's build into the folder, with its output in the log file.
 *
 * @param target What storybookBuildTarget found.
 * @param folder The folder to build into.
 * @param logFile The log file, which both output streams append to.
 * @param signal Stops the build.
 *
 * @returns Why the build failed, or undefined when it exited 0.
 */
async function runBuild(
  target: StorybookBuildTarget,
  folder: string,
  logFile: string,
  signal: AbortSignal
) {
  const { STORYBOOK_BUILD_TIMEOUT, STORYBOOK_NODE_ENV } = getEnvironment();
  try {
    // An array with no shell: a folder with a space stays one argument, and Windows runs no shim.
    const result = await runCommand(
      [
        process.execPath,
        target.entry,
        'build',
        `--output-dir=${folder}`,
        `${getStatsFlag(target)}=${folder}`,
        `--config-dir=${target.configDirectory}`,
      ],
      {
        cwd: target.cwd,
        stdin: 'ignore',
        stdout: { file: logFile, append: true },
        stderr: { file: logFile, append: true },
        reject: false,
        cancelSignal: signal,
        timeout: STORYBOOK_BUILD_TIMEOUT,
        env: {
          CI: '1',
          NODE_ENV: STORYBOOK_NODE_ENV || 'production',
          STORYBOOK_INVOKED_BY: 'chromatic',
          ...target.env,
          // The token isn't Storybook's to read.
          CHROMATIC_PROJECT_TOKEN: undefined,
        },
      }
    );
    return result.failed ? (result.signal ?? `exit code ${result.exitCode}`) : undefined;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Builds Storybook with its own binary into a new temporary folder and keeps only the stats file.
 * The project token stays out of Storybook's environment. Ctrl-C stops the build, removes the
 * folder and exits 130.
 *
 * @param target What storybookBuildTarget found.
 * @param controller Stops the build when aborted, as Ctrl-C does.
 *
 * @returns The stats file, or the error and the log file.
 */
async function buildStorybookStats(
  target: StorybookBuildTarget,
  controller: AbortController
): Promise<StorybookBuild> {
  const started = Date.now();
  const folder = mkdtempSync(path.join(tmpdir(), 'chromatic-doctor-'));
  const statsFile = path.join(folder, 'preview-stats.json');
  // Beside the folder, since Storybook empties its output folder first.
  const logFile = `${folder}.log`;
  let seconds = '';
  const interrupt = () => controller.abort();
  // `on`, not `once`: execa's signal-exit kills this process when it's the only listener left.
  process.on('SIGINT', interrupt);
  const failure = await runBuild(target, folder, logFile, controller.signal).finally(() => {
    seconds = ((Date.now() - started) / 1000).toFixed(1);
    process.off('SIGINT', interrupt);
    for (const name of readdirSync(folder)) {
      if (name !== 'preview-stats.json') rmSync(path.join(folder, name), { recursive: true });
    }
  });
  if (controller.signal.aborted) {
    rmSync(folder, { recursive: true, force: true });
    rmSync(logFile, { force: true });
    clack.cancel('Stopped the Storybook build. Nothing else was changed.');
    throw new SubcommandFailure('Cancelled', { exitCode: 130 });
  }
  if (!failure && isFile(statsFile)) {
    rmSync(logFile);
    return { statsFile, seconds };
  }
  rmSync(folder, { recursive: true, force: true });
  const output = readFileSync(logFile, 'utf8');
  return {
    error: failure
      ? `Storybook's build failed: ${failure}.`
      : `Storybook ${target.version} built, but wrote no preview-stats.json.`,
    logFile,
    outOfMemory: /heap out of memory/i.test(output) || failure === 'SIGABRT',
    seconds,
  };
}

// The TurboSnap check marks onlyChanged.enable in place whenever TurboSnap is on, including when it
// only warns, as on by default for a script that uploads with -d and no stats file there yet.
const turboSnapOn = (checks: Check[]) =>
  checks.some((c) => c.inPlace?.includes('onlyChanged.enable'));

function failedCheck(build: Extract<StorybookBuild, { error: string }>): Check {
  const memory = build.outOfMemory
    ? ` Storybook ran out of memory; set ${color.cta('NODE_OPTIONS=--max-old-space-size=4096')} and run doctor again.`
    : '';
  return {
    group: 'Values',
    status: 'info',
    title: "Couldn't build Storybook to show what preview imports",
    detail: `${build.error}${memory}\nFull log: ${build.logFile}`,
  };
}

/**
 * Builds Storybook with a spinner in a terminal, and a line before and after without one, where a
 * spinner prints a line per frame. Clack's spinner puts the terminal in raw mode, so Ctrl-C comes
 * in as a key, and Clack exits 0 on it. A listener ahead of Clack's stops the build, which cancels
 * the spinner and with it Clack's listener, so doctor removes the folder and exits 130.
 *
 * @param target What storybookBuildTarget found.
 *
 * @returns The build's result.
 */
async function buildWithProgress(target: StorybookBuildTarget) {
  const message = 'Building Storybook into a temporary folder to show what preview imports';
  const controller = new AbortController();
  // The spinner cancels itself when the build stops, whether by key or by signal.
  const spinner = process.stdout.isTTY
    ? clack.spinner({ signal: controller.signal, cancelMessage: 'Stopping the Storybook build' })
    : undefined;
  // Clack exits 0 on Ctrl-C and on a lone Escape; arrow keys start with Escape but are longer.
  const ctrlC = (data: Buffer | string) => {
    const key = String(data);
    if (key.includes('\u0003') || key === '\u001B') controller.abort();
  };
  if (spinner) {
    spinner.start(message);
    // Listens for Ctrl-C while the spinner runs, which asks no question.
    // eslint-disable-next-line no-restricted-syntax -- not a decision to ask
    if (process.stdin.isTTY) process.stdin.prependListener('data', ctrlC);
  } else {
    clack.log.step(`${message}…`);
  }
  const result = await buildStorybookStats(target, controller)
    .catch((error: unknown) => {
      // Ctrl-C has cancelled the spinner already. Anything else, such as an unwritable temporary
      // folder, must stop it too, or its timer keeps doctor from exiting.
      spinner?.error("Couldn't build Storybook");
      throw error;
    })
    .finally(() => process.stdin.off('data', ctrlC));
  const done = `${'statsFile' in result ? 'Built' : "Couldn't build"} Storybook in ${result.seconds}s`;
  if (spinner) spinner.stop(done);
  else clack.log.step(done);
  return result;
}

/**
 * Wraps doctor's checks so that, when Storybook has no stats file and TurboSnap is on, doctor
 * builds one in a temporary folder and checks again with it. It offers once per run, on whichever
 * check first finds TurboSnap on, such as the one right after the fix that turns it on, and later
 * checks reuse the stats file. A failed build shows in place of the missing-stats line.
 *
 * @param check Runs doctor's checks, with the built stats file once there is one.
 * @param how When to build.
 * @param how.build Build without asking, as --build-storybook does.
 * @param how.ask Ask first, when someone can answer.
 * @param how.rerun The command that builds, for the missing-stats line when doctor doesn't.
 *
 * @returns The wrapped check.
 */
export function withStorybookBuild(
  check: (statsFile?: string) => Promise<Check[]>,
  how: { build: boolean; ask: boolean; rerun: string }
) {
  let offered = false;
  let statsFile: string | undefined;
  let failed: Check | undefined;
  const wanted = async () =>
    how.build ||
    (how.ask &&
      answered(
        await clack.confirm({
          message:
            "Build Storybook into a temporary folder to show what preview imports? Your own build output isn't touched.",
          initialValue: true,
        })
      ));
  return async (): Promise<Check[]> => {
    const checks = await check(statsFile);
    const missing = checks.find((c) => c.storybookBuild);
    if (!missing?.storybookBuild || !turboSnapOn(checks)) return checks;
    if (!offered) {
      offered = true;
      const result = (await wanted()) ? await buildWithProgress(missing.storybookBuild) : undefined;
      if (result && 'statsFile' in result) {
        statsFile = result.statsFile;
        return check(statsFile);
      }
      if (result) failed = failedCheck(result);
    }
    const { storybookBuild: _target, ...line } = missing;
    const shown = failed ?? {
      ...line,
      detail: `${line.detail} Or run ${color.cta(how.rerun)} to build it into a temporary folder.`,
    };
    return checks.map((c) => (c === missing ? shown : c));
  };
}
