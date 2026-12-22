import { parseCommand } from '../node-src/lib/parseCommand';
import { trimStatsFile } from '../node-src/lib/turbosnap/stats/trimStatsFile';
import { createTrimStatsFileCommand } from './commands';

/**
 * The main entrypoint for `chromatic trim-stats-file`.
 *
 * Usage examples:
 * yarn chromatic trim-stats-file
 * yarn chromatic trim-stats-file ./path/to/preview-stats.json
 *
 * @param argv A list of arguments passed.
 */
export async function main(argv: string[]) {
  const { input } = parseCommand(createTrimStatsFileCommand(), argv);

  await trimStatsFile(input[0] ?? './storybook-static/preview-stats.json');
}
