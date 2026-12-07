import path from 'node:path';

import * as clack from '@clack/prompts';
import meow from 'meow';

import { allowPnpRuntime } from '../node-src/lib/installedPackages';
import { meowImportMeta } from '../node-src/lib/meowImportMeta';
import parseArguments from '../node-src/lib/parseArguments';
import pkg from '../package.json';
import {
  appliedIds,
  conflictingChoicesFailure,
  notOfferedFailure,
  pendingIds,
  skippedFixesMessage,
  unlockedFixesMessage,
} from './setup/apply';
import { Check, runChecks } from './setup/checks';
import { readCliVersions } from './setup/cliVersion';
import { describeProject } from './setup/detect';
import { loadDoctorInput } from './setup/doctorInput';
import { chooseTargets, hasProject, noProject, projectRequired } from './setup/doctorTargets';
import { previewReachChecks } from './setup/previewReach';
import { lookUpToken, TokenLookup } from './setup/projectId';
import { applyFixes, printChecks, skillsHint, summarize } from './setup/report';
import { doctorCommand } from './setup/rerunHint';
import { answered, color, git, relativeOrDot } from './setup/shared';
import { SubcommandFailure } from './subcommandFailure';

// One lookup per token in a doctor run, however often --fix rechecks.
const tokenLookups = new Map<string, Promise<TokenLookup>>();

function lookUpOnce(token: string | undefined) {
  if (!token) return undefined;
  if (!tokenLookups.has(token)) tokenLookups.set(token, lookUpToken(token));
  return tokenLookups.get(token);
}

/**
 * Loads the options the way a build does and runs every check, without starting a build.
 *
 * @param cwd Directory Chromatic runs from.
 * @param argv Arguments for the main command's parser; flags win over the config file.
 * @param withPreviewReach Whether to add the checks only doctor shows, not init's closing check:
 * what the Storybook preview reaches, the installed chromatic against the latest release, and the
 * project token's project against projectId.
 *
 * @returns The check results.
 */
export async function collectChecks(cwd: string, argv: string[] = [], withPreviewReach = false) {
  const flags = parseArguments(argv).flags;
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
      startedIn: previous,
    });
    if (withPreviewReach) {
      // Like a build, read a Yarn Plug'n'Play project's packages through its runtime.
      allowPnpRuntime();
      // Only doctor looks up the latest release, so init's closing check makes no network call.
      doctorInput.cliVersions = await readCliVersions(doctorInput);
      // A config or options error leaves no options, so no token to look up.
      doctorInput.projectLookup = await lookUpOnce(doctorInput.options.projectToken);
    }
    const checks = runChecks(doctorInput, configError, optionsError);
    if (!withPreviewReach || configError || optionsError) return checks;
    return [...checks, ...(await previewReachChecks(doctorInput))];
  } finally {
    process.chdir(previous);
  }
}
/**
 * The main entrypoint for `chromatic doctor`.
 *
 * @param argv A list of arguments passed.
 */
// eslint-disable-next-line complexity, max-statements -- prototype; split into smaller steps if this ships
export async function main(argv: string[]) {
  const { flags } = meow(
    `
    Usage
      $ chromatic doctor [--fix] [--apply <id>] [options]

    Checks your Chromatic setup without starting a build: that the config loads, that each
    option's value matches what's on disk and in git, and the git history and token around it.
    Run it from a project to check that project. From anywhere else in a monorepo, it asks which
    project with Chromatic set up to check. Without a terminal (in CI), pass --project instead:
    doctor lists the projects and exits 2 without checking any. In a folder with no Storybook,
    no Vitest, Playwright or Cypress config and no Chromatic setup, it points to the folder
    above where they run, or else to init, and exits 2.

    Options
      --project <dir>     Check only this project.
      --fix               Offer to fix what can be fixed, one change at a time.
                          Without a terminal (in CI), fixes are listed, not applied.
      --yes, -y           With --fix, apply every fix without asking, except fixes that
                          ask a question doctor can't answer from your files, such as how
                          CI runs Chromatic or whether to update chromatic to a new major.
                          When chromatic is behind, it updates within the installed major.
      --apply <id>        Apply the fix with this ID from the report, answering yes to its
                          question. Implies --fix; repeatable. Exits 2 if it isn't offered.
                          With --apply but not --yes, doctor applies no other fixes.

    Doctor also asks your npm registry for the latest chromatic release, to show how far behind
    the installed one is; --skip-update-check skips that.
    With a project token, it also asks Chromatic which project the token is for, to check
    projectId in the config file, or to add it when it's missing.

    Every option chromatic takes, such as --config-file, --only-changed or --build-command, is
    read the same way as in a build, and flags win over the config file.
    `,
    {
      importMeta: meowImportMeta,
      argv,
      description: 'Check your Chromatic setup without starting a Chromatic build',
      flags: {
        project: { type: 'string' },
        fix: { type: 'boolean' },
        yes: { type: 'boolean', shortFlag: 'y' },
        apply: { type: 'string', isMultiple: true },
      },
    }
  );
  // The main command's parser ignores doctor's own flags, as they're unknown to it.
  const mainFlags = parseArguments(argv).flags;

  const cwd = process.cwd();
  // Prompts only when someone can answer them; in CI a prompt would hold the job forever.
  const interactive =
    !!process.stdin.isTTY &&
    !!process.stdout.isTTY &&
    !process.env.CI &&
    !mainFlags.ci &&
    mainFlags.interactive !== false;

  // Same frame title as the main command, with what this command does on the line below.
  clack.intro(`Chromatic CLI v${pkg.version}`);
  clack.log.message(color.muted('doctor · checking your setup without starting a build'));

  const apply = appliedIds(argv, flags.apply);
  const fix = flags.fix || apply.length > 0;

  const found = await chooseTargets(cwd, flags, mainFlags);
  const { notSetUp } = found;
  // Several targets are all set up; one may be any folder, such as --project or a repo's root.
  if (found.targets.length === 1 && !hasProject(found.targets[0].directory, mainFlags)) {
    throw noProject(cwd, found.targets[0].directory, mainFlags);
  }
  // Without a terminal to ask which project, doctor checks one; --apply needs one to apply to.
  if (
    (!interactive && found.targets.length !== 1) ||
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
    const check = () => collectChecks(target.directory, argvFor(target), true);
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
