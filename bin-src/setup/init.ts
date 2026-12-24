import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import * as clack from '@clack/prompts';
import { execa } from 'execa';

import { parseCommand } from '../../node-src/lib/parseCommand';
import { projectEnvironment } from '../../node-src/lib/projectToken';
import { CLI_COLORS as color } from '../../node-src/renderer/engine/clack/colors';
import pkg from '../../package.json';
import { createInitCommand } from '../commands';
import { collectChecks } from '../doctor';
import { SubcommandFailure } from '../subcommandFailure';
import { printFixCommands } from './apply';
import { canAsk } from './canAsk';
import type { Check, Fix } from './checks';
import { chromaticScript } from './chromaticScript';
import {
  existingConfig,
  findProjects,
  listProjectFiles,
  PACKAGE_MANAGER_COMMANDS,
  Project,
} from './detect';
import { configGitOptions, findGitRoot, type GitOptions } from './git';
import {
  detectPackageManager,
  installableVersion,
  installCommand,
  PackageManager,
  releaseAgeFailure,
} from './install';
import { configValues, pickProject } from './project';
import { applyFixes, printChecks, showEdits, skillsHint, summarize } from './report';
import { doctorCommand } from './rerunHint';
import {
  answered,
  FileWriter,
  gitignoreAdditions,
  readJson,
  relativeOrDot,
  rewriteJson,
} from './shared';
import { withStorybookBuild } from './storybookBuild';
import { projectIdValue, Session, tokenStep } from './token';

const GITIGNORE_ENTRIES = [
  'build-storybook.log',
  'chromatic.log',
  'chromatic-build-*.xml',
  'chromatic-diagnostics.json',
];

/**
 * Shows a change to a file the user already has and asks before making it. A new file, or a run
 * without a terminal, with --yes, or in a dry run, doesn't ask.
 */
async function confirmEdit(
  session: Session,
  title: string,
  edit: { file: string; content: string },
  question: string
) {
  // eslint-disable-next-line no-restricted-syntax -- Read whatever is at the path, so a folder there fails instead of reading as empty.
  if (!session.interactive || session.flags.dryRun || !existsSync(edit.file)) return true;
  if (readFileSync(edit.file, 'utf8') === edit.content) return true;
  // Hide the token a build from here uses, wherever it appears.
  const { CHROMATIC_PROJECT_TOKEN } = projectEnvironment(process.cwd());
  showEdits(title, [edit], process.cwd(), [CHROMATIC_PROJECT_TOKEN], true);
  return answered(await clack.confirm({ message: question }));
}

const describe = (keys: string[], values: Record<string, any>) =>
  keys.map((key) => `"${key}": ${JSON.stringify(values[key])}`).join(', ');

function explainUnedited(
  file: string,
  parsed: Record<string, any> | undefined,
  wanted: Record<string, any>
) {
  const missing = Object.keys(wanted).filter((key) => parsed?.[key] !== wanted[key]);
  if (!parsed) {
    clack.log.warn(
      `${file} doesn't parse, so init left it as it is. Run ${color.cta('npx chromatic doctor')} to see why.`
    );
  } else if (missing.length > 0) {
    // configValues sets a key to undefined to mean remove it.
    const set = missing.filter((key) => wanted[key] !== undefined);
    const removed = missing.filter((key) => wanted[key] === undefined);
    const changes = [
      set.length > 0 && `set ${describe(set, wanted)}`,
      removed.length > 0 && `remove ${removed.map((key) => `"${key}"`).join(', ')}`,
    ].filter(Boolean);
    clack.log.warn(
      `In ${file}, ${changes.join(' and ')}. init can't edit JSON5 syntax such as unquoted keys, so it left the file as it is.`
    );
  } else {
    clack.log.success(`${file} already has what Chromatic needs`);
  }
}

async function configStep(session: Session, project: Project) {
  const { writer } = session;
  const { file, previous, parsed, json: existing } = existingConfig(project.directory);
  // TurboSnap is on by default, so init leaves onlyChanged unset; the closing check says when a
  // build may have no stats file for it.
  const wanted = {
    ...configValues(project, session.gitRoot, parsed),
    ...projectIdValue(session, file, parsed),
  };
  if (!existing) {
    explainUnedited(writer.display(file), parsed, wanted);
    return;
  }
  const next: Record<string, any> = {
    $schema: 'https://www.chromatic.com/config-file.schema.json',
    ...existing,
  };
  // The framework flag init picked wins over one the config already sets to false.
  Object.assign(next, wanted);
  const content = rewriteJson(next, previous);
  const added = Object.keys(next).filter((key) => key !== '$schema' && !(key in existing));
  const removed = Object.keys(wanted).filter((key) => wanted[key] === undefined && key in existing);
  const summary = [describe(added, next), ...removed.map((key) => `removed "${key}"`)]
    .filter(Boolean)
    .join(', ');
  if (
    !(await confirmEdit(
      session,
      `Update ${writer.display(file)}`,
      { file, content },
      'Apply this change?'
    ))
  ) {
    clack.log.info(`Left ${writer.display(file)} as it is.`);
    return;
  }
  const changed = writer.write(file, content);
  clack.log.success(
    changed
      ? `${writer.say(previous ? 'Updated' : 'Wrote', previous ? 'update' : 'write')} ${writer.display(file)}${summary ? ` ${color.muted(`(${summary})`)}` : ''}`
      : `${writer.display(file)} already has what Chromatic needs`
  );
}

/**
 * Whether init should add a "chromatic" script: none of the scripts runs a build, and none is
 * called "chromatic" already. Init never replaces one that runs something else, such as
 * `chromatic init`, and says so.
 *
 * @param scripts The package's scripts.
 * @param display The package.json, as shown to the user.
 */
function needsScript(scripts: Record<string, string> = {}, display: string) {
  if (chromaticScript(scripts)) return false;
  if (!scripts.chromatic) return true;
  clack.log.warn(
    `The "chromatic" script in ${display} doesn't run a build, so init leaves it as it is`
  );
  return false;
}

/**
 * Asks before adding a "chromatic" script to package.json.
 *
 * @param session The setup session.
 * @param file The package.json.
 * @param command What the script runs.
 *
 * @returns Whether init added it.
 */
async function scriptStep(session: Session, file: string, command: string, question: string) {
  const { writer } = session;
  const previous = readFileSync(file, 'utf8');
  const json = JSON.parse(previous);
  json.scripts = { ...json.scripts, chromatic: command };
  const content = rewriteJson(json, previous);
  if (!(await confirmEdit(session, 'Add a "chromatic" script', { file, content }, question))) {
    clack.log.info(`Left ${writer.display(file)} as it is.`);
    return false;
  }
  writer.write(file, content);
  clack.log.success(
    `${writer.say('Added', 'add')} a "chromatic" script ${color.muted(`(${command})`)} to ${writer.display(file)}`
  );
  return true;
}

/**
 * After a no to installing: without an install, a script can run the latest release. E2E tests
 * need their package installed, though, and the docs recommend installing the CLI alongside it.
 *
 * @param session The setup session.
 * @param project The project being set up.
 * @param dlx The package manager's npx, such as `pnpm dlx`.
 * @param declined What the user said no to.
 * @param declined.what The packages and script init would have added.
 * @param declined.addScript Whether that included a "chromatic" script.
 */
async function declinedInstall(
  session: Session,
  project: Project,
  dlx: string,
  { what, addScript }: { what: string; addScript: boolean }
) {
  const file = path.join(project.directory, 'package.json');
  if (addScript && project.framework === 'storybook') {
    const command = `${dlx} chromatic@latest`;
    await scriptStep(
      session,
      file,
      command,
      `Add a "chromatic" script that runs ${command} instead?`
    );
  } else {
    clack.log.info(
      `Left ${session.writer.display(file)} as it is. Add ${what} yourself, then install.`
    );
  }
}

/**
 * Adds the chromatic package (and the E2E package) and a "chromatic" script to package.json. When
 * the user doesn't want chromatic installed, a Storybook project can run the latest release
 * through the package manager's npx instead, so init offers just that script.
 *
 * @param session The setup session.
 * @param project The project being set up.
 * @param dlx The package manager's npx, such as `pnpm dlx`.
 *
 * @returns Whether to run the install.
 */
async function packageStep(session: Session, project: Project, dlx: string) {
  const { writer } = session;
  const file = path.join(project.directory, 'package.json');
  const display = writer.display(file);
  const previous = readFileSync(file, 'utf8');
  const json = JSON.parse(previous);
  const names = ['chromatic'];
  if (project.framework !== 'storybook') names.push(`@chromatic-com/${project.framework}`);
  const present = { ...json.dependencies, ...json.devDependencies };
  const missing = names.filter((name) => !present[name]);
  const existingScript = chromaticScript(json.scripts);
  const addScript = needsScript(json.scripts, display);
  if (missing.length === 0) {
    // A no to the script means no install either; with nothing to add, install in case an earlier
    // run's install failed.
    if (addScript) return scriptStep(session, file, 'chromatic', `Add it to ${display}?`);
    if (existingScript)
      clack.log.success(
        `${display} already has chromatic and a script that runs it ("${existingScript}")`
      );
    return true;
  }

  // The newest release the package manager's minimum release age lets it install, as storybook
  // init picks one; for chromatic, no newer than this CLI.
  const versions = await Promise.all(
    missing.map((name) =>
      installableVersion(
        name,
        project.directory,
        name === 'chromatic' ? pkg.version : undefined,
        session.gitOptions
      )
    )
  );
  json.devDependencies = {
    ...json.devDependencies,
    ...Object.fromEntries(
      missing.map((name, index) => [name, versions[index] ? `^${versions[index]}` : 'latest'])
    ),
  };
  if (addScript) json.scripts = { ...json.scripts, chromatic: 'chromatic' };
  const content = rewriteJson(json, previous);
  const what = `${missing.join(' and ')}${addScript ? ' and a "chromatic" script' : ''}`;
  const question = `Add ${what} to ${display}${session.flags.skipInstall ? '' : ', then install'}?`;
  if (await confirmEdit(session, `Install ${missing.join(' and ')}`, { file, content }, question)) {
    writer.write(file, content);
    clack.log.success(`${writer.say('Added', 'add')} ${what} to ${display}`);
    return true;
  }
  await declinedInstall(session, project, dlx, { what, addScript });
  return false;
}

async function installStep(session: Session, project: Project, packageManager: PackageManager) {
  const { command, args } = installCommand(packageManager);
  if (session.flags.skipInstall || session.flags.dryRun) {
    clack.log.info(`Skipped installing. Run ${color.cta(`${command} ${args.join(' ')}`)} later.`);
    return;
  }
  const spinner = clack.spinner();
  spinner.start(`Installing with ${command}`);
  try {
    // No stdin, so a package manager that wants to ask something fails instead of waiting.
    await execa(command, args, { cwd: project.directory, stdin: 'ignore', all: true });
    spinner.stop(`Installed with ${command}`);
  } catch (err) {
    // Yarn prints its errors to stdout.
    const output = String(err.all ?? err.stderr ?? err);
    const gate = releaseAgeFailure(output, `${command} ${args.join(' ')}`);
    if (gate) {
      spinner.error(gate.title);
      clack.log.message(gate.detail);
      throw new SubcommandFailure(gate.title, { exitCode: 1 });
    }
    spinner.error(
      `${command} install failed; your package.json changes are kept. Run it yourself to see why.`
    );
    clack.log.message(color.muted(output.split('\n').slice(-6).join('\n')));
    throw new SubcommandFailure(`${command} install failed`, { exitCode: 1 });
  }
}

/**
 * The root of the repository init runs in. Outside one, init stops: Chromatic picks baselines from
 * git history.
 */
async function gitRootOrStop(gitOptions: GitOptions | undefined) {
  const gitRoot = await findGitRoot(process.cwd(), gitOptions);
  if (gitRoot) return gitRoot;
  clack.log.error(
    'This folder is not in a git repository. Chromatic uses git history to pick baselines.'
  );
  clack.log.info(`Run ${color.cta('git init')} and commit, then run this again.`);
  throw new SubcommandFailure('Not a git repository', { exitCode: 1 });
}

/** Asks before adding Chromatic's log files to the repository's .gitignore. */
async function gitignoreStep(session: Session) {
  const { writer } = session;
  const gitignore = gitignoreAdditions(session.gitRoot, GITIGNORE_ENTRIES);
  const ignored = gitignore.missing.join(', ');
  if (gitignore.missing.length === 0) return;
  const question = `Add Chromatic's log files to ${writer.display(gitignore.file)}?`;
  if (!(await confirmEdit(session, `Add ${ignored} to .gitignore`, gitignore, question))) return;
  writer.write(gitignore.file, gitignore.content);
  clack.log.success(
    `${writer.say('Added', 'add')} ${ignored} to ${writer.display(gitignore.file)}`
  );
}

const problemsIn = (checks: Check[]) => checks.filter((c) => c.status !== 'pass');

/**
 * Runs doctor's checks on the project init set up, with its stats, registry and Chromatic lookups,
 * on the token init used. Asks to build Storybook as doctor does, once TurboSnap is on. In a
 * terminal it offers doctor's fixes; without one, or with --yes, it only reports them, like doctor
 * without --fix.
 *
 * @param session The setup session.
 * @param project The project init set up.
 * @param installAccepted Whether the user let init change package.json and install.
 * @param runFrom The project's folder from where init ran, which doctor's commands name.
 *
 * @returns Whether a check failed.
 */
async function closingChecks(
  session: Session,
  project: Project,
  installAccepted: boolean,
  runFrom: string
) {
  process.chdir(project.directory);
  // This CLI's version, since npx would run an older installed chromatic, which may lack doctor.
  const doctorHint = (...extra: string[]) =>
    doctorCommand([], ['--project', runFrom, ...extra], `chromatic@${pkg.version}`);
  // When init prompts, after a no to installing, or with --skip-install, don't offer to again.
  const packageJson = path.join(project.directory, 'package.json');
  const unwanted = (fix: Fix) =>
    (!installAccepted && fix.edits.some((edit) => edit.file === packageJson)) ||
    (!!session.flags.skipInstall && !!fix.install);
  const recheck = withStorybookBuild(
    async (statsFile) => {
      const results = await collectChecks(project.directory, [], session.token, statsFile);
      return results.map((check): Check => {
        const { fix, ...rest } = check;
        return fix && session.interactive && unwanted(fix) ? rest : check;
      });
    },
    {
      build: false,
      ask: session.interactive,
      rerun: doctorHint('--build-storybook'),
    }
  );
  let checks = await recheck();
  clack.log.step(`Checked the setup: ${summarize(checks)}`);
  printChecks(problemsIn(checks));
  if (!session.interactive) printFixCommands(checks, (id) => doctorHint('--apply', id));
  if (session.interactive && checks.some((c) => c.fix)) {
    checks = await applyFixes(recheck, {
      cwd: project.directory,
      yes: false,
      terminal: true,
      applyCommand: (id) => doctorHint('--apply', id),
    });
    const left = problemsIn(checks);
    clack.log.step(`Checked again: ${summarize(checks)}`);
    printChecks(left);
  }
  return checks.some((c) => c.status === 'fail');
}

/**
 * The command that runs Chromatic in the project: its "chromatic" script, else the package
 * manager's npx. A dry run didn't write the script it would add.
 */
function chromaticCommand(project: Project, packageManager: PackageManager, dryRun: boolean) {
  const commands = PACKAGE_MANAGER_COMMANDS[packageManager];
  const scripts = readJson(path.join(project.directory, 'package.json'))?.scripts;
  const script =
    chromaticScript(scripts) ?? (dryRun && !scripts?.chromatic ? 'chromatic' : undefined);
  return script ? commands.run(script) : `${commands.dlx} chromatic`;
}

/** Ends init's frame with how it went and how to run the first build, here and in CI. */
function closingMessage(dryRun: boolean, failed: boolean, runFrom: string, run: string) {
  let closing = color.success(
    dryRun ? 'Dry run finished. Nothing was written.' : 'Chromatic is set up.'
  );
  if (failed)
    closing = color.error('Chromatic is set up, but a check failed. Fix it, then run doctor.');
  clack.outro(
    [
      closing,
      '',
      `Run ${color.cta(runFrom === '.' ? run : `cd ${runFrom} && ${run}`)} to create your first baselines.`,
      `Then run it in CI on every push, with the token as CHROMATIC_PROJECT_TOKEN: ${color.cta('https://www.chromatic.com/docs/ci')}`,
      skillsHint(failed),
    ]
      .filter((line) => line !== undefined)
      .join('\n')
  );
}

/** `chromatic init`: a step-by-step setup modeled on `storybook init`. */
export async function main(argv: string[]) {
  const { flags } = parseCommand(createInitCommand(), argv);
  const startDirectory = process.cwd();
  const interactive = canAsk(flags);
  const dryRun = !!flags.dryRun;

  // Same frame title as the main command, with what this command does on the line below.
  clack.intro(`Chromatic CLI v${pkg.version}`);
  clack.log.message(
    color.muted(`init · setting up Chromatic${dryRun ? ' (dry run: nothing will be written)' : ''}`)
  );

  // A config file here may set gitTimeout, as when init runs again.
  const gitOptions = await configGitOptions();
  const gitRoot = await gitRootOrStop(gitOptions);
  const session: Session = {
    gitRoot,
    interactive,
    writer: new FileWriter(dryRun, process.cwd()),
    flags,
    gitOptions,
  };

  const projects = findProjects(gitRoot, await listProjectFiles(gitRoot, gitOptions));
  const project = await pickProject(session, projects);
  const packageManager = await detectPackageManager(project.directory, gitRoot);
  clack.log.info(
    `Package manager: ${PACKAGE_MANAGER_COMMANDS[packageManager].label} ${color.muted('·')} chromatic ${pkg.version} ${color.muted('·')} Node ${process.versions.node}`
  );

  await tokenStep(session, project);
  await configStep(session, project);
  // Install even when package.json already had everything: an earlier run's install may have failed.
  const installAccepted = await packageStep(
    session,
    project,
    PACKAGE_MANAGER_COMMANDS[packageManager].dlx
  );
  if (installAccepted) await installStep(session, project, packageManager);
  await gitignoreStep(session);

  const runFrom = relativeOrDot(startDirectory, project.directory);
  if (dryRun) {
    clack.log.info(
      `Skipped the setup check in a dry run. Run ${color.cta('npx chromatic doctor')} afterwards.`
    );
  }
  const failed = !dryRun && (await closingChecks(session, project, installAccepted, runFrom));
  closingMessage(dryRun, failed, runFrom, chromaticCommand(project, packageManager, dryRun));
  // Exit like doctor, so CI doesn't take a setup that can't build for a working one.
  if (failed) throw new SubcommandFailure('Some checks failed', { exitCode: 1 });
}
