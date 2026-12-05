# Sentry reporting

The CLI and the GitHub Action report unexpected failures to Chromatic's Sentry project. Users never see it, but a change to what gets reported, what an event contains, or whether it arrives before the process exits is a behavior change and needs the same before/after proof as visible output. This recipe builds bundles with Sentry turned on, points them at a local sink instead of Sentry, and counts and keeps what each drive sends.

## Sub-features

- `sentry-cli-event` sends one `event` item, plus a `session` item, when the CLI fails with an error that isn't a user error.
- `sentry-action-flush` delivers the Action's event before the Action exits.
- `sentry-payload` is the event as Sentry receives it: exception, `environment`, `release`, `dist`, tags and breadcrumbs. Use it to show a secret stays out of an event or a fingerprint changes.
- `sentry-user-error` sends no event when the failure is one the user has to fix, such as an invalid project token, a dirty workspace for `--patch-build`, or a failing Storybook build.
- `sentry-redaction` replaces the run's tokens (`-t`, `CHROMATIC_PROJECT_TOKEN`) and token-shaped strings (`chpt_`, `ghp_`-style and `npm_` tokens, `github_pat_`) with `<redacted>` everywhere in the event and its breadcrumbs, except the fingerprint, `release`, `dist` and stack-frame file paths.
- `sentry-off` keeps verification out of the real Sentry project: drives of bundles not built with `--sentry` run with `DISABLE_ERROR_MONITORING=true`, which the CLI checks before it starts Sentry (`enabled` in `node-src/errorMonitoring.ts`).

## How to get to it (user POV)

- Run a published `chromatic` release, from a terminal or CI. Sentry is on in every release since it was added in 11.12, unless `DISABLE_ERROR_MONITORING=true` is set.
- Run the published GitHub Action (`action/register.cjs`).
- There is no flag to turn it off.

## Driving it with control-chromatic

Preconditions:

- `$S fixture` has made `$FIXTURE`. These journeys need only a git repo with a `package.json`.
- `export CHROMATIC_INDEX_URL=http://127.0.0.1:9`, a closed local port, so authentication fails with a fetch error (exit `201`) and no request leaves the machine. Any failure is reported except a user error (such as an invalid token, a dirty workspace for `--patch-build` or a failing Storybook build) and a command that died of SIGTERM or SIGINT or exited 143 or 130, even without a signal. A timeout, cancel, or buffer overflow that execa ended with SIGTERM is still reported. Pick a failure that reaches the code you changed.

- **Build both sides with Sentry on.** `BASE=$(git merge-base HEAD origin/main)`, `MAIN_CLI=$($S build-ref main "$BASE" --sentry)` and `BRANCH_CLI=$($S build-ref branch WORKTREE --sentry)`. `WORKTREE` builds this checkout as it is: uncommitted changes included, ignored files left out. Any ref works too. Each build prints `==> Sentry DSN points at the sink on 127.0.0.1:<port> (release verify-$RUN_ID)` on stderr and the `bin.cjs` path on stdout.
- **CLI event.** `$S run sentry-cli-main --cwd "$FIXTURE" --cli "$MAIN_CLI" -- -t chpt_0000000000000000 --skip-update-check`. Exit code `201`. The output ends with `-- sentry: 1 events (items: 1 event, 1 session)  (payloads: <path>)` and the event's message, `request to http://127.0.0.1:9/graphql failed, reason: connect ECONNREFUSED 127.0.0.1:9`. `command.txt` says `Sentry: local sink on 127.0.0.1:<port>, recorded in sentry.jsonl`, and every item is in `$EVIDENCE/sentry-cli-main/sentry.jsonl`. Drive `$BRANCH_CLI` the same way as `sentry-cli-branch` and compare the two files. `$S tty` starts the sink the same way.
- **Payload.** `jq -c 'select(.type == "event") | .payload | {environment, release, dist, exception: .exception.values[-1]}' "$EVIDENCE/sentry-cli-main/sentry.jsonl"` shows `environment` `production`, `release` `verify-$RUN_ID` and `dist` `cli` (`action` for the Action). Breadcrumbs are in `.payload.breadcrumbs` and tags in `.payload.tags`. Failed git commands are fingerprinted `git-command-failed`, `git-command-killed` or `git-command-max-buffer` with the subcommand; read `.payload.fingerprint`. To show a secret stays out, put it where an event carries it: the `index_url` tag and the exception message both repeat `CHROMATIC_INDEX_URL`, so `CHROMATIC_INDEX_URL=http://127.0.0.1:9/chpt_abcdefghijkl1234 $S run sentry-redact --cwd "$FIXTURE" --cli "$BRANCH_CLI" -- -t chpt_0000000000000000 --skip-update-check` works offline. `grep -c chpt_abcdefghijkl1234` on its `sentry.jsonl` is `0`, `grep -c '<redacted>'` is above `0`, and the printed message reads `request to http://127.0.0.1:9/<redacted>/graphql failed`. A base without the redaction can't be rebuilt, because its manifests differ, so this has no before side.
- **User error.** `touch "$FIXTURE/dirty.txt"`, then `$S run sentry-user-error --cwd "$FIXTURE" --cli "$BRANCH_CLI" -- -t chpt_0000000000000000 --patch-build feature...main --skip-update-check`, then `rm "$FIXTURE/dirty.txt"`. Exit code `101`. The output says `The git working directory must be clean before running a patch build.` and ends with `-- sentry: 0 events (items: none)`.
- **Sentry off.** Every drive of a bundle not built with `--sentry` runs with `DISABLE_ERROR_MONITORING=true`, so it can't reach the real Sentry project. `$S run sentry-off --cwd "$FIXTURE" -- -t chpt_0000000000000000 --skip-update-check` drives `dist/bin.cjs`. Exit code `201`. `command.txt` says `Sentry: off (DISABLE_ERROR_MONITORING=true)`, the output has no `-- sentry:` line, and there is no `$EVIDENCE/sentry-off/sentry.jsonl`.
- **Action flush.** `$S run sentry-action-main-1 --cli "$MAIN_CLI" --action --cwd "$FIXTURE" -- projectToken=chpt_0000000000000000 skipUpdateCheck=true` drives the Action bundle built beside `$MAIN_CLI`; then do the same with `$BRANCH_CLI`. Repeat each five times, since delivery races the exit. Every run on a current base sends `1 events (items: 1 event, 1 session)`. An Action that exits before Sentry flushes sends `-- sentry: 0 events (items: none)`: before #1745, every run did. That before side can't be rebuilt any more, because `build-ref` refuses refs whose `package.json` or `yarn.lock` differ from this checkout's; the 0 of 5 versus 5 of 5 result is recorded in #1745 and #1752. The push event and `GITHUB_OUTPUT` the Action used are in the evidence dir.

## Gotchas

- Zero events from a bundle not built with `--sentry` prove nothing: local builds usually have Sentry off whatever you set at run time (see SKILL.md). Don't work around it by building with `CI=1` in the repo: that `dist/` reports to the real Sentry project when run outside the helper.
- Only drive Sentry builds through `$S run` or `$S tty`. Their DSN points at this run's sink port, and the sink only listens during a drive, so a direct `node` run delivers nothing.
- Every Sentry build of a `RUN_ID` shares one sink port, so drive them one at a time. When the port is taken, the drive stops with `the Sentry sink could not listen`.
- Count `type == "event"` items. Runs also send `session` and `client_report` items, which aren't error reports.
- Utility subcommands (`trace`, `turbosnap-manifest`, `trim-stats-file`, `init`, `doctor` and the rest) never start Sentry: `bin-src/register.js` catches their errors itself. A failing subcommand drive shows `-- sentry: 0 events (items: none)`, which proves nothing about filtering. Drive the main command or the Action.
- `--skip` and `--dry-run` still authenticate, so against the closed port they fail with exit `201` like any other run.
- With `--action`, the Action sees a `push` of the fixture's `HEAD` to `my-org/my-app`. Without a `projectToken` input, it uses `CHROMATIC_PROJECT_TOKEN` from your shell.
- To show nothing reached the real Sentry project: `build-ref --sentry` refuses a bundle that still names Sentry's ingest host after the rewrite, and a stray event would carry release `verify-$RUN_ID`, so searching the project for that release should find nothing.
