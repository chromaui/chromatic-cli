/**
 * Every exit code a build can end with. The CLI exits with these, the GitHub Action sets them as its
 * `code` output, and `run()` returns them. Users' CI scripts check them, so a number never changes
 * meaning. Add a code here with its line in `exitCodeMeanings`, which the docs table is built from.
 */
export const exitCodes = {
  // Generic results
  OK: 0,
  UNKNOWN_ERROR: 255,

  // Chromatic build results
  BUILD_HAS_CHANGES: 1,
  BUILD_HAS_ERRORS: 2,
  BUILD_FAILED: 3,
  BUILD_NO_STORIES: 4,
  BUILD_WAS_LIMITED: 5,
  BUILD_WAS_CANCELED: 6,

  // Chromatic account issues
  ACCOUNT_QUOTA_REACHED: 11,
  ACCOUNT_PAYMENT_REQUIRED: 12,

  // Storybook issues
  STORYBOOK_BUILD_FAILED: 21,
  STORYBOOK_START_FAILED: 22,
  STORYBOOK_BROKEN: 23,

  // E2E errors
  E2E_BUILD_FAILED: 51,

  // Subprocess errors
  GIT_NOT_CLEAN: 101,
  GIT_OUT_OF_DATE: 102,
  GIT_NO_MERGE_BASE: 103,
  NPM_INSTALL_FAILED: 104,
  NPM_BUILD_STORYBOOK_FAILED: 105,
  STORYBOOK_BUILD_TIMEOUT: 106,

  // I/O errors
  FETCH_ERROR: 201,
  GRAPHQL_ERROR: 202,
  MISSING_DEPENDENCY: 210,
  VERIFICATION_TIMEOUT: 220,
  PACKAGE_JSON_NOT_FOUND: 253,
  INVALID_OPTIONS: 254,
};

/** The name of an exit code, which the debug box prints as `exitCodeKey`. */
export type ExitCodeKey = keyof typeof exitCodes;

/**
 * One line per exit code, as users read it in the docs' exit-code table.
 *
 * @internal Only `exitCodes.test.ts` reads this, to build `docs/exit-codes.md`, which
 * chromatic-docs copies into `cli.mdx#exit-codes`.
 */
export const exitCodeMeanings: Record<ExitCodeKey, string> = {
  OK: 'Exited successfully',
  UNKNOWN_ERROR: 'Unknown error',
  BUILD_HAS_CHANGES: 'Chromatic build has (visual) changes',
  BUILD_HAS_ERRORS: 'Chromatic build has component errors',
  BUILD_FAILED: 'Chromatic build failed due to system error',
  BUILD_NO_STORIES: 'Chromatic build failed because it contained no stories',
  BUILD_WAS_LIMITED: 'Chromatic build was limited',
  BUILD_WAS_CANCELED: 'Chromatic build was canceled',
  ACCOUNT_QUOTA_REACHED: 'Chromatic account used all included snapshots',
  ACCOUNT_PAYMENT_REQUIRED: 'Chromatic account requires payment',
  STORYBOOK_BUILD_FAILED: 'Failed to run build-storybook script',
  STORYBOOK_START_FAILED: 'Failed to start Storybook',
  STORYBOOK_BROKEN: 'Unable to load Storybook or one of the stories',
  E2E_BUILD_FAILED: 'Failed to build the E2E test archives',
  GIT_NOT_CLEAN: 'Git repository workspace not clean',
  GIT_OUT_OF_DATE: 'Git repository not up-to-date with remote',
  GIT_NO_MERGE_BASE: 'Git branch has no merge base',
  NPM_INSTALL_FAILED: 'npm or Yarn failed to install dependencies',
  NPM_BUILD_STORYBOOK_FAILED: 'npm or Yarn failed to run build-storybook script',
  STORYBOOK_BUILD_TIMEOUT: 'The build-storybook script timed out',
  FETCH_ERROR: 'Connection refused, HTTP error or no data; retry later',
  GRAPHQL_ERROR: 'GraphQL API error',
  MISSING_DEPENDENCY: 'Dependency issue',
  VERIFICATION_TIMEOUT: 'Build verification timeout',
  PACKAGE_JSON_NOT_FOUND: 'No package.json found',
  INVALID_OPTIONS: 'Invalid options (flags) provided',
};
