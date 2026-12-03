import { Options } from '../../types';

type OnlyChangedOptions = Partial<
  Pick<
    Options,
    'onlyChanged' | 'onlyStoryFiles' | 'onlyStoryNames' | 'playwright' | 'cypress' | 'vitest'
  >
>;

/**
 * The onlyChanged value a build uses. An unset onlyChanged turns TurboSnap on, except when the
 * build names its stories with --only-story-files or --only-story-names, or uploads Playwright,
 * Cypress or Vitest archives. Vitest needs project changes before TurboSnap works, so it stays
 * opt-in, and TurboSnap can't trace Playwright or Cypress.
 *
 * @param options The parsed options.
 *
 * @returns The user's onlyChanged, or whether TurboSnap is on by default.
 */
export function resolveOnlyChanged(options: OnlyChangedOptions): boolean | string {
  return (
    options.onlyChanged ??
    !(
      options.onlyStoryFiles ||
      options.onlyStoryNames ||
      options.playwright ||
      options.cypress ||
      options.vitest
    )
  );
}
