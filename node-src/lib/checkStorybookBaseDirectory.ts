import * as fs from 'fs';
import pLimit from 'p-limit';
import path from 'path';

import { getRepositoryRoot } from '../git';
import { Context, Stats } from '../types';
import { invalidStorybookBaseDirectory } from '../ui/messages/errors/invalidStorybookBaseDirectory';
import { turboSnapDisabledVitest } from '../ui/messages/errors/turboSnapDisabledVitest';
import { exitCodes, TaskFailure } from './setExitCode';

const invalidOptions = { exitCode: exitCodes.INVALID_OPTIONS, userError: true };

/**
 * Ensure the base directory for Storybook is setup correctly before running TurboSnap.
 *
 * @param ctx The logger, options and repository.
 * @param stats The stats file information from the project's builder (Webpack, for example).
 *
 * @throws {TaskFailure} With `INVALID_OPTIONS`, when the Vitest run produced no source modules or
 * none of the source modules exist under the Storybook base directory.
 */
export async function checkStorybookBaseDirectory(
  ctx: Pick<Context, 'log' | 'options' | 'repository'>,
  stats: Stats
) {
  const repositoryRoot = await getRepositoryRoot(ctx.repository);

  if (!repositoryRoot) {
    throw new Error('Failed to determine repository root');
  }

  // Assume CWD if no storybookBaseDir is provided
  const { storybookBaseDir: storybookBaseDirectory = path.relative(repositoryRoot, '') } =
    ctx.options;

  // Find all js(x)/ts(x) files in stats that are not in node_modules, and are not Storybook's virtual files
  const sourceModuleFiles = stats.modules.filter(
    (module: any) =>
      !module.name.includes('node_modules') &&
      module.name !== './storybook-stories.js' && // builder-webpack5 virtual file
      /\.(js|jsx|ts|tsx)$/.test(module.name)
  );

  // This can happen if `vitest run` is run without the chromaticPlugin({ turboSnap: true })
  // and `chromatic --vitest --only-changed` is run afterwards.
  if (ctx.options.vitest && sourceModuleFiles.length === 0) {
    throw new TaskFailure(turboSnapDisabledVitest(), invalidOptions);
  }

  // GitHub Actions seems to have a default ulimit of 1024, so we limit concurrency to stay under
  const limitConcurrency = pLimit(1000);

  // Check if any of the source module files exist in the storybookBaseDir
  try {
    await Promise.any(
      sourceModuleFiles.map((file) => {
        return limitConcurrency(() => {
          const absolutePath = path.join(repositoryRoot, storybookBaseDirectory, file.name);
          return new Promise((resolve, reject) =>
            fs.access(absolutePath, (err) => {
              if (err) {
                ctx.log.debug('Not found:', absolutePath);
                reject();
              } else {
                resolve(true);
              }
            })
          );
        });
      })
    );
  } catch {
    ctx.log.debug(`Invalid storybookBaseDir: ${storybookBaseDirectory}`);
    throw new TaskFailure(invalidStorybookBaseDirectory(), invalidOptions);
  }
}
