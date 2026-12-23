import type { Flags } from './types.generated';

/**
 * Bugs the pins in `pins/` keep on purpose, so a reshape can't fix or break them by accident.
 * `resolveOptions` reads them here. The PR named on each entry fixes it and deletes
 * the entry; `rg KNOWN_QUIRKS` shows what's left.
 */
export const KNOWN_QUIRKS = {
  /**
   * These flags read `true` and `false` as text, so `--skip=true` is the branch glob `"true"`,
   * which matches no branch named `main`. Only the bare flag means true. `onlyChanged` reads them
   * as booleans since #1793. Option registry 5i (CAP-6284) reads them as booleans and deletes this
   * entry.
   */
  branchFlagsKeepText: new Set<keyof Flags>([
    'autoAcceptChanges',
    'exitZeroOnChanges',
    'exitOnceUploaded',
    'skip',
    'forceRebuild',
  ]),
};
