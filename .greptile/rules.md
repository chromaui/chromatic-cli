# chromatic-cli review guidelines

<!-- Adapted from the Capture services' shared rules.md (capture-dispatch, capture-cloud, scaler, capture-react-native). This copy is CLI-specific; scoped rules live in .greptile/config.json. -->

The Chromatic CLI runs in users' own projects, usually in CI. It builds or reads their Storybook (or an E2E archive or a React Native app), works out the git baseline, uploads the build, waits for Chromatic's tests, and exits with a code CI acts on. The same pipeline ships as the `chromatic` binary, the GitHub Action, and the `chromatic/node` API that the Visual Tests addon (chromaui/addon-visual-tests) imports. Users pin CLI versions and upgrade on their own schedule, so the index (chromaui/chromatic) keeps serving old CLIs for a long time. Open those repos and the docs (chromaui/chromatic-docs) when a change crosses into them. If you can't read one, say so in the review instead of assuming what it contains.

## What to flag

- **Behavior users depend on, changed without saying so.** A removed or renamed flag, config key, or Action input; a changed exit code; changed output that CI scripts parse; a dropped Node version. These are breaking changes and need the `major` label, and a `## Release Notes` section unless the PR title already says what users must do.
- **Patches for rare or impossible cases.** When the PR adds a guard, retry, flag, or fallback for a case that should not happen, say so and name the design change that would make the case impossible, such as a required field, a single owner for the state, or a narrower type. Flag it even when the guard itself is correct. The exception is data from GraphQL, JSON files, or the user's environment, which really can be `null` or missing.
- **Another fix in an area that keeps getting fixed.** When recent history shows the touched logic was patched repeatedly, point that out and suggest taking another look at its design. Don't propose a new design yourself, and don't treat this as a reason to block the PR.
- **Interfaces callers can misuse.** Ordering requirements callers must remember ("call A before B"), one task reaching into another task's internals through `ctx`, and wrappers that only forward calls.
- **Comments and docs out of sync with the code.** Comments that no longer match the code, comments that restate what the code does, and comments that explain away a workaround the PR could fix. When the PR changes behavior that `AGENTS.md`, `docs/`, a README, an agent skill under `.agents/skills/`, `.greptile/`, or `.coderabbit.yaml` describes, flag the text that was not updated; agents rely on it.
- **Tests that cannot fail.** For each new or changed test, ask whether it would still pass if the code under test were broken, for example a mock assertion with no arguments, a snapshot of the mock's own output, or a test that still passes with the guard it covers removed.
- **Lost errors and wrong exit codes.** An error swallowed or rethrown without its `cause`, a failure that exits 0, a user mistake reported as a CLI bug (or the reverse), and a child process or network call with no timeout.
- **Leaked secrets.** Project tokens, the user's environment, or build command output written to logs, the diagnostics file, telemetry, or Sentry without going through the redaction helpers.
- **Hot-path slowdowns.** Work that was batched or parallel becoming serial, an extra git call or network round trip per file or story, or reading a large file (stats files, lockfiles) more than once.
- **Changes that cross a repository boundary.** When the PR changes what the CLI sends to or reads from the index, what `chromatic/node` exports, or behavior the docs describe, open the other side and check it still matches. A new GraphQL field only works once the index has shipped it.

## What not to flag

- Problems that already exist on the base branch and that the PR does not touch.
- Work the PR description defers to a later PR, when this PR is correct and safe to release without it.
- Formatting, import order, and naming that `yarn lint` and Prettier already enforce, and unused exports that `knip` already catches.
- Validation for inputs that cannot occur in practice, and other speculative hardening.
- Security hardening for test fixtures, mocks, e2e fixtures, and agent tooling under `.agents/`. Release and publishing scripts in `scripts/` handle credentials, so they still get reviewed.
- Process reminders such as "make sure to test this". The exceptions are a missing docs change for a new exit code or option, and a missing index change for a new GraphQL field.
- Bump and release label choices, except when the diff is clearly breaking and the PR is not labelled `major`.
