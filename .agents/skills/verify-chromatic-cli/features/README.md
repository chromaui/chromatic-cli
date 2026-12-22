# Chromatic CLI verification map

This directory is the maintained source for verifying the user-facing behavior of the Chromatic CLI. Read this index before driving the CLI, then use the matching feature file as the recipe.

## Baseline preconditions

- Work from the chromatic-cli repo root with `S=.agents/skills/verify-chromatic-cli/scripts/control-chromatic`.
- Set a fresh `RUN_ID` per run, for example `export RUN_ID=verify-$(date +%s)`, so concurrent runs do not share `$WORK` or tmux sessions.
- Run `$S setup` once per `RUN_ID`, then `eval "$($S env)"`.
- `$S doctor` exits 0. It must report a matching `dist/bin.cjs --version`, a fresh `dist/`, and this run's `$SB_STATS`.
- Preflight journeys run in `$FIXTURE`, created by `$S fixture`. A change under `node-src/git/` or to `--patch-build` also reruns its offline rows in every CI checkout from `$S fixture --ci <shape>` (see SKILL.md). Subcommand journeys run from the repo root. Journeys that build a Storybook, commit, or need another builder, package manager or a monorepo run in an e2e fixture from `$S e2e-fixture <name>` (see SKILL.md).
- `publish-build` additionally needs `doctor` to report the backend as reachable and `CHROMATIC_PROJECT_TOKEN` as set, with a disposable project's token.

## Driving conventions

- Drive only built bundles, through `$S run` (non-TTY) or `$S tty` (TTY): `dist/bin.cjs`, `action/register.cjs` with `$S run --action`, `run()` from `dist/node.cjs` with `$S run --node`, `getGitInfo()` from it with `$S run --git-info`, `getConfiguration()` from it with `$S run --configuration`, or `share()` from it with `$S run --share`. Never call `node-src` functions.
- Treat every argument after `--` as literal. Keep quoted globs and flags unchanged.
- Use one evidence label per journey, named after the sub-feature ID, for example `trace-default`.
- Read the CLI's JSON output with `jq`. Do not grep for JSON structure.
- Never write CLI side files (`chromatic.log`, diagnostics, `chromatic.config.json`, trimmed stats) into the repo checkout. Use `$FIXTURE`, `$WORK` or `$EVIDENCE`.
- Restore any fixture file you mutate. `$S fixture` recreates the fixture from scratch.
- Never commit on, reset, or check out over the developer's branch. Journeys that need commits run in an e2e fixture copy, or in `$CHECKOUT` from `$S checkout`, and commit with `$S commit`. `$S cleanup` removes both.

## Proof and skip reporting

- CLI proof includes `command.txt`, `stdout.txt`, `stderr.txt` (or `pane.txt` for TTY), and `exit_code`.
- Pair every exit code with the message or file that explains it.
- File-writing proof includes the written file copied into the evidence label dir and a read-only inspection of it with `jq`, `wc` or `ls`.
- Record the feature ID and entry point with every artifact. The evidence label carries the ID.
- Report an unreachable path with the attempted command and the unmet precondition. A blocked backend is a precondition failure, not a pass.
- Do not report a skipped entry point as verified through a different path. A `--dry-run` result never stands in for a publish.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with control-chromatic` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Trace changed files to stories](./trace.md) covers `chromatic trace` in default, compact and expanded modes, the no-match case, a missing or malformed stats file, `package.json` refusal, a Storybook config file bail and `-u`, `-h`, absolute paths, and webpack and monorepo stats.
- [TurboSnap manifest](./turbosnap-manifest.md) covers `chromatic turbosnap-manifest`, its JSON shape, the `--externals` and `--static-dir` options, and `-b` in a monorepo.
- [Trim stats file](./trim-stats-file.md) covers `chromatic trim-stats-file` output placement, its exit code on failure, its `-h`/`--help` text anywhere before `--`, and the webpack module filters.
- [Doctor](./doctor.md) covers `chromatic doctor`: the no-project gate, the three check sections and exit codes, fixes without a terminal and with `--yes`, the TurboSnap fix for Storybook and Vitest, adding `chromatic` under a minimum release age with one install, the installed `chromatic` version with its update choices and an offline lookup, picking a monorepo project, tests that run from the repository root, the closing hints, the skills pointer, the config's `projectId` against the token's project, what the Storybook preview reaches, from a stats file the user built, and the stylesheets, images and fonts TurboSnap can't see, with the `externals` fix and its last question starting on No, and the keys the pickers list on their hint lines. It also covers fix IDs and `--apply <id>`: applying one fix without a terminal, the check that applies nothing when an ID isn't offered, the commands for skipped questions and for fixes an applied one makes available, and the `chromatic.update:*` choices with bare `chromatic.update`.
- [Init](./init.md) covers `chromatic init`: setting up a Storybook or a monorepo package, dry run, the token step, every place it stops before writing (no git, nothing to set up, several projects, no Storybook for `--framework storybook`, tests that run from above, no `package.json`, no framework config), editing an existing config, writing the token's `projectId`, one install under a minimum release age, the doctor run it ends with, the skills pointer, and its prompts in a terminal.
- [Preflight and configuration](./preflight-and-config.md) covers the main command's offline option validation, `-h`/`--help`, the config file, and diagnostics and log files.
- [Patch build workspace](./patch-build.md) covers what `--patch-build` leaves in the checkout after it returns from the merge base: no untracked lockfile the installs wrote, with no lockfile committed, one committed, and one committed only on the branch, Yarn 1 and npm workspaces, and the user's ignored and untracked files kept, plus the refusal to start with untracked files. It runs offline.
- [Update check](./update-check.md) covers the main command's check for a newer `chromatic`: the registry each package manager returns, the fallback to the public registry, a package manager that never answers, `--skip-update-check`, and doctor's use of the same lookup. It needs no token or backend.
- [Publish a build](./publish-build.md) covers the networked main command: prebuilt publish, building a fixture's Storybook, exit once uploaded, dry run, skip, JUnit report, and the error outside a git repository on old and new git. It needs a token and a reachable backend.
- [TurboSnap on a real build](./turbosnap-only-changed.md) covers TurboSnap on a monorepo fixture: on by default and turned off, a prebuilt Storybook without a stats file, a fully skipped build for an unimported package, a workspace-package change traced to one story, the strict exit code, `--trace-changed`, the automatic metadata upload, the same-commit rebuild fallback, `--untraced` and `--externals` globs (including ones named like `constructor`), ignoring a dependency another workspace adds, a full build when an npm workspace in a subfolder upgrades a copy installed under the workspace, with pnpm and Yarn 1 controls, and two CLIs on a `pnpm-lock.yaml` change that only adds a comment, which must capture no story. It needs a token and a reachable backend.
- [Git calls across entry points](./git-calls.md) covers recording every git call a drive makes with its arguments and working directory (`run --record-git`), and paired real builds of two CLIs on one fixture copy, each on its own sibling branch (`branch`): TurboSnap 1.0, the TurboSnap 2.0 fallback, `run()` with `options.cwd` naming another repository and a `null` `gitTimeout`, the Action with `workingDir`, and an unparseable `package-lock.json`. It needs a token and a reachable backend.
- [Failing one git command](./fail-git.md) covers `run --fail-git`, which fails the git calls a prefix names and runs the rest, and with it a publish whose optional clone-depth read fails and keeps going, one whose required commit read fails and stops at `Retrieving git information`, and `getGitInfo()` with the uncommitted hash's read or the clone-depth read failing, each compared across two CLIs. The publish that keeps going needs a token and a reachable backend.
- [The CLI on an older git](./older-git.md) covers `git-version`, which builds a git release from source, and a TurboSnap 1.0 build in `monorepo-npm` on that git next to current git, with one sibling commit per drive so all share one baseline. Its first example is the fix for git older than 2.28 on git 2.15.0. It needs a token and a reachable backend.
- [Authenticated proxy](./proxy.md) covers `HTTPS_PROXY` and `HTTP_PROXY` with credentials, through a local proxy that requires Basic auth: a real publish through it, a wrong password, and keeping the password out of the CLI's debug log, the proxy dependency's `DEBUG` output, a value without a scheme, a reset S3 tunnel that makes an upload retry, an upload to S3 that stalls, and `doctor` and `init`'s token and registry lookups with direct HTTPS blocked or a proxy that never answers `CONNECT`. The publishes need a token and a reachable backend.
- [GitHub Action](./action.md) covers the Action bundle on a push event in an e2e fixture: the one-commit failure, a publish and its step outputs checked against diagnostics, the default `exitZeroOnChanges` outside a merge queue and the input that turns it off, boolean, string and multi-line inputs, `workingDir` in a monorepo, undeclared inputs, and the merge base against the branch with the same inputs. It needs a token and a reachable backend.
- [Patch build install output](./patch-build-install-output.md) covers `--patch-build` when the dependency install prints too much to keep: installs that overflow the output buffer on both branches or only at the merge base, with their exit codes, Sentry event counts and output size, output that fits as a control, and a project token at the point where the output is cut staying redacted in `chromatic.log`. It needs no token or backend.
- [Sentry reporting](./sentry.md) covers what the CLI and the Action send to Sentry, captured offline in a local sink: an event's count and payload, that user errors send nothing, that tokens are redacted, and whether the Action delivers it before exiting.
- [E2E build with Vitest](./e2e-vitest.md) covers `--vitest` on the `react-vitest` fixture: a baseline, a component change traced to one test, TurboSnap 2.0 hashes without the missing-config warning, `turbosnap-manifest --vitest`, the refusal when the tests ran without `turboSnap: true`, and the `TurboSnap found Vitest stories without instrumentation` warning for a partly instrumented project, silenced by `--untraced`. It needs a token and a reachable backend, except for the manifest.
- [E2E build with Playwright](./e2e-playwright.md) covers `--playwright` on the `react-playwright` fixture: a baseline, a build after a commit, an `--output-dir` and a `TMPDIR` with a space, the `254` refusal with `--only-changed`, and the `51` failure when the tests haven't run. It needs a token and a reachable backend.
- [E2E build with Cypress](./e2e-cypress.md) covers how `--cypress` picks its package: a build in a project without `@chromatic-com/cypress` stops at the build step, naming that package, with `--playwright` and `--vitest` as controls. There is no Cypress fixture, so a full `--cypress` build isn't covered. It needs a token and a reachable backend.
- [Node API](./node-api.md) covers `run()` from `chromatic/node` as the Visual Tests addon calls it: the `code` it resolves with, each `experimental_onTaskError` call's `userError`, `exitCode` and error, for a fetch failure, a user error (React Native with `--only-changed`) and rejected options, the `253` exit with no `package.json`, and why its Sentry count is always 0; and `getGitInfo()` from `chromatic/node`: what it resolves with and logs in a dirty detached checkout, and its errors outside a repository and when git times out; and `getConfiguration()` from `chromatic/node`: the keys it resolves with for a config file that leaves a key out or sets one, and its errors for a wrong type. The React Native journey needs `CHROMATIC_REACT_NATIVE_PROJECT_TOKEN` and a reachable backend.
- [Share a Storybook](./share.md) covers `share()` from `chromatic/node` as the Visual Tests addon calls it, against a local fake index and S3: a complete share with `index.html` uploaded last, a failed upload, an abort, a refused reservation and a refused confirmation, and a caller without `onError`. It needs no token or backend.
- [Bun projects](./bun.md) covers the `monorepo-bun` fixture and a single-package Bun project: the packed CLI's merge-queue checks, a TurboSnap 1.0 build after a `package.json` change (CAP-5027), and `doctor --apply chromatic.update` with `bun.lock` in a single package and in the monorepo (CAP-5972), plus a quick main-against-branch check for a fix that adds Bun support. The packed-CLI and TurboSnap journeys need a token and a reachable backend.

- [React Native commands](./react-native.md) covers `chromatic react-native-build` for Android and `chromatic generate-manifest` against stand-ins for Expo, Gradle and `@storybook/react-native`: a build that moves the APK into the output folder, a missing APK or a folder in its place, an existing output with and without `--overwrite`, an unknown platform and iOS off macOS, a manifest from the default and a custom config folder, a missing config folder or a file in its place, and a missing `--output-dir`. It needs no token or backend. For a change to only these commands' `--help` text, run `$S fixture`, then `$S run <label> --cwd "$FIXTURE" -- <command> --help`, and check the text and exit code `0`.

Not covered: the surfaces SKILL.md lists as not covered yet.

Covered, but no recipe yet: dependency (lockfile) changes beyond `ts-dependency-scope`, `ts-npm-nested-lockfile`, `ts-package-file-fallback` and `ts-lockfile-comment` on a real TurboSnap build, `COMPONENTOWNERS` upload, and the `CHROMATIC_TURBOSNAP_*` environment variables. Build these from the fixtures and helper commands above, and say in the report which steps follow no recipe.
