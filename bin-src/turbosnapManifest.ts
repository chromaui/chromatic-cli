import { allowPnpRuntime } from '@cli/installedPackages';
import { getE2EPackage } from '@cli/turbosnap/e2ePackage';
import {
  buildManifest,
  readIndexedStoryFiles,
  serializeManifest,
} from '@cli/turbosnap/v2/manifest';
import { realProjectFiles } from '@cli/turbosnap/v2/projectFiles';
import { existsSync } from 'fs';
import meow from 'meow';
import path from 'path';

import { getRepositoryRoot } from '../node-src/git/git';
import { getStorybookProjectRoot } from '../node-src/lib/getStorybookProjectRoot';
import { createLogger } from '../node-src/lib/log';
import { meowImportMeta } from '../node-src/lib/meowImportMeta';
import { readStatsFile } from '../node-src/tasks/readStatsFile';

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

const { STORYBOOK_BASE_DIR } = process.env;

/**
 * The main entrypoint for `chromatic turbosnap-manifest`.
 *
 * @param argv A list of arguments passed.
 *
 * @returns Nothing
 */
export async function main(argv: string[]) {
  allowPnpRuntime();
  const cli = meow(
    `
    Usage
      $ chromatic turbosnap-manifest [-s|--stats-file] [-b|--storybook-base-dir] [-c|--config-dir] [--static-dir] [--externals] [-u|--untraced] [--vitest]

    Options
      --stats-file, -s <filepath>           Path to preview-stats.json, relative to the Storybook project root. (default: 'storybook-static/preview-stats.json')
      --storybook-base-dir, -b <dirname>    Relative path from repository root to Storybook project root. Alternatively, set STORYBOOK_BASE_DIR. Use when your Storybook is located in a subdirectory of your repository. (default: the current directory)
      --config-dir, -c <dirname>            Storybook config directory, relative to the Storybook project root. (default: '.storybook')
      --static-dir <dirnames>               Comma-separated static directories, relative to the Storybook project root. (default: none)
      --externals <glob>                    Glob of files that disable TurboSnap when changed, relative to the repository root. Can be specified multiple times. (default: none)
      --untraced, -u <glob>                 Glob of files to disregard, with their dependencies, when tracing dependent stories, relative to the repository root. Can be specified multiple times. (default: none)
      --vitest                              Build the manifest of a 'chromatic --vitest' build, whose Storybook ships inside @chromatic-com/vitest. Does not sweep --config-dir, but still counts files under it in the graph as preview. Run 'build-archive-storybook --stats-json=storybook-static --output-dir=storybook-static' first: the stories the stats leave out are found through the index.json beside the stats file, and the stats Vitest writes to .vitest/chromatic have none. (default: false)
    `,
    {
      importMeta: meowImportMeta,
      argv,
      description: 'Build the TurboSnap 2.0 manifest from a stats file',
      flags: {
        statsFile: {
          type: 'string',
          shortFlag: 's',
          default: 'storybook-static/preview-stats.json',
        },
        storybookBaseDir: {
          type: 'string',
          shortFlag: 'b',
          // meow rejects an undefined default, and there is no static one: an unset base directory
          // means the current directory, which is resolved in the handler.
          ...(STORYBOOK_BASE_DIR && { default: STORYBOOK_BASE_DIR }),
        },
        configDir: {
          type: 'string',
          shortFlag: 'c',
          default: '.storybook',
        },
        staticDir: {
          type: 'string',
        },
        externals: {
          type: 'string',
          isMultiple: true,
        },
        untraced: {
          type: 'string',
          shortFlag: 'u',
          isMultiple: true,
        },
        vitest: {
          type: 'boolean',
          default: false,
        },
      },
    }
  );

  // Errors go to stderr, and info/debug logs are suppressed at this level, so the manifest JSON is
  // the only thing on stdout.
  const log = createLogger({}, { logPrefix: '', logLevel: 'error' });

  const gitRoot = await getRepositoryRoot({ log, options: {} });
  const projectRoot = getStorybookProjectRoot({
    storybookBaseDir: cli.flags.storybookBaseDir,
    gitRootPath: gitRoot,
  });

  // The stats file is the one input with no default that works everywhere, so a project whose
  // Storybook builds elsewhere hits this first. Name the path we looked at and repeat the flags,
  // rather than leaving the user with a bare ENOENT.
  const statsPath = path.resolve(projectRoot, cli.flags.statsFile);
  if (!existsSync(statsPath)) {
    throw new Error(`No stats file at ${statsPath}\n\n${cli.help}`);
  }

  const e2ePackage = getE2EPackage({ vitest: cli.flags.vitest });
  const projectFiles = realProjectFiles({ log, options: {} });
  const manifest = await buildManifest(await readStatsFile(statsPath), {
    log,
    projectRoot,
    gitRoot,
    untraced: cli.flags.untraced ?? [],
    configDir: path.resolve(projectRoot, cli.flags.configDir),
    e2ePackage,
    // Read from beside the stats, so `build-archive-storybook` must write both to one directory, as
    // the help says; elsewhere, stories the stats leave out go unreported.
    indexedStoryFiles: e2ePackage
      ? readIndexedStoryFiles(path.dirname(statsPath), projectFiles)
      : undefined,
    staticDirs: (cli.flags.staticDir?.split(',') ?? []).map((directory) =>
      path.resolve(projectRoot, directory)
    ),
    externals: cli.flags.externals ?? [],
    projectFiles,
  });

  process.stdout.write(JSON.stringify(serializeManifest(manifest), undefined, 2));
}
