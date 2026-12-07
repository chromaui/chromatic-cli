import * as clack from '@clack/prompts';

import { SubcommandFailure } from '../subcommandFailure';
import type { Project } from './detect';
import { lookUpToken, projectHex } from './projectId';
import { answered, color, FileWriter, tokenEnvironmentEdits } from './shared';

/** State shared by init's steps. */
export interface Session {
  gitRoot: string;
  interactive: boolean;
  writer: FileWriter;
  flags: Record<string, any>;
  /** The project token's project, as Project:<id>, when Chromatic told. */
  projectId?: string;
  /** The project token init uses, which the closing checks use too. */
  token?: string;
}

/**
 * Asks for the project token, offering Enter to use CHROMATIC_PROJECT_TOKEN when it's set.
 *
 * @param fromEnvironment The token in CHROMATIC_PROJECT_TOKEN, unless it was already rejected.
 *
 * @returns The token, and whether it came from the environment.
 */
async function askForToken(fromEnvironment: string | undefined) {
  // Still ask when the variable is set: in a repo with several Storybooks it may be another
  // project's token. Show only its last characters, so people can tell which one it is.
  const ending = fromEnvironment?.slice(-4);
  // Clack returns undefined, not an empty string, when Enter is pressed on an empty box.
  const answer: string | undefined = answered(
    await clack.password({
      message: fromEnvironment
        ? `Paste your project token, or press Enter to use CHROMATIC_PROJECT_TOKEN ${color.muted(`(ends in …${ending})`)}`
        : 'Paste your project token',
      validate: (value) =>
        value?.trim() || fromEnvironment
          ? undefined
          : 'Paste a token, or press Ctrl+C and pass --project-token later.',
    })
  );
  const typed = (answer || '').trim();
  if (typed) return { token: typed, fromEnvironment: false };
  clack.log.info(`Using CHROMATIC_PROJECT_TOKEN (ends in …${ending}).`);
  return { token: fromEnvironment as string, fromEnvironment: true };
}

/**
 * Checks a token with Chromatic, showing the result in a spinner, and keeps the project Chromatic
 * says it's for.
 *
 * @param session The init run.
 * @param token The project token.
 *
 * @returns Whether Chromatic rejected it.
 */
async function rejected(session: Session, token: string) {
  const spinner = clack.spinner();
  spinner.start('Checking the token with Chromatic');
  const { status, projectId } = await lookUpToken(token);
  if (status === 'invalid') {
    spinner.error("Chromatic doesn't know this token. Check it on your project's Manage page.");
    return true;
  }
  session.projectId = projectId;
  spinner.stop(
    status === 'valid' ? 'Token works' : "Couldn't reach Chromatic to check the token; continuing"
  );
  return false;
}

/**
 * Gets the project token, checks it with Chromatic, and in a terminal offers to save a typed one,
 * or one from --project-token, in .env.
 * In a terminal, a token Chromatic rejects is asked for again; otherwise it stops the run.
 *
 * @param session The init run.
 * @param project The project being set up.
 */
// eslint-disable-next-line complexity, max-statements -- prototype; split into smaller steps if this ships
export async function tokenStep(session: Session, project: Project) {
  const { flags, interactive, writer } = session;
  let fromEnvironment = process.env.CHROMATIC_PROJECT_TOKEN?.trim() || undefined;
  // True when there's nothing to offer to save: the token came from the environment, so it's set
  // somewhere already, or there's no terminal to ask in.
  let given = false;
  let token: string;
  if (flags.projectToken) {
    clack.log.info('Using the project token from --project-token.');
    token = flags.projectToken;
    given = !interactive || token === fromEnvironment;
  } else if (interactive) {
    clack.log.info(
      `Find your project token on your project's Manage page: ${color.cta('https://www.chromatic.com/start')}`
    );
    for (;;) {
      const asked = await askForToken(fromEnvironment);
      if (!(await rejected(session, asked.token))) {
        token = asked.token;
        given = asked.fromEnvironment;
        break;
      }
      // Don't offer Enter for the variable again once Chromatic has rejected it.
      if (asked.fromEnvironment) fromEnvironment = undefined;
    }
  } else if (fromEnvironment) {
    clack.log.info(`Using CHROMATIC_PROJECT_TOKEN (ends in …${fromEnvironment.slice(-4)}).`);
    token = fromEnvironment;
    given = true;
  } else {
    clack.log.warn('No project token. Set CHROMATIC_PROJECT_TOKEN before running Chromatic.');
    return;
  }
  // Nobody can correct a token passed as a flag or read without a terminal, so stop.
  // The interactive prompt already checked its token.
  const checked = interactive && !flags.projectToken;
  if (!checked && (await rejected(session, token))) {
    throw new SubcommandFailure('Invalid project token', { exitCode: 1 });
  }

  session.token = token;
  // Offer to save only a token the user typed or passed as a flag, and only in a terminal.
  if (given) return;
  const save = answered(
    await clack.confirm({
      message: 'Save it in a gitignored .env for local runs?',
      initialValue: true,
    })
  );
  if (!save) return;
  const saved = tokenEnvironmentEdits(session.gitRoot, project.directory, token);
  if (!saved.edits) {
    clack.log.warn(`Didn't save the token: ${saved.reason}.`);
    return;
  }
  for (const edit of saved.edits) writer.write(edit.file, edit.content);
  const environmentFile = saved.edits[0].file;
  clack.log.success(
    `${writer.say('Saved', 'save')} the token to ${writer.display(environmentFile)} ${color.muted('(gitignored, never committed)')}`
  );
  // The CLI read .env before init wrote it, so set the variable for the checks that follow, the
  // way dotenv would: a value already in the environment wins.
  process.env.CHROMATIC_PROJECT_TOKEN ??= token;
}

/**
 * The token's project ID for the config file, which Chromatic's addon and MCP server read. A
 * projectId already in the file stays: init warns when it's another project's, and the closing
 * check reports one that isn't a project ID.
 *
 * @param session The setup session.
 * @param session.projectId The project Chromatic said the token is for.
 * @param session.writer Shows the file's path.
 * @param file The config file.
 * @param parsed The config file's contents, if it parses.
 *
 * @returns The projectId to set, or nothing.
 */
export function projectIdValue(
  { projectId, writer }: Session,
  file: string,
  parsed?: Record<string, any>
) {
  if (!projectId) return {};
  const existing = parsed?.projectId;
  if (existing === undefined) return { projectId };
  const kept = typeof existing === 'string' ? projectHex(existing) : undefined;
  if (kept && kept !== projectHex(projectId)) {
    clack.log.warn(
      `${writer.display(file)} has "projectId": "${existing}", but the project token is for ${projectId}. Check that both are this project's.`
    );
  }
  return {};
}
