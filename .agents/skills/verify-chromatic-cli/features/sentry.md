# Sentry reporting

The CLI and the GitHub Action report unexpected failures to Chromatic's Sentry project. Users never see it, but a change to what gets reported, what an event contains, or whether it arrives before the process exits is a behavior change and needs the same before/after proof as visible output. This recipe builds bundles with Sentry turned on, points them at a local sink instead of Sentry, and counts and keeps what each drive sends.

## Sub-features

- `sentry-cli-event` sends one `event` item, plus a `session` item, when the CLI fails with an error that isn't a user error.
- `sentry-action-flush` delivers the Action's event before the Action exits.
- `sentry-payload` is the event as Sentry receives it: exception, `environment`, `release`, `dist`, tags and breadcrumbs. Use it to show a secret stays out of an event or a fingerprint changes.
- `sentry-default` decides whether a run reports at all. By default only a release build (built with `SENTRY_RELEASE`, as the release scripts do) that talks to production Chromatic reports, with `environment` `production`. Development builds and runs against any other `CHROMATIC_INDEX_URL` report only with `DISABLE_ERROR_MONITORING=false`, as `development` (`node-src/errorMonitoring.ts`, `tsdown.config.ts`). Before CAP-5960, every build made with `CI` set reported, as `production`.
- `sentry-off` keeps verification out of the real Sentry project: drives of bundles not built with `--sentry` or `--sentry-dev` run with `DISABLE_ERROR_MONITORING=true`, which the CLI checks before it starts Sentry (`enabled` in `node-src/errorMonitoring.ts`).

## How to get to it (user POV)

- Run a published `chromatic` release against production Chromatic, from a terminal or CI. Sentry is on in every release since it was added in 11.12, unless `DISABLE_ERROR_MONITORING=true` is set.
- Run any build, or any build against staging, dev or a local index, with `DISABLE_ERROR_MONITORING=false` to check what it sends.
- Run the published GitHub Action (`action/register.cjs`).
- There is no flag to turn it on or off.

## Driving it with control-chromatic

Preconditions:

- `$S fixture` has made `$FIXTURE`. These journeys need only a git repo with a `package.json`.
- `export CHROMATIC_INDEX_URL=http://127.0.0.1:9`, a closed local port, so authentication fails with a fetch error (exit `201`) and no request leaves the machine. Any failure that isn't a user error is reported; pick one that reaches the code you changed.

- **Build both sides with Sentry on.** `BASE=$(git merge-base HEAD origin/main)`, `MAIN_CLI=$($S build-ref main "$BASE" --sentry)` and `BRANCH_CLI=$($S build-ref branch WORKTREE --sentry)`. These are release builds. Use `--sentry-dev` instead for a development build like this repo's CI makes. `WORKTREE` builds this checkout as it is: uncommitted changes included, ignored files left out. Any ref works too. Each build prints `==> Sentry DSN points at the sink on 127.0.0.1:<port>` on stderr and the `bin.cjs` path on stdout.
- **CLI event.** `$S run sentry-cli-main --cwd "$FIXTURE" --cli "$MAIN_CLI" -- -t chpt_0000000000000000 --skip-update-check`. Exit code `201`. The output ends with `-- sentry: 1 events (items: 1 event, 1 session)` and the event's message, `request to http://127.0.0.1:9/graphql failed, reason: connect ECONNREFUSED 127.0.0.1:9`. `command.txt` says `Sentry: local sink on 127.0.0.1:<port>, ... opted in (DISABLE_ERROR_MONITORING=false)`, and every item is in `$EVIDENCE/sentry-cli-main/sentry.jsonl`. Drive `$BRANCH_CLI` the same way as `sentry-cli-branch` and compare the two files. `$S tty` starts the sink the same way.
- **Payload.** `jq -c 'select(.type == "event") | .payload | {environment, release, dist, exception: .exception.values[-1]}' "$EVIDENCE/sentry-cli-main/sentry.jsonl"` shows `environment` `development` (the run is opted in against a local index; `production` on refs before CAP-5960), `release` `verify-$RUN_ID` (`development` for a `--sentry-dev` build) and `dist` `cli` (`action` for the Action). Breadcrumbs are in `.payload.breadcrumbs` and tags in `.payload.tags`. To show a token stays out, drive a failure that puts the token in the event on the base side, then count it in both files: `grep -c chpt_ "$EVIDENCE/<label>/sentry.jsonl"`. A count of 0 from a failure that never carried the token, such as the closed-port one above, proves nothing.
- **The default.** Add `--sentry-default` to a drive to leave `DISABLE_ERROR_MONITORING` unset, as in a customer's run. Against the closed port above, a release build then sends `0 events`. To show a release build still reports against production Chromatic without leaving the machine, unset `CHROMATIC_INDEX_URL` and refuse the index with `HTTPS_PROXY=http://127.0.0.1:9`: the drive exits `201` and sends `1 events`, `environment` `production`. A `--sentry-dev` build with `--sentry-default` sends `0 events` against either index.
- **Sentry off.** Every drive of a bundle not built with `--sentry` or `--sentry-dev` runs with `DISABLE_ERROR_MONITORING=true`, so it can't reach the real Sentry project. `$S run sentry-off --cwd "$FIXTURE" -- -t chpt_0000000000000000 --skip-update-check` drives `dist/bin.cjs`. Exit code `201`. `command.txt` says `Sentry: off (DISABLE_ERROR_MONITORING=true)`, the output has no `-- sentry:` line, and there is no `$EVIDENCE/sentry-off/sentry.jsonl`.
- **Action flush.** `$S run sentry-action-main-1 --cli "$MAIN_CLI" --action --cwd "$FIXTURE" -- projectToken=chpt_0000000000000000 skipUpdateCheck=true` drives the Action bundle built beside `$MAIN_CLI`; then do the same with `$BRANCH_CLI`. Repeat each five times, since delivery races the exit. Every run on a current base sends `1 events (items: 1 event, 1 session)`. An Action that exits before Sentry flushes sends `-- sentry: 0 events (items: none)`: before #1745, every run did. That before side can't be rebuilt any more, because `build-ref` refuses refs whose `package.json` or `yarn.lock` differ from this checkout's; the 0 of 5 versus 5 of 5 result is recorded in #1745 and #1752. The push event and `GITHUB_OUTPUT` the Action used are in the evidence dir.

## Gotchas

- Zero events from a bundle not built with `--sentry` or `--sentry-dev` prove nothing: the helper runs it with Sentry off. Zero events from a `--sentry-default` drive mean something only when the same bundle sends without `--sentry-default`. Don't build `dist/` with `SENTRY_RELEASE` in the repo, or run it with `DISABLE_ERROR_MONITORING=false` outside the helper: it reports to the real Sentry project.
- Only drive Sentry builds through `$S run` or `$S tty`. Their DSN points at this run's sink port, and the sink only listens during a drive, so a direct `node` run delivers nothing.
- Every Sentry build of a `RUN_ID` shares one sink port, so drive them one at a time. When the port is taken, the drive stops with `the Sentry sink could not listen`.
- Count `type == "event"` items. Runs also send `session` and `client_report` items, which aren't error reports.
- `--skip` and `--dry-run` still authenticate, so against the closed port they fail with exit `201` like any other run.
- With `--action`, the Action sees a `push` of the fixture's `HEAD` to `my-org/my-app`. Without a `projectToken` input, it uses `CHROMATIC_PROJECT_TOKEN` from your shell.
- To show nothing reached the real Sentry project: `build-ref --sentry` refuses a bundle that still names Sentry's ingest host after the rewrite, and a stray event would carry release `verify-$RUN_ID`, so searching the project for that release should find nothing.
