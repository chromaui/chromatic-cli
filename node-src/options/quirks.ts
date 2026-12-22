import { type ActionRun, hasActionInput, type Row } from './rows';
import { SECTIONS } from './sections';
import type { Flags } from './types.generated';

/**
 * Bugs the pins in `pins/` keep on purpose, so a reshape can't fix or break them by accident. The
 * PR named on each entry fixes it and deletes the entry; `rg KNOWN_QUIRKS` shows what's left.
 */
export const KNOWN_QUIRKS = {
  /**
   * The Action passes each row's `actionDefault` as a flag, so it beats the config file: `zip`,
   * `skipUpdateCheck`, `fileHashing` and `exitZeroOnChanges` in the config file change nothing in
   * the Action. Option registry 5h (CAP-6283) makes them fallbacks below the config file.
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
};
