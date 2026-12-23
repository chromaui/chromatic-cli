import { allowPnpRuntime } from '@cli/installedPackages';
import { getE2EPackage } from '@cli/turbosnap/e2ePackage';
import {
  buildManifest,
  readIndexedStoryFiles,
  serializeManifest,
} from '@cli/turbosnap/v2/manifest';
import { realProjectFiles } from '@cli/turbosnap/v2/projectFiles';
import { existsSync } from 'fs';
import path from 'path';

import { getRepositoryRoot, GitTimeout, openRepository } from '../node-src/git';
import { getStorybookProjectRoot } from '../node-src/lib/getStorybookProjectRoot';
import { createLogger } from '../node-src/lib/log';
import { parseCommand } from '../node-src/lib/parseCommand';
import { readStatsFile } from '../node-src/lib/turbosnap/stats/readStatsFile';
import { createTurbosnapManifestCommand } from './commands';

/**
 * Utility to build the TurboSnap v2 manifest from a preview-stats.json and print it to stdout.
 *
 * Command:
 *   chromatic turbosnap-manifest [-s|--stats-file] [-b|--storybook-base-dir] [-c|--config-dir] [--static-dir] [--externals] [-u|--untraced] [--vitest]
 *
 * Usage example:
 *   npx chromatic turbosnap-manifest -b packages/ui > turbosnap-manifest.json
 *
 * The command flags have sensible defaults so the user may not need to supply too many flags.
 * Likely, the most used flag is going to be `--storybook-base-dir`/`-b` for monorepos.
 *
 * Because the manifest hashes files off disk, run this in the repo that produced the original
 * `preview-stats.json` file.
 */

/**
 * The main entrypoint for `chromatic turbosnap-manifest`.
 *
 * @param argv A list of arguments passed.
 *
 * @returns Nothing
 */
export async function main(argv: string[]) {
  allowPnpRuntime();
  const command = createTurbosnapManifestCommand();
  const { flags } = parseCommand(command, argv);

  // Errors go to stderr, and info/debug logs are suppressed at this level, so the manifest JSON is
  // the only thing on stdout.
  const log = createLogger({}, { logPrefix: '', logLevel: 'error' });

  const repository = openRepository({ log, timeout: GitTimeout.default() });
  const gitRoot = await getRepositoryRoot(repository);
  const projectRoot = getStorybookProjectRoot({
    storybookBaseDir: flags.storybookBaseDir,
    gitRootPath: gitRoot,
  });

  // The stats file is the one input with no default that works everywhere, so a project whose
  // Storybook builds elsewhere hits this first. Name the path we looked at and repeat the flags,
  // rather than leaving the user with a bare ENOENT.
  const statsPath = path.resolve(projectRoot, flags.statsFile);
  // eslint-disable-next-line no-restricted-syntax -- A pipe or device can carry the stats, so anything at the path counts; a folder fails on read with EISDIR.
  if (!existsSync(statsPath)) {
    throw new Error(`No stats file at ${statsPath}\n\n${command.helpInformation()}`);
  }

  const e2ePackage = getE2EPackage({ vitest: flags.vitest });
  const projectFiles = realProjectFiles({ log, repository });
  const manifest = await buildManifest(await readStatsFile(statsPath), {
    log,
    projectRoot,
    gitRoot,
    untraced: flags.untraced ?? [],
    configDir: path.resolve(projectRoot, flags.configDir),
    e2ePackage,
    // Read from beside the stats, so `build-archive-storybook` must write both to one directory, as
    // the help says; elsewhere, stories the stats leave out go unreported.
    indexedStoryFiles: e2ePackage
      ? readIndexedStoryFiles(path.dirname(statsPath), projectFiles)
      : undefined,
    staticDirs: (flags.staticDir?.split(',') ?? []).map((directory) =>
      path.resolve(projectRoot, directory)
    ),
    externals: flags.externals ?? [],
    projectFiles,
  });

  process.stdout.write(JSON.stringify(serializeManifest(manifest), undefined, 2));
}
