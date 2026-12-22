import { Options } from '../types';

/**
 * Determine if the build is an E2E build.
 *
 * @param options Parsed options when executing the CLI (usually from the context).
 *
 * @returns true if the build is an E2E build.
 */
export function isE2EBuild(options: Partial<Pick<Options, 'playwright' | 'cypress' | 'vitest'>>) {
  return options.playwright || options.cypress || options.vitest;
}

/**
 * Pick the E2E framework to build with: Playwright or Vitest when flagged, otherwise Cypress.
 *
 * @param options Resolved user options, read for the `--playwright` and `--vitest` flags.
 *
 * @returns The E2E framework name.
 */
export function resolveE2EFramework(options: Partial<Pick<Options, 'playwright' | 'vitest'>>) {
  if (options.playwright) {
    return 'playwright';
  }

  if (options.vitest) {
    return 'vitest';
  }

  return 'cypress';
}
