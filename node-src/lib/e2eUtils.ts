import { Options } from '../types';

export function isE2EBuild(options: Partial<Pick<Options, 'playwright' | 'cypress' | 'vitest'>>) {
  return options.playwright || options.cypress || options.vitest;
}

/** Pick the E2E framework to build with: Playwright or Vitest when flagged, otherwise Cypress. */
export function resolveE2EFramework(options: Partial<Pick<Options, 'playwright' | 'vitest'>>) {
  if (options.playwright) {
    return 'playwright';
  }

  if (options.vitest) {
    return 'vitest';
  }

  return 'cypress';
}
