<!-- Generated from exitCodeMeanings in node-src/failure/exitCodes.ts by exitCodes.test.ts. Paste into chromatic-docs cli.mdx#exit-codes. -->

| Exit code | Key | Description |
| --- | --- | --- |
| `0` | `OK` | Exited successfully |
| `1` | `BUILD_HAS_CHANGES` | Chromatic build has (visual) changes |
| `2` | `BUILD_HAS_ERRORS` | Chromatic build has component errors |
| `3` | `BUILD_FAILED` | Chromatic build failed due to system error |
| `4` | `BUILD_NO_STORIES` | Chromatic build failed because it contained no stories |
| `5` | `BUILD_WAS_LIMITED` | Chromatic build was limited |
| `6` | `BUILD_WAS_CANCELED` | Chromatic build was canceled |
| `11` | `ACCOUNT_QUOTA_REACHED` | Chromatic account used all included snapshots |
| `12` | `ACCOUNT_PAYMENT_REQUIRED` | Chromatic account requires payment |
| `21` | `STORYBOOK_BUILD_FAILED` | Failed to run build-storybook script |
| `22` | `STORYBOOK_START_FAILED` | Failed to start Storybook |
| `23` | `STORYBOOK_BROKEN` | Unable to load Storybook or one of the stories |
| `51` | `E2E_BUILD_FAILED` | Failed to build the E2E test archives |
| `101` | `GIT_NOT_CLEAN` | Git repository workspace not clean |
| `102` | `GIT_OUT_OF_DATE` | Git repository not up-to-date with remote |
| `103` | `GIT_NO_MERGE_BASE` | Git branch has no merge base |
| `104` | `NPM_INSTALL_FAILED` | npm or Yarn failed to install dependencies |
| `105` | `NPM_BUILD_STORYBOOK_FAILED` | npm or Yarn failed to run build-storybook script |
| `106` | `STORYBOOK_BUILD_TIMEOUT` | The build-storybook script timed out |
| `201` | `FETCH_ERROR` | Connection refused, HTTP error or no data; retry later |
| `202` | `GRAPHQL_ERROR` | GraphQL API error |
| `210` | `MISSING_DEPENDENCY` | Dependency issue |
| `220` | `VERIFICATION_TIMEOUT` | Build verification timeout |
| `253` | `PACKAGE_JSON_NOT_FOUND` | No package.json found |
| `254` | `INVALID_OPTIONS` | Invalid options (flags) provided |
| `255` | `UNKNOWN_ERROR` | Unknown error |
