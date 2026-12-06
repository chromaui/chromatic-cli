import path from 'path';

import { getConfiguration } from '../node-src/lib/getConfiguration';
import { createLogger } from '../node-src/lib/log';
import { parseCommand } from '../node-src/lib/parseCommand';
import { generateManifest } from '../node-src/lib/react-native/generateManifest';
import { validateStorybookReactNativeVersion } from '../node-src/lib/react-native/validateStorybookVersion';
import { Context } from '../node-src/types';
import { createGenerateManifestCommand } from './commands';

/**
 * Utility to generate a manifest.json file for React Native Storybook projects.
 * This command reads your Storybook configuration and creates a manifest file that lists all
 * stories in your project. This is useful if you want to only test some stories by updating the
 * resulting manfiest before running a build.
 *
 * Command:
 *   chromatic generate-manifest -o <output-dir> [-c <config-dir>]
 *
 * The generated manifest.json contains:
 *   - stories: Array of story objects with metadata
 *   - json: Array of story entries from the index
 */

/**
 * The main entrypoint for `chromatic generate-manifest`.
 *
 * @param argv A list of arguments passed.
 */
export async function main(argv: string[]) {
  const { flags } = parseCommand(createGenerateManifestCommand(), argv);

  const log = createLogger({}, { logPrefix: '', logLevel: 'debug' });

  if (!flags.outputDir) {
    throw new Error('--output-dir is required');
  }

  const configuration = await getConfiguration();
  const ctx: Context = {
    log,
    options: {
      storybookConfigDir: flags.storybookConfigDir,
      reactNative: configuration.reactNative,
    },
    sourceDir: path.resolve(flags.outputDir),
  } as any;

  await validateStorybookReactNativeVersion(ctx);
  await generateManifest(ctx, { sourceDir: ctx.sourceDir });
}
