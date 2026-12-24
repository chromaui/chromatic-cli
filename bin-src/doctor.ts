import path from 'node:path';

import * as clack from '@clack/prompts';

import getEnvironment from '../node-src/lib/getEnvironment';
import getStorybookInfo from '../node-src/lib/getStorybookInfo';
import { getStorybookProjectRoot } from '../node-src/lib/getStorybookProjectRoot';
import { allowPnpRuntime } from '../node-src/lib/installedPackages';
import { parseMainCommand } from '../node-src/options';
import { CLI_COLORS as color } from '../node-src/renderer/engine/clack/colors';
import { Flags } from '../node-src/types';
import pkg from '../package.json';
import { createDoctorCommand } from './commands';
import {
  appliedIds,
  conflictingChoicesFailure,
  notOfferedFailure,
  pendingIds,
  skippedFixesMessage,
  unlockedFixesMessage,
} from './setup/apply';
import { statsFlagOptions } from './setup/buildCommandChecks';
import { doctorCanAsk } from './setup/canAsk';
import { Check, type Fix, runChecks } from './setup/checks';
import { readCliVersions } from './setup/cliVersion';
import { DoctorInput, loadDoctorInput } from './setup/doctorInput';
import {
  chooseTargets,
  hasProject,
  logNotSetUp,
  noProject,
  projectRequired,
} from './setup/doctorTargets';
import { silentLog } from './setup/git';
import { previewReachChecks } from './setup/previewReach';
import { lookUpToken } from './setup/projectId';
import { applyFixes, printChecks, skillsHint, summarize } from './setup/report';
import { doctorCommand } from './setup/rerunHint';
import { answered, relativeOrDot } from './setup/shared';
import { withStorybookBuild } from './setup/storybookBuild';
import { SubcommandFailure } from './subcommandFailure';

/**
 * Reads doctor's arguments once: its own flags, and every option of the main command, read as a
 * build reads them.
 *
 * @param argv doctor's arguments.
 *
 * @returns doctor's own flags, the main command's, and the ones the parser filled in.
 */
function parseDoctorArguments(argv: string[]) {
  const { flags: parsed, parserDefaults } = parseMainCommand(createDoctorCommand(), argv);
  const { project, fix, yes, apply, buildStorybook, ...mainFlags } = parsed;
  return {
    flags: { project, fix, yes, apply, buildStorybook } as {
      project?: string;
      fix?: boolean;
      yes?: boolean;
      apply: string[];
      buildStorybook?: boolean;
    },
    mainFlags: mainFlags as Flags,
    parserDefaults,
  };
}

/**
 * Loads the options the way a build does and runs every check, without starting a Chromatic build.
 *
 * @param cwd Directory Chromatic runs from.
 * @param argv doctor's arguments, whose main command options win over the config file.
 * @param projectToken The token whose project to check projectId against, in place of the one the
 * options name, such as the one init used. Not a flag, so config fixes that a flag would block, such
 * as moving a token out of the config file, are still offered, and not an option, so a token set only
 * for this run still shows as missing for later builds.
 * @param builtStatsFile The stats file doctor built, read in place of the project's own.
 *
 * @returns The check results.
 */
export async function collectChecks(
  cwd: string,
  argv: string[] = [],
  projectToken?: string,
  builtStatsFile?: string
) {
  const { mainFlags: flags, parserDefaults } = parseDoctorArguments(argv);
  // --config-file names a file from where doctor runs, even when it checks another project.
  if (flags.configFile) flags.configFile = path.resolve(flags.configFile);
  // The config file and package.json are found from the process's directory, as in a build.
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    const { doctorInput, configError, optionsError } = await loadDoctorInput({
      cwd,
      argv,
      flags,
      parserDefaults,
      // A config or options error leaves no options, so loadDoctorInput looks nothing up. The
      // override is only looked up: whether later builds have a token is still the options' call.
      lookUp: (optionsToken) => {
        const token = projectToken || optionsToken;
        return token ? lookUpToken(token) : undefined;
      },
    });
    // Like a build, read a Yarn Plug'n'Play project's packages through its runtime.
    allowPnpRuntime();
    doctorInput.cliVersions = await readCliVersions(doctorInput);
    if (!configError && !optionsError) {
      doctorInput.storybookVersion = await buildStorybookVersion(doctorInput);
    }
    const checks = await runChecks(doctorInput, configError, optionsError);
    const all =
      configError || optionsError
        ? checks
        : [...checks, ...(await previewReachChecks(doctorInput, builtStatsFile))];
    // Previews also hide the token a build from cwd uses, wherever it appears.
    const token = doctorInput.environment.CHROMATIC_PROJECT_TOKEN;
    if (!token) return all;
    return all.map((check) => (check.fix ? { ...check, fix: hiding(check.fix, token) } : check));
  } finally {
    process.chdir(previous);
  }
}

/**
 * A fix whose previews hide one more value: its own, its choices', and the fix for picked files.
 *
 * @param fix The fix.
 * @param secret The value to hide.
 *
 * @returns The fix with the value in its secrets.
 */
function hiding(fix: Fix, secret: string): Fix {
  const { choices, pick } = fix;
  return {
    ...fix,
    secrets: [...new Set([...(fix.secrets ?? []), secret])],
    ...(choices && {
      choices: choices.map((choice) => ({ ...choice, fix: hiding(choice.fix, secret) })),
    }),
    ...(pick && {
      pick: {
        ...pick,
        fixFor: (files: string[]) => {
          const picked = pick.fixFor(files);
          return picked && hiding(picked, secret);
        },
      },
    }),
  };
}

/**
 * The Storybook version the chromatic script's build finds, by the build's own lookup with its
 * options, when the build command check needs it. Call it once a Yarn Plug'n'Play runtime may load,
 * as in a build.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The version, or undefined when the check doesn't need it or the build finds none.
 */
async function buildStorybookVersion(input: DoctorInput) {
  const options = statsFlagOptions(input);
  if (!options) return undefined;
  const deps = {
    log: silentLog(),
    options,
    packageJson: input.packageJson ?? {},
    env: getEnvironment(),
  };
  const { storybookBaseDir } = options;
  const projectRoot = getStorybookProjectRoot({ storybookBaseDir, gitRootPath: input.gitRoot });
  const storybook = await getStorybookInfo(deps, projectRoot);
  return storybook.version;
}

/** What one doctor run was asked to do, read from its flags. */
interface DoctorRun {
  argv: string[];
  cwd: string;
  flags: ReturnType<typeof parseDoctorArguments>['flags'];
  mainFlags: Flags;
  /** Whether someone is at the terminal, so fixes show diffs. */
  terminal: boolean;
  /** Whether doctor may ask questions. */
  ask: boolean;
  /** The IDs of the fixes --apply names. */
  apply: string[];
  /** Whether doctor fixes, with --fix or --apply. */
  fix: boolean;
}

type DoctorTarget = Awaited<ReturnType<typeof chooseTargets>>['targets'][number];

/**
 * The main entrypoint for `chromatic doctor`.
 *
 * @param argv A list of arguments passed.
 */
export async function main(argv: string[]) {
  // doctor's own flags and the main command's, from one parse.
  const { flags, mainFlags } = parseDoctorArguments(argv);

  const cwd = process.cwd();
  // Questions go by ask. Under --yes someone may still be at the terminal, so fixes show diffs.
  const terminal = doctorCanAsk(mainFlags);
  const ask = doctorCanAsk(mainFlags, flags.yes);

  // Same frame title as the main command, with what this command does on the line below.
  clack.intro(`Chromatic CLI v${pkg.version}`);
  clack.log.message(color.muted('doctor · checking your setup without starting a Chromatic build'));

  const apply = appliedIds(argv, flags.apply);
  const run = {
    argv,
    cwd,
    flags,
    mainFlags,
    terminal,
    ask,
    apply,
    fix: flags.fix || apply.length > 0,
  };

  const found = await chooseTargets(cwd, flags, mainFlags);
  const targets = await pickTargets(run, found);
  const picked = targets.length < found.targets.length;
  // One project picked from several reads like a run from inside it, without per-project headers.
  const multi = !picked && (targets.length > 1 || found.notSetUp.length > 0);
  // The closing hints check the same project without asking again.
  const hintArgv = picked
    ? [...argvFor(run, targets[0]), '--project', relativeOrDot(cwd, targets[0].directory)]
    : argv;
  announceTargets(run, { targets, picked, multi, notSetUp: found.notSetUp });

  const all: Check[] = [];
  // Without a terminal, which checks one project, what to say about the fixes it didn't apply.
  let skipped: string | undefined;
  for (const target of targets) {
    const checked = await checkTarget(run, target, { multi, hintArgv });
    all.push(...checked.checks);
    skipped = checked.skipped ?? skipped;
    if (checked.notOffered) throw checked.notOffered;
  }

  logNotSetUp(cwd, found.notSetUp);
  finish(run, { targets, all, skipped, multi, hintArgv });
}

/**
 * Asks which project to check when doctor found several and can ask.
 *
 * @param run What doctor was asked to do.
 * @param found What chooseTargets found.
 *
 * @returns The projects to check.
 */
async function pickTargets(run: DoctorRun, found: Awaited<ReturnType<typeof chooseTargets>>) {
  await requireTargets(run, found);
  // Like init, ask which project to check when it can ask.
  if (!run.ask || found.targets.length <= 1) return found.targets;
  return [
    answered(
      await clack.select({
        message: `Found ${found.targets.length} projects with Chromatic set up. Which one should doctor check?`,
        // Description in the label, not a hint: Clack shows hints only on the highlighted option.
        options: found.targets.map((target) => ({ value: target, label: target.label })),
      })
    ),
  ];
}

/**
 * Stops doctor when there's nothing to check, or no one project to check without asking.
 *
 * @param run What doctor was asked to do.
 * @param found What chooseTargets found.
 */
async function requireTargets(run: DoctorRun, found: Awaited<ReturnType<typeof chooseTargets>>) {
  // Several targets are all set up; one may be any folder, such as --project or a repo's root.
  if (found.targets.length === 1 && !hasProject(found.targets[0].directory, run.mainFlags)) {
    throw await noProject(run.cwd, found.targets[0].directory, run.mainFlags);
  }
  // When doctor can't ask which project, it checks one; --apply needs one to apply to. In a
  // terminal, a run that finds none reports the projects not set up instead.
  if (
    (!run.ask && found.targets.length > 1) ||
    (!run.terminal && found.targets.length === 0) ||
    (run.apply.length > 0 && found.targets.length === 0)
  ) {
    throw projectRequired(run.cwd, found);
  }
}

// A test project picked at the root runs in its framework's mode, as its own flag would set.
const argvFor = ({ argv, mainFlags }: DoctorRun, { framework }: DoctorTarget) =>
  framework && framework !== 'storybook' && !mainFlags[framework]
    ? [...argv, `--${framework}`]
    : argv;

/**
 * Says how doctor chose what it checks: how to skip the question next time, or how many of the
 * projects it found it checks.
 */
function announceTargets(
  { cwd }: DoctorRun,
  {
    targets,
    picked,
    multi,
    notSetUp,
  }: { targets: DoctorTarget[]; picked: boolean; multi: boolean; notSetUp: unknown[] }
) {
  if (picked) {
    clack.log.info(
      `Next time, pass ${color.cta(`--project ${relativeOrDot(cwd, targets[0].directory)}`)} to skip the question.`
    );
  } else if (multi) {
    clack.log.info(
      `Found ${targets.length + notSetUp.length} project${targets.length + notSetUp.length === 1 ? '' : 's'}; checking the ${targets.length} with Chromatic set up.`
    );
  }
}

/**
 * Checks one project, prints its checks, and fixes them when doctor was asked to.
 *
 * @param run What doctor was asked to do.
 * @param target The project.
 * @param options How the run shows it.
 * @param options.multi Whether doctor checks several projects, each under its own header.
 * @param options.hintArgv The arguments the closing hints repeat.
 *
 * @returns The checks, after any fixes, what to say about the fixes doctor didn't apply, and the
 * failure for --apply naming a fix this project doesn't offer.
 */
async function checkTarget(
  run: DoctorRun,
  target: DoctorTarget,
  { multi, hintArgv }: { multi: boolean; hintArgv: string[] }
) {
  if (multi) clack.log.step(color.bold(color.cta(`Project ${target.label}`)));
  // Asks to build Storybook only in a plain run or --fix: --yes and --apply don't ask questions.
  const check = withStorybookBuild(
    (statsFile) => collectChecks(target.directory, argvFor(run, target), undefined, statsFile),
    {
      build: !!run.flags.buildStorybook,
      ask: run.ask && run.apply.length === 0,
      rerun: doctorCommand(hintArgv, ['--build-storybook']),
    }
  );
  const checks = await check();
  printChecks(checks);

  const applyCommand = (...ids: string[]) =>
    doctorCommand(argvFor(run, target), [
      '--project',
      relativeOrDot(run.cwd, target.directory),
      ...ids.flatMap((id) => ['--apply', id]),
    ]);
  const notOffered =
    conflictingChoicesFailure(checks, run.apply) ??
    notOfferedFailure(checks, run.apply, relativeOrDot(run.cwd, target.directory), applyCommand);
  const fixed = notOffered
    ? { checks, skipped: undefined }
    : await fixTarget(run, { directory: target.directory, check, checks, applyCommand, hintArgv });
  if (multi) clack.log.info(`${target.label}: ${summarize(fixed.checks)}`);
  return { ...fixed, notOffered };
}

/**
 * Applies a project's fixes when doctor was asked to fix and has fixes to apply. Without a terminal
 * or --yes, it applies none and says how to.
 *
 * @param run What doctor was asked to do.
 * @param project The project's checks, and how to check and fix it again.
 *
 * @returns The checks after any fixes, and what to say about the fixes it didn't apply.
 */
async function fixTarget(run: DoctorRun, project: TargetChecks) {
  const { checks, applyCommand, hintArgv } = project;
  // A named fix that's in place or has nothing selected has nothing to apply; then doctor reports.
  const pending = pendingIds(checks, run.apply);
  const fixing = run.apply.length === 0 || pending.length > 0 || run.flags.yes;
  if (!run.fix || !fixing || !checks.some((c) => c.fix)) return { checks, skipped: undefined };
  if (!run.flags.yes && !run.ask && run.apply.length === 0) {
    const rerun = doctorCommand(hintArgv, ['--fix', '--yes']);
    return { checks, skipped: skippedFixesMessage(checks, rerun, applyCommand) };
  }
  return { checks: await applyTargetFixes(run, project), skipped: undefined };
}

/** A project's checks, and how to check it again, apply its fixes, and repeat the run. */
interface TargetChecks {
  /** The project's folder. */
  directory: string;
  /** Runs the project's checks again. */
  check: () => Promise<Check[]>;
  checks: Check[];
  /** The command that applies fixes by their IDs. */
  applyCommand: (...ids: string[]) => string;
  /** The arguments the closing hints repeat. */
  hintArgv: string[];
}

/**
 * Applies a project's fixes, --yes and --apply without asking, otherwise one question at a time,
 * and prints the checks after them.
 *
 * @param run What doctor was asked to do.
 * @param project The project's checks, and how to check and fix it again.
 *
 * @returns The checks after the fixes.
 */
async function applyTargetFixes(run: DoctorRun, project: TargetChecks) {
  const { directory, check, checks, applyCommand } = project;
  clack.log.step(color.bold('Fixes'));
  const after = await applyFixes(check, {
    cwd: directory,
    yes: !!run.flags.yes,
    terminal: run.terminal,
    apply: new Set(run.apply),
    applyCommand,
  });
  clack.log.step(color.bold('After fixes'));
  printChecks(after);
  // --fix and --yes offer the fixes the applied ones unlocked; --apply names them next time.
  const unlocked =
    run.apply.length > 0 && !run.flags.yes
      ? unlockedFixesMessage(checks, after, applyCommand)
      : undefined;
  if (unlocked) clack.log.info(unlocked);
  return after;
}

/**
 * Ends the run: how to fix what's fixable, the closing summary, and exit code 1 when a check
 * failed.
 *
 * @param run What doctor was asked to do.
 * @param result What the run checked.
 * @param result.targets The projects checked.
 * @param result.all Every project's checks.
 * @param result.skipped What to say about the fixes doctor didn't apply.
 * @param result.multi Whether doctor checked several projects.
 * @param result.hintArgv The arguments the closing hints repeat.
 */
function finish(
  run: DoctorRun,
  {
    targets,
    all,
    skipped,
    multi,
    hintArgv,
  }: {
    targets: DoctorTarget[];
    all: Check[];
    skipped: string | undefined;
    multi: boolean;
    hintArgv: string[];
  }
) {
  if (skipped) {
    clack.log.warn(skipped);
  } else if (!run.fix && all.some((c) => c.fix)) {
    clack.log.info(
      `Run ${color.cta(doctorCommand(hintArgv, ['--fix']))} to fix what's marked fixable.`
    );
  }

  if (targets.length === 0) {
    clack.outro(color.warning('No project has Chromatic set up yet.'));
    return;
  }
  const failed = all.some((c) => c.status === 'fail');
  const skills = skillsHint(failed);
  if (skills) clack.log.info(skills);
  clack.outro(
    `${multi ? `${targets.length} project${targets.length === 1 ? '' : 's'} · ` : ''}${summarize(all)}`
  );
  if (failed) {
    throw new SubcommandFailure('Some checks failed', { exitCode: 1 });
  }
}
