---
name: verify-chromatic-cli
description: Drive the locally built Chromatic CLI (`chromatic` / `dist/bin.cjs` in chromaui/chromatic-cli) the way a user does from a terminal and capture proof — stdout, stderr, exit codes, written files, TTY output. Use whenever a change to bin-src/, node-src/, action-src/ or action.yml affects behavior or output, or a change affects what the CLI or the Action sends to Sentry, before calling it done or opening or updating a PR, and when reviewing one whose evidence doesn't cover the change; for comparing main against a branch; for testing in the e2e fixture projects (Vite, webpack, rsbuild; npm, Yarn 1, Yarn 4, pnpm and Bun monorepos); and for trying a published canary. Covers the main publish command and its option/config preflight, `--only-changed` TurboSnap builds, `trace`, `turbosnap-manifest`, `trim-stats-file`, `doctor`, `init`, the GitHub Action's inputs and outputs on a push or in a merge queue, what `run()` from `chromatic/node` returns and passes to `experimental_onTaskError` (the Visual Tests addon's path), what `runAll()` from `chromatic/node` does with context fields its caller sets, what `getGitInfo()` from `chromatic/node` resolves or rejects with and logs, what `getConfiguration()` from `chromatic/node` resolves or rejects with for a config file, what `share()` from `chromatic/node` resolves with and uploads against a local fake index and S3, the Sentry events the CLI and the GitHub Action send, counted offline in a local sink, the telemetry event a failed Storybook build sends, read from the debug log without sending it, and the repo's own Storybook of CLI messages, rendered in a browser and compared across refs.
---

# Verify the Chromatic CLI

The product is a Node CLI (`chromatic`, published as the `chromatic` npm package). Users run it in their own JS project. It builds or reads a Storybook, authenticates against the Chromatic backend (`https://index.chromatic.com/graphql`, or `CHROMATIC_INDEX_URL`), uploads, and waits for visual tests. It also ships offline utility subcommands. Here you drive `dist/bin.cjs`, the same bundle npm ships, or for the GitHub Action (`action-src/`, `action.yml`) `action/register.cjs`, the bundle the Action runs, or for Node API callers such as the Visual Tests addon `run()`, `runAll()`, `getGitInfo()` and `getConfiguration()` from `dist/node.cjs` ([`features/node-api.md`](features/node-api.md)) and `share()` from it ([`features/share.md`](features/share.md)). You never drive `node-src/` directly.

Other surfaces in this repo are not covered here yet: a real React Native build (iOS needs a Mac with Xcode, Android the Android SDK; [`features/react-native.md`](features/react-native.md) drives `react-native-build` and `generate-manifest` against stand-ins for those tools, publishes a prebuilt app with `--storybook-build-dir`, publishes with a failing custom `reactNative` build command, and runs Storybook's real story indexer on Storybook 10 and 9), and a full `--cypress` build (no fixture; [`features/e2e-cypress.md`](features/e2e-cypress.md) drives `--cypress` up to the build step, where it names the package it needs). The repo's own Storybook, which shows CLI terminal output as stories that Chromatic's UI Tests snapshot, is covered by `stories` ([`features/message-stories.md`](features/message-stories.md)).

Everything goes through one helper, `scripts/control-chromatic`, which is executable. Invoke it by path from the repo root:

```bash
S=.agents/skills/verify-chromatic-cli/scripts/control-chromatic
export RUN_ID=my-change-$(date +%s)   # isolates this run's state; pick a fresh one per run
```

## Launch

There is no server to keep alive. "Launch" means: install deps once, build the CLI bundle, and build one Storybook to get a `preview-stats.json` fixture. Each drive is then a separate short-lived process.

```bash
$S setup        # yarn install --immutable, yarn build, yarn build-storybook -o $WORK/storybook-static
eval "$($S env)" # exports REPO WORK EVIDENCE SB_DIR SB_STATS FIXTURE CLI CHECKOUT CHECKOUT_SB_DIR CI_SHAPES for this RUN_ID
```

Ready means `$S setup` ends with `==> setup done for RUN_ID=…` and `$S doctor` exits 0. A cold `setup` takes a minute or two, mostly install and build.

After you edit source, run `$S rebuild` before driving again. Use `$S rebuild --storybook` if the change affects stories or `.storybook/`. Driving a stale `dist/` proves nothing, and `doctor` fails on it.

Setup facts the helper already handles, so don't reintroduce these mistakes by hand:
- Yarn 4 comes from corepack (`packageManager` field). The helper sets `COREPACK_NPM_REGISTRY=https://registry.npmjs.org`, so corepack does not need `repo.yarnpkg.com`.
- The helper pipes `:` into `yarn build-storybook`. Checkouts before 77249cd3 (2026-10-28) need that: with stdin=`/dev/null` their build fails with `TypeError: process.stdin.unref is not a function` from `.storybook/clackCapture`. Current checkouts build either way.
- The Storybook goes to `$WORK/storybook-static`, never the repo's shared `storybook-static/`, so concurrent runs do not trample each other.

## Doctor

```bash
$S doctor
```

This is read-only. Each line starts with `PASS`, `FAIL` or `INFO`, and the command exits 1 on any `FAIL`. It checks:
- Node >= 22.
- `dist/bin.cjs --version` equals `package.json` version.
- `dist/` is newer than every non-test file in `bin-src/` and `node-src/`, and `action/register.cjs` exists and is newer than every non-test file in `node-src/` and `action-src/`.
- This run's `$SB_STATS` exists.
- Whether the backend answers, as INFO. Unreachable is not a failure, because only journeys that authenticate need it.
- Whether `CHROMATIC_PROJECT_TOKEN` is set, as INFO. The value is never printed.
- The tmux sessions and throwaway checkout this run owns, and the evidence path.

Run it first, and again whenever output looks wrong.

## Drive

Two drivers, both writing to `$EVIDENCE/<label>/`:

```bash
# Non-interactive (what CI users see). stdin is an empty pipe, so the CLI is non-TTY.
$S run <label> [--cwd DIR] [--cli BUNDLE] -- <chromatic args...>
#   writes command.txt, stdout.txt, stderr.txt, exit_code; prints exit + heads of both streams

# Interactive TTY (clack spinners, interactive rendering). Runs in tmux session vcc-$RUN_ID-<label>
# on its own tmux server (tmux -L vcc-$RUN_ID-<label>), so it gets your shell's environment.
$S tty <label> [--cwd DIR] [--cli BUNDLE] [--timeout SECS] -- <chromatic args...>
#   writes command.txt, pane.txt (full scrollback), exit_code; kills its own session when done

# --cli BUNDLE drives another bin.cjs (from build-ref or install-published) for this drive only.
# A relative path is resolved against your shell's cwd, not --cwd.

# The GitHub Action built beside the CLI bundle (action/register.cjs) for a push of --cwd's HEAD.
# Arguments are action inputs as name=value and become INPUT_<NAME>; projectToken and token (any case) are REDACTED in command.txt.
# Also writes outputs.json, the step outputs a workflow would read. Recipe: features/action.md.
$S run <label> --action [--cwd DIR] [--cli BUNDLE] -- projectToken=chpt_0000000000000000 skipUpdateCheck=true

# run() from the chromatic/node bundle built beside the CLI bundle (dist/node.cjs), as the Visual Tests addon calls it.
# Arguments are flags=<json>, options=<json>, argv=<json>, globs=<json> and abort=<ms> (abort experimental_abortSignal that
# long after the upload step starts), or context=<json> to call runAll() instead;
# wait=<ms> keeps the caller alive that long after run() settles, as Storybook does, to catch what the CLI does after it;
# what it returned, every experimental_onTaskError call, and the runtime and git.matchesBranch answers each start and
# complete callback saw land in node-api.json; token values in the JSON are REDACTED in command.txt. Recipe: features/node-api.md.
$S run <label> --node [--cwd DIR] [--cli BUNDLE] -- 'flags={"interactive":false,"skipUpdateCheck":true}'

# getGitInfo() from the same bundle, with only a logger or with options=<json>; what it resolved or rejected with and every
# line it logged land in git-info.json. Recipe: features/node-api.md.
$S run <label> --git-info [--cwd DIR] [--cli BUNDLE] [-- 'options={"gitTimeout":200}']

# getConfiguration() from the same bundle, run in --cwd, with no argument or with configFile=<path>; the object it
# resolved with and its keys, or what it rejected with, land in configuration.json. Recipe: features/node-api.md.
$S run <label> --configuration [--cwd DIR] [--cli BUNDLE] [-- configFile=other.json]

# share() from the same bundle, against a local fake index and S3 on 127.0.0.1, so it needs no token. It builds the
# Storybook in --cwd. Arguments are the fakes' failure modes (fail=<file>, abort=<file>, reserve=error, confirm=error,
# callback=throw); what share() gave the caller and what the fakes saw land in share-api.json. Recipe: features/share.md.
$S run <label> --share --cwd "$F" [--cli BUNDLE] -- fail=iframe.html

# --record-git, with any of the above: every git call the drive makes, the Storybook build's included, lands in
# git.jsonl as {"cwd", "argv"}, plus "stdin" for a call with a --stdin argument, and then the git your shell would run runs it. Recipe: features/git-calls.md.
$S run <label> --record-git [--cwd DIR] [--cli BUNDLE] -- <chromatic args...>
```

- `--cwd` defaults to the repo root. Use the repo root (or a fixture's root) for `trace` and `turbosnap-manifest`. `trace` matches changed files relative to the git root, and `turbosnap-manifest` resolves `-s` against its project root (`-b`, else cwd).
- Run the main command in a fixture project so `chromatic.log`, `chromatic-diagnostics.json` and `chromatic.config.json` never land in the checkout. Create one with `$S fixture`, which makes a disposable `package.json` plus a git repo with one commit at `$FIXTURE`.
- Arguments after `--` are passed to `node dist/bin.cjs` literally. For E2E drives only (args include `--vitest`, `--playwright` or `--cypress`), both drivers set `NODE_PATH` to `<cwd>/node_modules`, so the bundle can load the project's E2E package, such as `@chromatic-com/vitest`. Other drives run without it, because `NODE_PATH` is a fallback for every `require` and would hide a CLI that fails to resolve a package the project installs. Env vars like `CHROMATIC_INDEX_URL`, `CHROMATIC_PROJECT_TOKEN` and `LOG_LEVEL` pass through from your shell, for `tty` too. `DISABLE_ERROR_MONITORING` doesn't: drives run with it set to `true`, so no drive reports to the real Sentry project, except drives of a `build-ref --sentry` bundle, which report to a local sink instead (below).
- Journeys that need new commits (TurboSnap) run in an e2e fixture (`$S e2e-fixture`, below), never on the developer's branch. When the change is to the repo's own Storybook, use a throwaway checkout instead: `$S checkout` adds a git worktree of `HEAD` at `$CHECKOUT` on a local branch `vcc-$RUN_ID`, sharing the repo's `node_modules`. `$S checkout-storybook` builds its Storybook into `$CHECKOUT_SB_DIR`. Drive it with `--cwd "$CHECKOUT"`. Never commit on the developer's branch.
- Assert on stable handles: the exact message strings in `node-src/ui/messages/**`, exit codes from `node-src/failure/exitCodes.ts` (0 OK, 1 changes, 254 INVALID_OPTIONS, 255 UNKNOWN_ERROR, 201 FETCH_ERROR, 253 PACKAGE_JSON_NOT_FOUND, …; 253 is what `run()` returns from `endRunWithoutPackageJson` before it reads options, so it sets no `exitCodeKey`), file paths, and JSON keys read with `jq`. Do not assert on timestamps or log prefixes.

The per-feature recipes are in [`features/`](features/README.md). Read its README first.

## Compare, reproduce elsewhere, try a canary

Most verification is "the branch behaves differently from main, in a project like the user's". The helper covers that too, so don't hand-roll copies of `dist/` or ad-hoc run scripts:

- **Branch vs merge base.** `BASE=$(git merge-base HEAD origin/main)` then `MAIN_CLI=$($S build-ref main "$BASE")` builds the branch's common ancestor with `origin/main` in a detached worktree under `$WORK` that shares `node_modules`. This isolates the branch's changes from later main commits, including release version bumps. Check both assignments' exit statuses before continuing; on a successful build, stdout contains only the bundle path. Drive both with the same arguments: `$S run <label>-main --cli "$MAIN_CLI" -- …` and `$S run <label>-branch -- …`, then diff the outputs with `jq` (drop `generatedAt` from manifests). Any ref works, such as a PR head you fetched. Because the worktree shares this checkout's `node_modules`, `build-ref` refuses to build when `package.json` or `yarn.lock` differ (including uncommitted edits), exits 2, and prints no bundle path. For a branch that changes either manifest, pass `--install`: the ref then gets its own `node_modules`, installed with `yarn install --immutable` from its own `yarn.lock` and this checkout's Yarn cache, in about 20 seconds when the cache has every package, so `MAIN_CLI=$($S build-ref main "$BASE" --install)` builds the exact merge base. Don't copy a `dist/` out of the repo: the bundle resolves externals such as `semver` from the `node_modules` beside it and fails with `Cannot find module`.
- **An e2e fixture project.** `e2e/fixtures/` has bare Storybook projects: `react-vite`, `react-webpack5` and `react-rsbuild` (npm, Storybook at the root), and `monorepo-npm`, `monorepo-yarn-classic`, `monorepo-yarn`, `monorepo-yarn-pnp`, `monorepo-pnpm` and `monorepo-bun` (Storybook in `packages/ui`, which imports `@myorg/shared`; nothing imports `@myorg/backend`). `monorepo-yarn-pnp` is Yarn Plug'n'Play with no `node_modules`: a plain drive is what the GitHub Action and `npx` see, and prefixing it with `NODE_OPTIONS="--require $F/.pnp.cjs --experimental-loader $F/.pnp.loader.mjs"` is what `yarn chromatic` sees. `react-vitest` and `react-playwright` are E2E projects with no Storybook of their own, driven with `--vitest` and `--playwright`; `e2e-fixture` also installs Playwright's Chromium and runs their tests (see [`features/e2e-vitest.md`](features/e2e-vitest.md) and [`features/e2e-playwright.md`](features/e2e-playwright.md)). See `e2e/README.md`. `F=$($S e2e-fixture <name> [copy] | tail -1)` runs `yarn fixture` into `$WORK/e2e-<name>[.<copy>]`, its own git repo with one commit and a frozen install, then switches it to a branch `vcc-$RUN_ID-<name>[.<copy>]-<short sha>` and prints its path last. Each name and copy can be prepared once per run: reuse it (`F=$WORK/e2e-<name>`) for later read-only journeys, and pass a copy name when you need another independent copy. That branch matters: every prepared copy starts on `main`, and copies publishing to one project on the same branch use each other's builds as baselines, so TurboSnap fails with `missing git history`. The copy's own commit SHA makes the name unique even when a later session reuses the same `RUN_ID`. Commit edits with `$S commit "$F" "<message>"`. To run two CLIs on the same change, give each its own sibling branch from one commit with `$S branch "$F" <name> [<start>]`, which checks out `<copy's branch>-<name>` and prints it, so the name stays unique to the copy ([`features/git-calls.md`](features/git-calls.md)). Drive a Storybook fixture's main command with `--cwd "$F"` (or `"$F/packages/ui"`) and `--build-script-name build-storybook`: the fixture scripts leave out the stats flag, so this exercises the CLI adding it. The E2E fixtures have no `build-storybook` script; drive them as their recipes say. For a prebuilt Storybook or the offline subcommands, build it yourself with `(cd "$F" && : | npx storybook build --stats-json)`, or `(cd "$F/packages/ui" && : | npx storybook build --stats-json)` for a `monorepo-*` fixture. In `monorepo-yarn-pnp`, `npx` can't see the installed `storybook`, so use `(cd "$F/packages/ui" && : | yarn build-storybook --stats-json)`. Installs need the npm registry, and `monorepo-pnpm` and `monorepo-bun` fetch their pinned pnpm or Bun with `npx`, so neither needs to be installed (see [`features/bun.md`](features/bun.md)).
- **A CI checkout.** `$S fixture` is a `git init` project with one branch and one commit, and a hand-built scratch repo usually has every branch local, full history and HEAD on a branch. Most customers' CI checkouts have none of those, so a git behavior that works there can fail for them. `$S fixture --ci <shape>` makes `$FIXTURE` the way a CI provider checks out branch `feature` or its pull request. `feature` forks from `main` after 55 commits, and `main` has 3 more since. The origin is a bare repository under `$WORK` that the CLI's own `git remote update` fetches from over `file://`. The command prints the checkout's HEAD, local branches, commit count and whether it is shallow, then its path. Every build has the same commit SHAs. `$CI_SHAPES` lists the shapes:
  - `local`: the control, a developer's clone. `feature`, `main` and an orphan `unrelated` branch are all local, with full history and HEAD on `feature`.
  - `gha-push` and `gha-pr`: actions/checkout's default for a push (HEAD on `feature`) and a pull request (detached on the test merge of `feature` into `main`), at depth 1 with no tags.
  - `gha-push-full` and `gha-pr-full`: the same with `fetch-depth: 0`, so every other branch exists only as `origin/<name>`.
  - `gitlab-branch`, `gitlab-mr` and `gitlab-branch-full`: GitLab's runner, detached with no local branches, at depth 20 (the default) or full (`GIT_DEPTH: 0`, which also fetches every branch as `origin/<name>` and every tag). A merge request pipeline fetches only its commit.
  - `circleci-branch`: CircleCI's blobless checkout, with `feature` and `main` local. CircleCI no longer prints its checkout script, so this follows the last published one.
  - `bitbucket` and `bitbucket-docs`: Bitbucket's default clone of one branch at depth 50, and the same after the `git fetch origin main:main` that Chromatic's docs add.

  A change under `node-src/git/` or to `--patch-build` reruns each of its verification rows in every shape, on both CLIs, and compares what the CLI tells the user with git's own answer in that checkout. Git exits 128 when it can't resolve a ref and 1 when the refs share no history; a CLI message that names the other cause is a failure even when the exit code is right. The shapes hold no Storybook, so they cover rows that stop before the build, such as `--patch-build`'s workspace step; a TurboSnap row still runs in an e2e fixture. Recreate the fixture before every drive, because a drive fetches into it and checks out other commits. Take git's answer after `git remote update`, which the CLI runs first and which can change it: `HEAD...origin/main` goes from 128 to 1 in `gha-push` and `gha-pr`, and to 0 in `gitlab-branch` and `gitlab-mr`. With the closed index URL below, a row whose merge base resolves stops at authentication with exit `201`, so nothing leaves the machine. For example, with `MAIN_CLI` from `build-ref`:

  ```bash
  export CHROMATIC_INDEX_URL=http://127.0.0.1:9
  for shape in $CI_SHAPES; do
    $S fixture --ci "$shape" > /dev/null
    (cd "$FIXTURE" && git remote update > /dev/null && git merge-base --all feature main; echo "git exit $?") > "$EVIDENCE/git-$shape.txt" 2>&1
    for side in main branch; do
      $S fixture --ci "$shape" > /dev/null
      if [[ $side == main ]]; then cli=$MAIN_CLI; else cli=$CLI; fi
      $S run "patch-$shape-$side" --cwd "$FIXTURE" --cli "$cli" -- -t chpt_0000000000000000 --skip-update-check --patch-build feature...main
    done
  done
  ```
- **Some other project.** When no fixture has the layout you need, prepare the closest fixture and change the copy. Commit before driving: TurboSnap and the manifest hash files on disk, and they skip any file git doesn't track. Don't add scenario-specific files to `e2e/fixtures/` itself.
- **Sentry reporting.** `build-ref <name> <ref|WORKTREE> --sentry` builds a release bundle (as the release scripts do) with its DSN pointed at a local sink, `--sentry-dev` builds a development bundle (as this repo's CI does) the same way, and `run`/`tty` record what each drive of it sends in `$EVIDENCE/<label>/sentry.jsonl` and print the event count. Use it for any change to what reaches Sentry instead of building an interceptor by hand. The CLI reports by default only from a release build that talks to production Chromatic, so sink drives opt in with `DISABLE_ERROR_MONITORING=false`; `--sentry-default` drives one without it, the way a customer's run goes. Recipe: [`features/sentry.md`](features/sentry.md).
- **An equivalence run, for a change that must keep behavior.** `.agents/skills/verify-chromatic-cli/scripts/equivalence` drives every scenario in `.agents/skills/verify-chromatic-cli/scripts/equivalence-scenarios.txt` with `--sentry` builds of the merge base and of this checkout, compares exit codes, stdout, stderr and Sentry events without their stack traces, which any rebuild moves (check a change to stack traces, or to `publish-zip`'s debug log, which it doesn't compare, by hand), and writes the table to `$EVIDENCE/equivalence.md`. Its publishes need a disposable project's `CHROMATIC_PROJECT_TOKEN`, and `--offline` leaves them out. For a branch that changes `package.json` or `yarn.lock`, `--install` gives both builds their own install, as `build-ref --install` does; giving only the base one would make Sentry's module list differ.
- **A published canary or release.** `PUB_CLI=$($S install-published canary <version> | tail -1)` installs `chromatic@<version>` under `$WORK`, waiting for a fresh canary to reach npm (about a minute after its release job passes). Drive it with `--cli "$PUB_CLI"`.
- `$S cleanup` removes all of these.

Driving through `$S run` or `$S tty` matters: they give the CLI a pipe or TTY on stdin, so it takes the same non-interactive or interactive path a user's CI or terminal does.

## Evidence

- Location: `$EVIDENCE` = `${VERIFY_ROOT:-${TMPDIR:-/tmp}/verify-chromatic-cli}/$RUN_ID/evidence/`. Cleanup never deletes it.
- Every proof has `command.txt` (cwd and exact argv), both output streams or the TTY pane, and `exit_code`. If the feature writes files (trimmed stats, diagnostics JSON, log file, JUnit XML), copy them into `$EVIDENCE/<label>/` or write them there directly with flags like `--diagnostics-file "$EVIDENCE/<label>/d.json"` or `--log-file "$EVIDENCE/<label>/chromatic.log"`, which the drive's token and proxy-password redaction then covers. Then inspect them with `jq`, `wc` or `ls`.
- Proof standards:
  - Exercise the real user path, which is `dist/bin.cjs` with real flags. Do not import `node-src` functions, add test-only flags, or vi-mock anything.
  - Capture the action and the resulting state. An exit code alone is not proof. Pair it with the message or file that shows why.
  - Verify side effects alongside visible output. `trim-stats-file` writes a file. A publish creates a build on Chromatic. Diagnostics contain the resolved options.
  - `--dry-run` is not offline. It still authenticates and, per `node-src/tasks/initialize/announceBuild.ts`, still announces a build to the backend. It skips only upload, verify and snapshot ("Skipped due to --dry-run"). Never use it as a "safe, local" mode.
  - Mocks are allowed only at an existing production boundary. The only one is `CHROMATIC_INDEX_URL`, which selects the backend. Point it at staging (`https://index.staging-chromatic.com`) or dev, never at a hand-rolled fake that you then call proof of a publish. One exception: [`features/react-native.md`](features/react-native.md) checks the offline `react-native-build` and `generate-manifest` paths with the stand-ins `$S fixture --react-native` writes for `npx`, Gradle and `@storybook/react-native`. Those runs prove only what the CLI does around those tools. They are never proof of a native build or a publish. A second exception: [`features/fail-git.md`](features/fail-git.md) makes chosen git calls fail through `run --fail-git` and runs every other call on the real git. Those runs prove what the CLI does when git refuses that command, never how a particular git version or checkout behaves; [`features/older-git.md`](features/older-git.md) runs a real older git for that. A third exception: [`features/notify.md`](features/notify.md) points `CHROMATIC_NOTIFY_SERVICE_URL` at a local stand-in for the notify service while the index, S3 and the result polling stay real. Those runs prove what the CLI does with the progress socket, never what the real notify service sends.
- CLI 18.13.1 and later keep the project token and session JWT out of diagnostics and log files (CAP-5317). Older releases, which `install-published` can install, put the raw token at `.analytics.client.client.env.CHROMATIC_PROJECT_TOKEN`, the session JWT at `.analytics.client.headers.Authorization`, and any `-t <token>` in `.options.originalArgv`. See `publish-build` and the `diag-files` journey. Always pass real tokens via `CHROMATIC_PROJECT_TOKEN`, never `-t`. The helper writes a `-t` value to `command.txt` as `REDACTED`. After each `run` and `tty`, it also replaces the drive's project tokens (`CHROMATIC_PROJECT_TOKEN`, `-t` and `--project-token` values, the Action's `projectToken` and `token` inputs, and the strings `run --node` hides in its JSON arguments) with `REDACTED` in every file under `$EVIDENCE/<label>/`, because the CLI prints a token the index rejects in full; `$S cleanup` does the same across `$EVIDENCE` for the `CHROMATIC_PROJECT_TOKEN` in its shell. A token in `chromatic.config.json` or `.env` isn't replaced. The CLI writes `<redacted>` where it hides a token itself, so a `REDACTED` in a file the CLI wrote, such as `d.json`, `chromatic.log` or `sentry.jsonl`, or a stream the token shouldn't reach, means the CLI leaked it there. Count `REDACTED` as well as the token when you check the CLI's own redaction. `$S cleanup` deletes `.analytics` and redacts `-t` values in `.options.originalArgv` in every JSON file in `$EVIDENCE`, so run it before sharing evidence.

## Cleanup

```bash
$S cleanup
```

It stops only the tmux servers this `RUN_ID` started, as recorded in `$RUN_DIR/tmux-sessions`. It never kills by process name. It removes the `$CHECKOUT` worktree and deletes its `vcc-$RUN_ID` branch, removes `$WORK` (the Storybook builds, the fixture, trimmed stats), scrubs every JSON file in `$EVIDENCE`, and then lists the surviving `$EVIDENCE`. Run it after every failed iteration too. It does not touch the developer's branch, working tree, `node_modules/` or `dist/`. The next run reuses them.

A real publish (`publish-build`) leaves a build on the Chromatic project. Cleanup cannot undo that. Use a disposable project token or staging.

## Helpers

| Command | What it does |
|---|---|
| `$S setup` | Install, build the CLI, build this run's Storybook stats fixture |
| `$S rebuild [--storybook]` | Re-run `yarn build` (plus the Storybook fixture) after source edits |
| `eval "$($S env)"` | Export `REPO WORK EVIDENCE SB_DIR SB_STATS FIXTURE CLI CHECKOUT CHECKOUT_SB_DIR CI_SHAPES` for `RUN_ID` |
| `$S doctor` | Read-only health check; exit 1 on any FAIL |
| `$S fixture [--ci <shape> \| --react-native]` | (Re)create the disposable project at `$FIXTURE`, as `git init` or as a CI provider checks it out, or with stand-ins for Expo, Gradle and `@storybook/react-native`; prints its path last |
| `$S e2e-fixture <name> [copy]` | Prepare `e2e/fixtures/<name>` at `$WORK/e2e-<name>[.<copy>]` on its own branch `vcc-$RUN_ID-<name>[.<copy>]-<short sha>`, running a Vitest or Playwright fixture's tests too; prints its path |
| `$S branch <dir> <name> [<start>]` | Check out a new branch `<copy's branch>-<name>` at `<start>` (default `HEAD`) in a copy `e2e-fixture` prepared; prints its name |
| `$S commit <dir> <message>` | Commit every change in a scratch repo under `$WORK`, without signing or hooks |
| `$S checkout` | Add a throwaway worktree of `HEAD` at `$CHECKOUT` on branch `vcc-$RUN_ID`; prints its path |
| `$S checkout-storybook` | Build `$CHECKOUT`'s Storybook into `$CHECKOUT_SB_DIR` |
| `$S stories <label> [--cwd D]` | Build the repo's own Storybook from `D` (default this checkout, or a `build-ref` worktree), render every story in a headless browser, and write each story's HTML to `$EVIDENCE/<label>/stories.json` ([`features/message-stories.md`](features/message-stories.md)) |
| `$S build-ref <name> <ref\|WORKTREE> [--sentry\|--sentry-dev] [--install]` | Build the CLI at a git ref (or this checkout as it is) under `$WORK`; prints its `bin.cjs`. `--sentry` (a release build) and `--sentry-dev` (a development build) point Sentry at the local sink. `--install` gives the ref its own `node_modules`, for a ref whose `package.json` or `yarn.lock` differ |
| `$S install-published <name> <version>` | Install a published release or canary under `$WORK`; prints its `bin.cjs` |
| `$S git-version <version>` | Build that git release from kernel.org's tarball under `$WORK`, once per run; prints its `bin` directory, to put first on `PATH` ([`features/older-git.md`](features/older-git.md)) |
| `$S run <label> [--cwd D] [--cli B] [--action [--empty-push\|--merge-queue\|--event NAME FILE]\|--node\|--git-info\|--configuration\|--share] [--close-stdout] [--record-git] [--fail-git P [--fail-git-exit N] [--fail-git-stderr T]] -- args` | Non-TTY drive with captured stdout/stderr/exit; `--cli` picks another bundle, `--record-git` writes every git call the drive makes, with its arguments and working directory, to `git.jsonl`, `--fail-git` fails the git calls whose command starts with the words `P` and runs the rest ([`features/fail-git.md`](features/fail-git.md)), `--close-stdout` closes the stdout pipe after its first line, as a reader that goes away does, `--action` drives the Action beside it with `name=value` inputs and writes its outputs to `outputs.json`, with `--empty-push` sending the empty push payload act sends, `--merge-queue` running it for a merge queue (`merge_group`) instead of a push, and `--event NAME FILE` running it for any event with the JSON payload in `FILE`, `--node` calls `run()` from the `node.cjs` beside it with JSON `flags=`, `options=` and `argv=`, or `runAll()` with `context=`, and records the result in `node-api.json`, `--git-info` calls `getGitInfo()` from it and records the result and its log lines in `git-info.json`, `--configuration` calls `getConfiguration()` from it in `--cwd` and records the result and its keys in `configuration.json`, `--share` calls `share()` from it against a local fake index and S3 and records the result in `share-api.json`; a `--sentry` bundle's events land in `sentry.jsonl`, opted in unless `--sentry-default` |
| `$S tty <label> [--cwd D] [--cli B] [--timeout N] -- args` | TTY drive on its own tmux server; captured pane + exit |
| `$S cleanup` | Stop owned tmux servers, remove the checkout, ref builds, and `$WORK`, scrub and keep `$EVIDENCE` |

Keep the feature map honest as the CLI changes. See `/maintain-verification-skill`.
