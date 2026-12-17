import path from 'node:path';

import * as clack from '@clack/prompts';

import getEnvironment from '../node-src/lib/getEnvironment';
import getStorybookInfo from '../node-src/lib/getStorybookInfo';
import { getStorybookProjectRoot } from '../node-src/lib/getStorybookProjectRoot';
import { allowPnpRuntime } from '../node-src/lib/installedPackages';
import { parseMainCommand } from '../node-src/lib/parseArguments';
import type { StorybookInfoDeps } from '../node-src/tasks/storybookInfo';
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
import { Check, runChecks } from './setup/checks';
import { readCliVersions } from './setup/cliVersion';
import { describeProject } from './setup/detect';
import { DoctorInput, loadDoctorInput, silentLog } from './setup/doctorInput';
import { chooseTargets, hasProject, noProject, projectRequired } from './setup/doctorTargets';
import { previewReachChecks } from './setup/previewReach';
import { lookUpToken } from './setup/projectId';
import { applyFixes, printChecks, skillsHint, summarize } from './setup/report';
import { doctorCommand } from './setup/rerunHint';
import { answered, color, git, relativeOrDot } from './setup/shared';
import { withStorybookBuild } from './setup/storybookBuild';
import { SubcommandFailure } from './subcommandFailure';

/**
 * Reads doctor's arguments once: its own flags, and every option of the main command, read as a
 * build reads them.
 *
 * @param argv doctor's arguments.
 *
 * @returns doctor's own flags, and the main command's.
 */
function parseDoctorArguments(argv: string[]) {
  const { project, fix, yes, apply, buildStorybook, ...mainFlags } = parseMainCommand(
    createDoctorCommand(),
    argv
  ).flags;
  return {
    flags: { project, fix, yes, apply, buildStorybook } as {
      project?: string;
      fix?: boolean;
      yes?: boolean;
      apply: string[];
      buildStorybook?: boolean;
    },
    mainFlags: mainFlags as Flags,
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
  const flags = parseDoctorArguments(argv).mainFlags;
  // --config-file names a file from where doctor runs, even when it checks another project.
  if (flags.configFile) flags.configFile = path.resolve(flags.configFile);
  // The config file and package.json are found from the process's directory, as in a build.
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    const gitRoot = git(['rev-parse', '--show-toplevel'], cwd);
    const { doctorInput, configError, optionsError } = await loadDoctorInput({
      cwd,
      gitRoot,
      branch: gitRoot ? git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd) : undefined,
      argv,
      flags,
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
    const checks = runChecks(doctorInput, configError, optionsError);
    if (configError || optionsError) return checks;
    return [...checks, ...(await previewReachChecks(doctorInput, builtStatsFile))];
  } finally {
    process.chdir(previous);
  }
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
  const storybook = await getStorybookInfo(deps as unknown as StorybookInfoDeps, projectRoot);
  return storybook.version;
}

/**
 * The main entrypoint for `chromatic doctor`.
 *
 * @param argv A list of arguments passed.
 */
// eslint-disable-next-line complexity, max-statements -- prototype; split into smaller steps if this ships
export async function main(argv: string[]) {
  // doctor's own flags and the main command's, from one parse.
  const { flags, mainFlags } = parseDoctorArguments(argv);

  const cwd = process.cwd();
  // Prompts only when someone can answer them; in CI a prompt would hold the job forever. As in a
  // build, --debug implies --no-interactive.
  const interactive =
    !!process.stdin.isTTY &&
    !!process.stdout.isTTY &&
    !process.env.CI &&
    !mainFlags.ci &&
    !mainFlags.debug &&
    mainFlags.interactive !== false;

  // Same frame title as the main command, with what this command does on the line below.
  clack.intro(`Chromatic CLI v${pkg.version}`);
  clack.log.message(color.muted('doctor · checking your setup without starting a Chromatic build'));

  const apply = appliedIds(argv, flags.apply);
  const fix = flags.fix || apply.length > 0;

  const found = await chooseTargets(cwd, flags, mainFlags);
  const { notSetUp } = found;
  // Several targets are all set up; one may be any folder, such as --project or a repo's root.
  if (found.targets.length === 1 && !hasProject(found.targets[0].directory, mainFlags)) {
    throw noProject(cwd, found.targets[0].directory, mainFlags);
  }
  // Without a terminal to ask which project, doctor checks one; --apply needs one to apply to.
  // --yes promises not to stop for questions, so it doesn't ask which project either.
  if (
    (!interactive && found.targets.length !== 1) ||
    (flags.yes && found.targets.length > 1) ||
    (apply.length > 0 && found.targets.length === 0)
  ) {
    throw projectRequired(cwd, found);
  }
  // Like init, ask which project to check when there's a terminal.
  const targets =
    interactive && found.targets.length > 1
      ? [
          answered(
            await clack.select({
              message: `Found ${found.targets.length} projects with Chromatic set up. Which one should doctor check?`,
              // Description in the label, not a hint: Clack shows hints only on the highlighted option.
              options: found.targets.map((target) => ({ value: target, label: target.label })),
            })
          ),
        ]
      : found.targets;
  const picked = targets.length < found.targets.length;
  // One project picked from several reads like a run from inside it, without per-project headers.
  const multi = !picked && (targets.length > 1 || notSetUp.length > 0);
  // The closing hints check the same project without asking again.
  // A test project picked at the root runs in its framework's mode, as its own flag would set.
  const argvFor = ({ framework }: (typeof targets)[number]) =>
    framework && framework !== 'storybook' && !mainFlags[framework]
      ? [...argv, `--${framework}`]
      : argv;
  const hintArgv = picked
    ? [...argvFor(targets[0]), '--project', relativeOrDot(cwd, targets[0].directory)]
    : argv;
  if (picked) {
    clack.log.info(
      `Next time, pass ${color.cta(`--project ${relativeOrDot(cwd, targets[0].directory)}`)} to skip the question.`
    );
  } else if (multi) {
    clack.log.info(
      `Found ${targets.length + notSetUp.length} project${targets.length + notSetUp.length === 1 ? '' : 's'}; checking the ${targets.length} with Chromatic set up.`
    );
  }

  const all: Check[] = [];
  // Without a terminal, which checks one project, what to say about the fixes it didn't apply.
  let skipped: string | undefined;
  for (const target of targets) {
    if (multi) clack.log.step(color.bold(color.cta(`Project ${target.label}`)));
    // Asks to build Storybook only in a plain run or --fix: --yes and --apply don't ask questions.
    const check = withStorybookBuild(
      (statsFile) => collectChecks(target.directory, argvFor(target), undefined, statsFile),
      {
        build: !!flags.buildStorybook,
        ask: interactive && !flags.yes && apply.length === 0,
        rerun: doctorCommand(hintArgv, ['--build-storybook']),
      }
    );
    let checks = await check();
    printChecks(checks);

    const applyCommand = (...ids: string[]) =>
      doctorCommand(argvFor(target), [
        '--project',
        relativeOrDot(cwd, target.directory),
        ...ids.flatMap((id) => ['--apply', id]),
      ]);
    const notOffered =
      conflictingChoicesFailure(checks, apply) ??
      notOfferedFailure(checks, apply, relativeOrDot(cwd, target.directory), applyCommand);
    // A named fix that's in place or has nothing selected has nothing to apply; then doctor reports.
    const pending = notOffered ? apply : pendingIds(checks, apply);
    const fixing = apply.length === 0 || pending.length > 0 || flags.yes;
    if (fix && fixing && !notOffered && checks.some((c) => c.fix)) {
      if (flags.yes || interactive || apply.length > 0) {
        clack.log.step(color.bold('Fixes'));
        const before = checks;
        checks = await applyFixes(check, {
          cwd: target.directory,
          yes: !!flags.yes,
          terminal: interactive,
          apply: new Set(apply),
          applyCommand,
        });
        clack.log.step(color.bold('After fixes'));
        printChecks(checks);
        // --fix and --yes offer the fixes the applied ones unlocked; --apply names them next time.
        const unlocked =
          apply.length > 0 && !flags.yes
            ? unlockedFixesMessage(before, checks, applyCommand)
            : undefined;
        if (unlocked) clack.log.info(unlocked);
      } else {
        const rerun = doctorCommand(hintArgv, ['--fix', '--yes']);
        skipped = skippedFixesMessage(checks, rerun, applyCommand);
      }
    }
    if (multi) clack.log.info(`${target.label}: ${summarize(checks)}`);
    all.push(...checks);
    if (notOffered) throw notOffered;
  }

  if (notSetUp.length > 0) {
    clack.log.info(
      `Not set up with Chromatic:\n${notSetUp
        .map((p) => `${relativeOrDot(cwd, p.directory)} ${color.muted(`· ${describeProject(p)}`)}`)
        .join('\n')}\nRun ${color.cta('npx chromatic init --project <dir>')} to add one.`
    );
  }
  if (skipped) {
    clack.log.warn(skipped);
  } else if (!fix && all.some((c) => c.fix)) {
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
