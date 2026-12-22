import type { ActionInput } from '../rows';

/**
 * GitHub Action inputs that set where and on what commit the Action runs, not an option, so they
 * have no row. `action-src/main.ts` reads them itself; `yarn generate:options` writes them to
 * `action.yml` with the rows' inputs, reading this file through the TypeScript compiler.
 */
export const ACTION_ONLY_INPUTS = {
  chromaticSha: {
    description:
      'The git SHA of the commit that should be tested in Chromatic. Defaults to the SHA of the current branch tip on which the action is running. Use with caution, as it may yield unexpected results.',
  },
  workingDir: { description: 'Working directory for the package.json file' },
} as const satisfies Record<string, ActionInput>;
