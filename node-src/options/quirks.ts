import { type ActionRun, hasActionInput, type Row } from './rows';
import { SECTIONS } from './sections';
import type { Flags } from './types.generated';

/**
 * Bugs the pins in `pins/` keep on purpose, so a reshape can't fix or break them by accident.
 * `resolveOptions` and the Action read them here. The PR named on each entry fixes it and deletes
 * the entry; `rg KNOWN_QUIRKS` shows what's left.
 */
export const KNOWN_QUIRKS = {
  /**
   * The Action passes each row's `actionDefault` as a flag, so it beats the config file: `zip`,
   * `skipUpdateCheck`, `fileHashing` and `exitZeroOnChanges` in the config file change nothing in
   * the Action. `run()` can't tell them from inputs the user set, so `sources` says `flag` for
   * them. Option registry 5h (CAP-6283) makes them fallbacks below the config file.
   *
   * @param run The run the Action is in.
   *
   * @returns The flags the Action sets for inputs the user didn't.
   */
  actionDefaults(run: ActionRun): Flags {
    const flags: Record<string, unknown> = {};
    for (const { rows } of SECTIONS) {
      for (const [name, row] of Object.entries<Row>(rows)) {
        if (hasActionInput(row) && row.actionDefault) flags[name] = row.actionDefault(run);
      }
    }
    return flags;
  },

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
