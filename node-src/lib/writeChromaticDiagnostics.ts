import { mkdirSync, rmSync } from 'fs';
import jsonfile from 'jsonfile';
import path from 'path';

import { Context } from '../types';
import wroteReport from '../ui/messages/info/wroteReport';
import { getPatchBuildRestorePoint } from './patchBuildRestorePoint';
import { getSecrets, redact, scrubSecrets } from './utilities';

const { writeFile } = jsonfile;

/**
 * Extract important information from ctx, sort it and output into a json file
 *
 * @param ctx The context set when executing the CLI.
 */
export async function writeChromaticDiagnostics(ctx: Context) {
  if (!ctx.options.diagnosticsFile) {
    return;
  }

  try {
    // Ensure the parent directory exists before writing file
    mkdirSync(path.dirname(ctx.options.diagnosticsFile), { recursive: true });

    await writeFile(ctx.options.diagnosticsFile, getDiagnostics(ctx), { spaces: 2 });
    ctx.log.info(wroteReport(ctx.options.diagnosticsFile, 'Chromatic diagnostics'));
  } catch (error) {
    ctx.log.error(error);
  }
}

/**
 * Remove the diagnostics file we wrote during the run. Used to clean up a diagnostics file that
 * was enabled implicitly (e.g. for metadata upload) rather than requested by the user.
 *
 * @param ctx The context set when executing the CLI.
 */
export function removeChromaticDiagnostics(ctx: Context) {
  if (!ctx.options.diagnosticsFile) {
    return;
  }

  try {
    rmSync(ctx.options.diagnosticsFile, { force: true });
  } catch (error) {
    ctx.log.error(error);
  }
}

/**
 * Extract diagnostic information for the Chromatic diagnostics file.
 *
 * @param ctx The context set when executing the CLI.
 *
 * @returns An object containing all information for the Chromatic diagnostics file.
 */
function getDiagnostics(ctx: Context) {
  // Drop some fields that are not useful to have and redact sensitive fields. The analytics
  // client holds the authenticated GraphQL client, and originalArgv may contain a raw token.
  // Tokens can also appear inside other strings, such as a package.json script. The branch
  // decisions stay out so the file keeps the schema it had before they existed.
  const {
    analytics,
    argv,
    branchDecisions,
    client,
    env,
    help,
    http,
    log,
    pkg,
    repository,
    ...rest
  } = ctx;
  // `--patch-build`'s restore point isn't on the context, so add it to keep it in the file.
  const restorePoint = getPatchBuildRestorePoint(ctx);
  const data = scrubSecrets(
    redact({ ...rest, restorePoint }, 'originalArgv', 'projectToken', 'reportToken', 'userToken'),
    getSecrets(ctx)
  );

  // Sort top-level fields alphabetically
  return Object.fromEntries(
    Object.keys(data)
      .sort((a, b) => a.localeCompare(b))
      .map((key) => [key, data[key]])
  );
}
