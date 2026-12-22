import { getDependentStoryFiles } from '@cli/turbosnap/v1';
import path from 'path';

import { getRepositoryRoot, GitTimeout, openRepository } from '../node-src/git';
import { createLogger } from '../node-src/lib/log';
import { parseCommand } from '../node-src/lib/parseCommand';
import { posix } from '../node-src/lib/posix';
import { readStatsFile } from '../node-src/lib/turbosnap/stats/readStatsFile';
import { isPackageManifestFile } from '../node-src/lib/utilities';
import { Context } from '../node-src/types';
import { createTraceCommand } from './commands';

/**
 * Utility to trace a set of changed file paths to dependent story files using a Webpack stats file.
 * Given a list of "changed" file paths, it returns a set of story files that depend on any of the
 * changed files. This report is also available when running a build by passing `--trace-changed`.
 *
 * Command:
 *   chromatic trace [-b|--base-dir] [-c|--config-dir] [-s|--stats-file] [-u|--untraced] [-m|--mode] [<changed files>...]
 *
 * Usage example:
 *   npx chromatic trace -s ./path/to/preview-stats.json ./src/button.js ./src/header.js
 *
 * Example output:
 *   ℹ Traced 2 changed files to 1 potentially affected story file:
 *   — src/button.js [changed]
 *     ∟ src/button.stories.tsx
 *       ∟ [story index]
 *
 * You can set the --mode (-m) flag to change the verbosity:
 *   - compact: prints only the list of dependent story files, not how they're connected
 *   - expanded: prints the underlying files for each bundle
 *
 * You can generate a preview-stats.json like so (requires Storybook >=6.3):
 *   npx build-storybook --webpack-stats-json
 */

/**
 * The main entrypoint for `chromatic trace`.
 *
 * @param argv A list of arguments passed.
 */
export async function main(argv: string[]) {
  const { flags, input } = parseCommand(createTraceCommand(), argv);

  const log = createLogger({}, { logPrefix: '', logLevel: 'info' });
  const gitRoot = await getRepositoryRoot(openRepository({ log, timeout: GitTimeout.default() }));
  const projectRoot = path.resolve(gitRoot, flags.storybookBaseDir);
  const ctx: Context = {
    log,
    options: {
      storybookBaseDir: flags.storybookBaseDir,
      storybookConfigDir: flags.storybookConfigDir,
      untraced: flags.untraced,
      traceChanged: flags.mode || true,
    },
    git: {
      rootPath: gitRoot,
    },
    storybook: {
      projectRoot,
      configDir: path.resolve(projectRoot, flags.storybookConfigDir),
      staticDirs: [],
    },
  } as any;
  const stats = await readStatsFile(flags.statsFile);
  // Changed files are matched against POSIX paths relative to the repository root, so normalize
  // each one (absolute, `./`-prefixed or plain) to that form or it silently matches nothing.
  const changedFiles = input.map((f) => posix(path.relative(gitRoot, path.resolve(gitRoot, f))));

  const packageManifestFile = changedFiles.find((item) => isPackageManifestFile(item));
  if (packageManifestFile) {
    throw new Error(
      `Unable to trace package manifest file (${packageManifestFile}) as that would require diffing file contents.`
    );
  }

  await getDependentStoryFiles(ctx, stats, flags.statsFile, changedFiles);
}
