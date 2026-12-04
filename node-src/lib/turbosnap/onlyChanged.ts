import { Options } from '../../types';

type OnlyChangedOptions = Partial<
  Pick<
    Options,
    | 'onlyChanged'
    | 'onlyStoryFiles'
    | 'onlyStoryNames'
    | 'playwright'
    | 'cypress'
    | 'vitest'
    | 'buildCommand'
  >
>;

/**
 * The onlyChanged value a build uses. An unset onlyChanged turns TurboSnap on, except when the
 * build names its stories with --only-story-files or --only-story-names, uploads Playwright,
 * Cypress or Vitest archives, or builds with a custom --build-command. Vitest needs project changes
 * before TurboSnap works, so it stays opt-in, and TurboSnap can't trace Playwright or Cypress. A
 * custom command may not pass the stats flag through and may leave an old stats file in place, so
 * TurboSnap could trace a stale module graph and miss a change.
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
      options.vitest ||
      options.buildCommand
    )
  );
}
