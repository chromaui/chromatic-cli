import { Options } from '../../types';
import { Environment } from '../getEnvironment';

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
 * TurboSnap could trace a stale module graph and miss a change. With hash collection turned off,
 * the build adds no stats flag, so TurboSnap stays off by default too.
 *
 * @param options The parsed options.
 * @param environment The parsed environment, for CHROMATIC_TURBOSNAP_DISABLE_HASHES.
 *
 * @returns The user's onlyChanged, or whether TurboSnap is on by default.
 */
export function resolveOnlyChanged(
  options: OnlyChangedOptions,
  environment: Pick<Environment, 'CHROMATIC_TURBOSNAP_DISABLE_HASHES'>
): boolean | string {
  return (
    options.onlyChanged ??
    !(
      environment.CHROMATIC_TURBOSNAP_DISABLE_HASHES ||
      options.onlyStoryFiles ||
      options.onlyStoryNames ||
      options.playwright ||
      options.cypress ||
      options.vitest ||
      options.buildCommand
    )
  );
}
