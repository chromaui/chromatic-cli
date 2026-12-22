# E2E build with Cypress

`chromatic --cypress` builds and publishes the Storybook that `@chromatic-com/cypress` makes from a project's Cypress test archives. Without an E2E flag the CLI builds the project's Storybook. Once a build is an E2E build, the CLI picks the package from the flag: `--playwright` and `--vitest` name their own, and Cypress is the fallback when neither is set. There is no Cypress fixture, so this recipe drives `--cypress` up to the build step, where a project without the package shows which package and flag the CLI chose.

## Sub-features

- `cypress-missing` stops a `--cypress` build at the build step in a project without `@chromatic-com/cypress`, naming that package and the `--cypress` flag, and exits `210`.
- `playwright-missing` and `vitest-missing` are the controls: the same project names `@chromatic-com/playwright` or `@chromatic-com/vitest` and their flag instead.

## How to get to it (user POV)

- Run `chromatic --cypress` in a project, usually in CI after `cypress run`.
- Set `cypress: true` in `chromatic.config.json`, or the Action's `cypress` input.

## Driving it with control-chromatic

Preconditions:

- Everything in `publish-build` preconditions: backend reachable, token from `CHROMATIC_PROJECT_TOKEN`, disposable project. Each journey announces a build on that project before it stops.
- `$S fixture` has made `$FIXTURE`, which installs no `@chromatic-com/*` package.

- **Cypress.** Run `env -u CI $S run cypress-missing --cwd "$FIXTURE" -- --cypress --skip-update-check`. Exit code `210` (`MISSING_DEPENDENCY`). stdout has `Initialized build`, then `Building your test suite failed`, ``✖ Failed to import `@chromatic-com/cypress`, is it installed in `package.json`?`` and ``ℹ To run `chromatic --cypress` you must have `@chromatic-com/cypress` installed.``
- **Controls.** Run the same, with `env -u CI`, with `--playwright` (label `playwright-missing`) and `--vitest` (label `vitest-missing`). Each exits `210` and names its own package and flag, such as `@chromatic-com/playwright` and `chromatic --playwright`.
- **Compare two CLIs.** For a change to how the CLI picks or runs the E2E package, run all three on the merge base's bundle (`--cli "$MAIN_CLI"`) and on the branch's, then `diff` each pair's `exit_code` and the `Failed to import` and `To run` lines of `stdout.txt`. Build numbers differ between drives.
- **Proof.** Each `$EVIDENCE/<label>/` holds `command.txt`, `stdout.txt`, `stderr.txt` and `exit_code`.

## Gotchas

- `$FIXTURE` has one commit, so stderr also has `✖ Found only one commit`. Without `CI` that warning doesn't stop the build and isn't part of this check. When `CI` is set, it is fatal: the drive exits `255` at `Retrieving git information`, before the build step, so run every drive with `env -u CI`.
- This doesn't run `build-archive-storybook` or capture anything. A change to what a real Cypress build uploads or captures needs a Cypress fixture, which doesn't exist yet.
- The project must not install any `@chromatic-com/*` package, or the build runs that package's `build-archive-storybook` instead of stopping.
