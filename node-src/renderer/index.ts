import { Writable } from 'node:stream';

import { Context } from '../types';
import { CLI_COLORS } from './engine/clack/colors';
import { intro as clackIntro, log } from './engine/clack/log';

/**
 * Render the CLI intro frame. Opens the Clack frame with the Chromatic banner and renders the docs
 * link as the first line inside the frame. The frame stays open for the rest of the run: a build
 * never calls `outro`.
 *
 * @param output Stream Clack writes to. Defaults to `process.stdout`; the Storybook capture
 * harness injects an in-memory sink instead.
 */
export function intro({ pkg }: Pick<Context, 'pkg'>, output?: Writable): void {
  clackIntro(`Chromatic CLI v${pkg.version}`, output);
  log(CLI_COLORS.muted(pkg.docs), output);
}
