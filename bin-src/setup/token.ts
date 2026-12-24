import * as clack from '@clack/prompts';

import { projectEnvironment } from '../../node-src/lib/projectToken';
import { resolveOptions } from '../../node-src/options';
import { CLI_COLORS as color } from '../../node-src/renderer/engine/clack/colors';
import { SubcommandFailure } from '../subcommandFailure';
import { existingConfig, type Project } from './detect';
import { type GitOptions } from './git';
import { lookUpToken, projectHex } from './projectId';
import { answered, FileWriter, tokenEnvironmentEdits } from './shared';

/** State shared by init's steps. */
export interface Session {
  gitRoot: string;
  interactive: boolean;
  writer: FileWriter;
  flags: Record<string, any>;
  /** Options with the `gitTimeout` from the config file where init runs, if it sets one. */
  gitOptions?: GitOptions;
  /** The project token's project, as Project:<id>, when Chromatic told. */
  projectId?: string;
  /** The project token init uses, which the closing checks use too. */
  token?: string;
}

/**
 * Asks for the project token, offering Enter to use the one a build would use when there is one.
 *
 * @param offered The token a build would use, unless it was already rejected.
 * @param where Where that token is set, such as CHROMATIC_PROJECT_TOKEN.
 *
 * @returns The token, and whether it's the offered one, which is already set somewhere.
 */
async function askForToken(offered: string | undefined, where: string) {
  // Still ask when a token is set: in a repo with several Storybooks it may be another
  // project's token. Show only its last characters, so people can tell which one it is.
  const ending = offered?.slice(-4);
  // On Enter in an untouched empty box, Clack validates undefined, then returns ''.
  const answer: string | undefined = answered(
    await clack.password({
      message: offered
        ? `Paste your project token, or press Enter to use ${where} ${color.muted(`(ends in …${ending})`)}`
        : 'Paste your project token',
      validate: (value) =>
        value?.trim() || offered
          ? undefined
          : 'Paste a token, or press Ctrl+C and pass --project-token later.',
    })
  );
  const typed = (answer || '').trim();
  if (typed) return { token: typed, wasOffered: false };
  clack.log.info(`Using ${where} (ends in …${ending}).`);
  return { token: offered as string, wasOffered: true };
}

/**
 * Checks a token with Chromatic, showing the result in a spinner, and keeps the project Chromatic
 * says it's for.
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
 * The tokens a build from the project would use: with init's --project-token, and without it,
 * which the prompt offers.
 *
 * @param project The project being set up.
 * @param projectToken The --project-token flag, if any.
 *
 * @returns `chosen`, the token a build uses with the flag and where it comes from; `offered`, the
 * one it uses without the flag; and `where`, that one's source as the prompt names it.
 */
function tokensABuildUses(project: Project, projectToken?: string) {
  // A build rejects a projectToken that isn't a string; the closing check reports it.
  const fromConfig = existingConfig(project.directory).parsed?.projectToken;
  const configToken = typeof fromConfig === 'string' ? fromConfig : undefined;
  const environment = projectEnvironment(project.directory);
  const tokenFrom = (flagToken?: string) => {
    const { options, sources } = resolveOptions({
      argv: [],
      flags: { projectToken: flagToken },
      configuration: { projectToken: configToken },
      env: environment,
    });
    return options.projectToken
      ? { token: options.projectToken, source: sources.projectToken }
      : undefined;
  };
  const chosen = tokenFrom(projectToken);
  const unflagged = tokenFrom();
  const where =
    unflagged?.source === 'config' ? 'projectToken in the config file' : 'CHROMATIC_PROJECT_TOKEN';
  return { chosen, offered: unflagged?.token, where };
}

/**
 * Asks for the token until Chromatic doesn't reject one.
 *
 * @returns The token, and whether it's the offered one, which is already set somewhere.
 */
async function askUntilAccepted(session: Session, offered: string | undefined, where: string) {
  clack.log.info(
    `Find your project token on your project's Manage page: ${color.cta('https://www.chromatic.com/start')}`
  );
  let offering = offered;
  for (;;) {
    const asked = await askForToken(offering, where);
    if (!(await rejected(session, asked.token))) {
      return { token: asked.token, given: asked.wasOffered };
    }
    // Don't offer Enter for that token again once Chromatic has rejected it.
    if (asked.wasOffered) offering = undefined;
  }
}

/**
 * Picks the token: the one from --project-token, else one asked for in a terminal, else the one a
 * build would use.
 *
 * @returns The token, and `given`, true when there's nothing to offer to save: the token is set
 * somewhere already, or there's no terminal to ask in. Nothing when there's no token.
 */
async function pickToken(session: Session, project: Project) {
  const { chosen, offered, where } = tokensABuildUses(project, session.flags.projectToken);
  if (chosen?.source === 'flag') {
    clack.log.info('Using the project token from --project-token.');
    return { token: chosen.token, given: !session.interactive || chosen.token === offered };
  }
  if (session.interactive) return askUntilAccepted(session, offered, where);
  if (chosen) {
    clack.log.info(`Using ${where} (ends in …${chosen.token.slice(-4)}).`);
    return { token: chosen.token, given: true };
  }
  clack.log.warn('No project token. Set CHROMATIC_PROJECT_TOKEN before running Chromatic.');
  return undefined;
}

/** Asks to save the token in a gitignored .env, and saves it there on a yes. */
async function offerToSaveToken(session: Session, project: Project, token: string) {
  const { writer } = session;
  const save = answered(
    await clack.confirm({
      message: 'Save it in a gitignored .env for local runs?',
      initialValue: true,
    })
  );
  if (!save) return;
  const saved = await tokenEnvironmentEdits(
    session.gitRoot,
    project.directory,
    token,
    session.gitOptions
  );
  if (!saved.edits) {
    clack.log.warn(`Didn't save the token: ${saved.reason}.`);
    return;
  }
  for (const edit of saved.edits) writer.write(edit.file, edit.content);
  const environmentFile = saved.edits[0].file;
  clack.log.success(
    `${writer.say('Saved', 'save')} the token to ${writer.display(environmentFile)} ${color.muted('(gitignored, never committed)')}`
  );
}

/**
 * Gets the project token, checks it with Chromatic, and in a terminal offers to save a typed one,
 * or one from --project-token, in .env. When Chromatic rejects a token picked at the prompt, init
 * asks again; when it rejects any other token, the run stops.
 */
export async function tokenStep(session: Session, project: Project) {
  const picked = await pickToken(session, project);
  if (!picked) return;
  // Nobody can correct a token passed as a flag or read without a terminal, so stop.
  // The interactive prompt already checked its token.
  const checked = session.interactive && !session.flags.projectToken;
  if (!checked && (await rejected(session, picked.token))) {
    throw new SubcommandFailure('Invalid project token', { exitCode: 1 });
  }

  session.token = picked.token;
  // Offer to save only a token the user typed or passed as a flag, and only in a terminal.
  if (!picked.given) await offerToSaveToken(session, project, picked.token);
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
