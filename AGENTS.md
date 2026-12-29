# AGENTS.md

Guidance for coding agents working in `chromaui/chromatic-cli`, the `chromatic` npm package (CLI, GitHub Action, the `chromatic/node` API, and the `isChromatic()` helper that `chromatic` and `chromatic/isChromatic` export from the root `isChromatic.*` files).

The CLI is how users get their work into Chromatic. It runs in the user's own project, usually in CI. It builds their Storybook (or reads a prebuilt one, an E2E archive, or a React Native app), works out the git context and baseline, uploads the build, and waits for Chromatic's visual tests. Its exit code tells CI whether the build passed. The same pipeline ships three ways:

- The `chromatic` binary (`bin-src/register.js`), which also routes to a few utility subcommands.
- The GitHub Action (`action-src/`, `action.yml`), which maps action inputs to the same options.
- The Node API (`chromatic/node`, built from `node-src/index.ts`). chromaui/addon-visual-tests, the Visual Tests addon for Storybook, depends on it. Anything the addon imports from `chromatic/node`, whether a function such as `run`, `share`, `getGitInfo`, `getConfiguration` or `createLogger`, or a type such as `Context`, `InitialContext`, `Options`, `Configuration`, `GitInfo` or `TaskName`, is a public contract, and changing it is a breaking change for the addon. To see what it imports, search the addon's `src/` for `chromatic/node`; most imports are in `src/utils/chromaticNode.ts`, `src/runChromaticBuild.ts`, `src/preset.ts`, `src/types.ts`, `src/buildSteps.ts`, and `src/utils/updateChromaticConfig.ts`.

## This repository is public

Everything you write here is visible to the world, and much of it cannot be fully deleted: PR titles and bodies keep their edit history, branch names stay in the PR timeline, and notifications go out the moment something is pushed or opened.

Work often starts from a Linear ticket or bug report that contains private details. Those details stay there. Never put any of the following into a branch name, commit message, PR title or body, review comment, code comment, test fixture, or CHANGELOG entry:

- Customer or company names, or the names, emails, or handles of people at those companies
- Chromatic app IDs, project IDs, build numbers or URLs, or project tokens (`chpt_…`)
- Customer repository names, file paths, package names, story names, or snippets of their code or config
- Logs, stack traces, or screenshots from customer builds
- Links to Linear, Slack, Intercom, Zendesk, or other internal tools (Linear URLs embed the issue title)

**Exception: Obvious links.** PR bodies may link to Obvious project, thread, and PR-artifact pages (`app.obvious.ai/...`). Those pages are restricted to Chromatic users, and reviewers need them to trace a PR back to the thread that produced it. The carve-out is narrow:

- PR bodies only. Not in branch names, commit messages, code comments, test fixtures, or CHANGELOG entries.
- The URL itself is public even though the page is not. Obvious builds URLs from the ticket title (e.g. `cap-1234-short-summary`), so the slug must meet the same bar as a branch name. If the title names a customer or anything else on the list above, use a neutral project name or leave the link out.
- Never quote or summarize the thread's content in the PR, since that content was written under the assumption that it stays private.

Instead:

- **Reference tickets by identifier only**, e.g. `CAP-1234`. Linear's GitHub integration links it automatically.
- **Name branches after the identifier**, e.g. `<username>/cap-1234` or `<username>/cap-1234-short-generic-summary`. Do not use the branch name Linear suggests; it is built from the issue title.
- **Write PR titles and descriptions from the diff**, describing the behavior that changed, not from the ticket text.
- **Reproduce customer setups generically.** Build fixtures with neutral names (`my-app`, `packages/ui`, `Button.stories.tsx`) and only the structure needed to trigger the bug.
- **Rewrite rather than quote** error messages and logs: keep the part that comes from this CLI, and replace anything that comes from the customer's project with a placeholder.

If you are unsure whether something is identifying, leave it out. If a ticket title itself names a customer, write a neutral title of your own.

## Label every pull request

Every PR needs exactly one bump label (`major`, `minor`, `patch`) and one release label (`release`, `skip-release`). CodeRabbit and Greptile review PRs automatically only when they're labeled `ai-review`, and the required `Capture review` check decides whether their approval is enough to merge. Load the `open-pull-requests` skill (`.agents/skills/open-pull-requests/`) when you open a PR, change its labels, or edit its body; it explains which labels to pick, what merging needs, and when and how to write release notes.

## Verify changes in the real CLI

Unit tests don't show that the CLI behaves correctly for users. Before you call a change to `bin-src/`, `node-src/`, `action-src/` or `action.yml` that affects behavior or output done, or a change to what the CLI or the Action sends to Sentry, or open or update a PR for it, load the `verify-chromatic-cli` skill (`.agents/skills/verify-chromatic-cli/`) and drive the built CLI through its `control-chromatic` helper. That covers comparing `main` against your branch (`build-ref`), reproducing a bug in an e2e fixture project with another builder or package manager (`e2e-fixture`), trying a published canary (`install-published`), and counting what the CLI or the Action sends to Sentry in a local sink (`build-ref --sentry`, then `run` or `run --action`). What the skill doesn't cover is listed at the top of its `SKILL.md`, and cases it covers but has no recipe for are listed at the end of `features/README.md`. A refactor or performance change that keeps output identical needs only tests and an explanation. When reviewing, re-run it only if the author's evidence doesn't cover the change. If the helper can't do what the change needs, extend it in the same PR instead of working around it. When you can't verify something, say what and why in the PR.

## Rules and checks

`yarn lint`, `yarn typescript:check` and `yarn test` enforce most of this repo's rules, and their failure messages say how to fix what they catch, so those rules aren't listed here. This section lists the checks CI runs beyond those three and the rules no check catches. When a mistake keeps coming back, add a check whose failure message says the fix, and list the rule here only when no local check can catch it.

Before pushing, also run:

- `yarn knip && yarn knip --production`. When `--production` reports an export that only tests, stories, or frames use, delete it, un-export it, or test it through its caller. A deliberate seam carries `@internal` with the reason, and a test-only helper goes in `knip.jsonc`'s `!…!` project patterns.
- `yarn build && yarn typescript:check-declarations`, which typechecks the bundled `dist/node.d.cts` the way a consumer with `skipLibCheck: false` loads it.
- `node e2e/checkStorybookVersions.mjs`, after changing an e2e fixture.

The merge queue also runs the packed CLI against every fixture in the `e2e-fixtures` matrix with `e2e/checkPackedCli.sh`. A new fixture needs a matrix row and an install command in that script.

No check catches these:

- Pick the release label as the [`open-pull-requests`](.agents/skills/open-pull-requests/SKILL.md) skill says.
- Write release notes as the [`open-pull-requests`](.agents/skills/open-pull-requests/SKILL.md) skill says.
- Keep private customer details out of public places ([This repository is public](#this-repository-is-public)).
- Verify behavior and output changes in the real CLI ([Verify changes in the real CLI](#verify-changes-in-the-real-cli)).
- Before you add a test, name the rule it guards: behavior a user or a caller relies on, such as an exit code, a file written, printed text, or a return value. Then name one plausible code change that would make the test fail and that types and other tests would miss. If you can't name both, don't add the test. List both for each added test in the PR description.
- Disable the `existsSync` lint only where anything at the path counts: an output path a build won't overwrite, a file read before it is rewritten (so a folder there fails instead of reading as empty), a lookup that must find what a build's own `existsSync`, or doctor's own lookup by name, finds, a path a build script's `-c` names, which doctor reports whatever is there, an input file the user names, which a pipe or device can carry, or a check that reports anything but a folder as "isn't a folder". Say why in the disable comment.
- Put a new deep module in its own folder directly under `node-src/`, never under `lib/`, with an `index.ts` that only re-exports, and add its name to `deepModules` in `eslint.config.mjs` in the same PR. Lint then keeps code outside it from a static relative import spelled into the folder that names anything but its `index.ts`, keeps tests outside it and the fixtures they import from mocking anything but that `index.ts`, and keeps it from importing the code above it, as [`PRIMITIVES.md`](PRIMITIVES.md) describes.
- Pass a git call the user's actual options (`ctx` or `{ log, options }`) when they're in scope, not `options: {}`. `Options.gitTimeout` is milliseconds; the config file's is seconds.
- Before deleting a guard that `@typescript-eslint/no-unnecessary-condition` flags, check the type against runtime data: where GraphQL or JSON input can be `null` or missing, add `| null` or `?` to the type and keep the guard. `eslint-suppressions.json` counts old hits per file, so a new hit in a file that lost an old one still passes `yarn lint`. After removing a hit, run `yarn lint --prune-suppressions`, and never suppress new ones.

## Primitives

[`PRIMITIVES.md`](PRIMITIVES.md) lists the building blocks the CLI is made of, such as the git runner, `HTTPClient`, `runCommand`, `runTask` and the failure module, and the known copies that bypass them. Before adding code that runs a process, calls the network, reads git or the environment, resolves an option, prints, or sets an exit code, find the primitive that does it there and compose it. Before you write code, classify the change to each primitive it touches as compose, extend or add, as that file defines them, and look for a compose or extend before you add one.

## Service map

The CLI talks to three things in the Chromatic stack: the index's GraphQL API, the S3 buckets the index hands it upload URLs for, and the notify service. After the CLI publishes a build, the backend runs extract, capture, and diff on the uploaded Storybook. The CLI never calls those services.

```
┌──────────────────────────────────────┐
│ Chromatic CLI (this repo)            │
└──┬──────────────┬─────────────────▲──┘
   │ GraphQL      │ S3 presigned    │ WebSocket:
   │ /graphql     │ POST uploads,   │ build progress
   │              │ sentinel GETs   │
   ▼              ▼                 │
┌──────────────┐ ┌──────────┐ ┌─────┴──────────┐
│ Index        │ │ S3       │ │ Notify service │
└──────────────┘ └──────────┘ └────────────────┘
```

| Service | Role | How the CLI talks to it |
|---|---|---|
| Index (chromaui/chromatic) | Owns apps, builds, tests, and baselines. Hands out upload URLs. Starts backend processing after publish. | Over GraphQL at `${CHROMATIC_INDEX_URL}/graphql` through `ctx.client` (`node-src/io/graphqlClient.ts`). CLI-token auth (`CreateCLITokenMutation` in `node-src/tasks/auth.ts`) and the share mutations (`node-src/lib/share/upload.ts`, `confirm.ts`) use `${CHROMATIC_INDEX_URL}/api` instead. Operations are inline strings next to the code that uses them. `chromatic init` and `chromatic doctor` don't use `ctx.client`: `bin-src/setup/projectId.ts` posts `CreateAppTokenMutation`, `{ app { id } }` and `{ app { features { isReactNativeApp } } }` straight to `${CHROMATIC_INDEX_URL}/graphql` through an `HTTPClient` of its own, with a 10-second limit. |
| Build storage (S3) | Holds the uploaded Storybook, metadata, and shared Storybooks. | The index returns presigned POST targets from `uploadBuild` (and `uploadStorybookShare`). The CLI posts files or one zip to them (`node-src/lib/uploadFiles.ts`, `uploadZip.ts`). For zips it polls a presigned sentinel URL until the server-side unpack writes `OK` (`waitForSentinel.ts`). |
| Notify service | Pushes build progress to the CLI. | Over a WebSocket at `CHROMATIC_NOTIFY_SERVICE_URL` (`node-src/lib/waitForBuildToComplete.ts`). If the socket fails, the CLI falls back to polling `SnapshotBuildQuery`. |

The CLI and the Action also report errors to Sentry (`node-src/errorMonitoring.ts`, imported first by `bin-src/main.ts` and `action-src/main.ts`; on by default only in a release bundle (built with `SENTRY_RELEASE`, see `tsdown.config.ts`) that talks to production Chromatic; `DISABLE_ERROR_MONITORING=false` turns it on for any run, as `development`, and `true` turns it off), send telemetry through the index's `TrackCLITelemetryEvent` mutation, and check the npm registry for newer versions (`node-src/lib/checkForUpdates.ts` for builds, `bin-src/setup/cliVersion.ts` for `init` and `doctor`, which also run the project's package manager to install).

## Feature map

One row per user-facing flow. [`.agents/skills/verify-chromatic-cli`](.agents/skills/verify-chromatic-cli/SKILL.md) holds the recipes for driving the flows it covers and proving they work. Its [`features/`](.agents/skills/verify-chromatic-cli/features/README.md) index lists which flows those are. This table is for finding where a flow lives.

| Flow | Entry point | Path | Outcome | Code |
|---|---|---|---|---|
| Publish a build | `chromatic` with no subcommand. Also the Action and `run()` in `chromatic/node`. | `run()` → `runAll()` → `runBuild()` in `node-src/index.ts` (alongside `checkForUpdates`), which passes `runSteps` (`node-src/renderer/steps.ts`) its ordered list of steps, each exported by its `node-src/tasks/` module: prepareWorkspace (only for `--patch-build`: checks out the merge base, so the rest of the pipeline runs against a different checkout) → auth (`createAppToken`, or `createCLIToken` with a user token; the `CLIAppInfo` query sets `isReactNativeApp`) → gitInfo (baselines, `--skip`) → storybookInfo → initialize (`announceBuild`) → build (runs `build-storybook` unless `--storybook-build-dir`) → prepare (file hashes, TurboSnap) → upload (`uploadBuild` + S3) → verify (`publishBuild`, poll until started) → snapshot (notify, then poll until complete) → optional JUnit `report` (only with `--junit-report` and without `--dry-run`) → restoreWorkspace (`runRestoreWorkspace` in a `finally`, only after `--patch-build` checked out a merge base, so it runs even if a step failed). | A build on Chromatic. The exit code comes from `node-src/failure/exitCodes.ts`: 0 passed, 1 changes, 2 errors, and more. | `node-src/options/` (`resolveOptions` turns flags, the config file and `run({ options })` into `ctx.options` before the steps), `node-src/tasks/*` (logic and step configs), `node-src/renderer/*` (the `runTask` engine, its Clack and log renderers, and `runSteps`), `node-src/ui/tasks/*` (each step's terminal text), `node-src/ui/messages/*` (user-facing text). Recipes: [`publish-build`](.agents/skills/verify-chromatic-cli/features/publish-build.md), [`preflight-and-config`](.agents/skills/verify-chromatic-cli/features/preflight-and-config.md), [`action`](.agents/skills/verify-chromatic-cli/features/action.md) for the Action |
| TurboSnap | On by default for Storybook builds, off with `--no-only-changed` or `"onlyChanged": false`, or off only on matching branches with `--no-only-changed <branch glob>`; off by default for Vitest, Playwright, Cypress and builds that name their stories with `--only-story-files` or `--only-story-names` (`resolveOnlyChanged` in `node-src/lib/turbosnap/onlyChanged.ts`), and for React Native. Vitest turns it on with `--only-changed`. On by default, a build TurboSnap can't trace, such as a prebuilt Storybook without `preview-stats.json`, warns and captures everything | TurboSnap 1.0: prepare traces changed git files through `preview-stats.json` to affected story files, and upload sends them as `onlyStoryFiles`. TurboSnap 2.0: prepare hashes the files behind the Storybook and uploads the roll-ups, and the index decides what to recapture. | Only affected stories are captured. Others inherit baselines. | `node-src/lib/turbosnap/`, `node-src/tasks/prepare/traceChangedFiles.ts`, `node-src/lib/baselines/` (baseline builds and changed files), `node-src/git/`. For TurboSnap 2.0, read [`node-src/lib/turbosnap/v2/README.md`](node-src/lib/turbosnap/v2/README.md) first: it explains how the manifest hashes decide recaptures. Recipe: [`turbosnap-only-changed`](.agents/skills/verify-chromatic-cli/features/turbosnap-only-changed.md) |
| E2E build | `--playwright`, `--cypress`, or `--vitest` on the main command | build runs the test framework's `build-archive-storybook` over its test archives instead of the user's Storybook. | Same as a Storybook build. | `node-src/lib/e2e.ts`, `node-src/tasks/build/`. Recipes: [`e2e-vitest`](.agents/skills/verify-chromatic-cli/features/e2e-vitest.md), [`e2e-playwright`](.agents/skills/verify-chromatic-cli/features/e2e-playwright.md); [`e2e-cypress`](.agents/skills/verify-chromatic-cli/features/e2e-cypress.md) covers how `--cypress` picks its package, and a full `--cypress` build isn't covered. |
| React Native build | Main command for a project the index marks `isReactNativeApp` | build runs the Android or iOS app build and generates a story manifest. prepare validates the artifact. | Same as a Storybook build. | `node-src/lib/react-native/`, `node-src/tasks/build/buildReactNative.ts`. Recipe: [`react-native`](.agents/skills/verify-chromatic-cli/features/react-native.md) for a prebuilt app (`--storybook-build-dir`) and a failing custom build command (`reactNative.androidBuildCommand` or `iosBuildCommand`) |
| Share a Storybook | `share()` in `chromatic/node` (used by the Visual Tests addon) | Reserve a share (`UploadShareMutation`) → build → prepare → upload to the share bucket → `ConfirmShare`. No Chromatic build or tests. | A temporary share URL. | `node-src/share.ts`, `node-src/lib/share/`, `node-src/tasks/uploadShare.ts`. Recipe: [`share`](.agents/skills/verify-chromatic-cli/features/share.md) |
| Utility subcommands | `chromatic trace`, `turbosnap-manifest`, `trim-stats-file`, `generate-manifest`, `react-native-build`, `init`, `doctor` | `bin-src/register.js` routes `argv[2]` to the matching camelCase file in `bin-src/`, such as `trim-stats-file` to `trimStatsFile.ts`, and a flag, an empty argument, `main` or nothing to the main command. `chromatic help [command]` shows help. Any other first word fails as an unknown command, and so does any other word before `--` that isn't a flag's value, both with exit 254. `-h` or `--help` anywhere before `--` shows that command's help instead of running it; `init` and `doctor` live in `bin-src/setup/` and `bin-src/doctor.ts`. `init` and `doctor` call the index: `createAppToken` checks the project token, then `{ app { id } }` asks for its project's ID, alongside `{ app { features { isReactNativeApp } } }`. init writes the ID as `projectId`; doctor compares it with the config's, or offers `projectId.add` to write it. When the index refuses that query or can't be reached, init writes no ID and doctor says it couldn't look it up. `init` writes `chromatic.config.json` and the token to a gitignored `.env`, edits `package.json` and `.gitignore`, and installs packages. `doctor` checks a project's setup without a Chromatic build, building only Storybook's stats into a temporary folder when it offers to, and `doctor --fix` edits config, `package.json`, `.env` and `.gitignore`. Neither reads or writes CI files. Verification recipes: [`trace`](.agents/skills/verify-chromatic-cli/features/trace.md), [`turbosnap-manifest`](.agents/skills/verify-chromatic-cli/features/turbosnap-manifest.md), [`trim-stats-file`](.agents/skills/verify-chromatic-cli/features/trim-stats-file.md), [`doctor`](.agents/skills/verify-chromatic-cli/features/doctor.md), [`init`](.agents/skills/verify-chromatic-cli/features/init.md). [`react-native`](.agents/skills/verify-chromatic-cli/features/react-native.md) drives `generate-manifest` and `react-native-build` against stand-ins for Expo, Gradle and `@storybook/react-native`; a real native build needs a React Native or Expo project and its toolchain. | Printed output or written files. | `bin-src/`, reusing `node-src/lib/*` |
| Error reporting | The main publish command or the GitHub Action | `bin-src/main.ts` and `action-src/main.ts` import `node-src/errorMonitoring.ts` first, which starts Sentry and redacts tokens. Every report goes through `reportToSentry` in `node-src/failure`, and build-pipeline failures are flushed before exit. `shouldReport` (`node-src/failure/decide.ts`), the `beforeSend` test, drops a failure by who caused it: a `user` failure, and an `environment` one also when it is only a `cause`. It also drops a failure whose first command in the `cause` chain was stopped from outside the CLI (SIGTERM, SIGINT, or exit 143 or 130). Option/configuration validation failures handled by `runAll` and utility-subcommand errors caught by `bin-src/register.js` are not reported. Errors thrown before that validation are reported by the main command, except a `package.json` that isn't valid JSON, which `run()` turns into a user error. On by default only in a release build (`SENTRY_RELEASE` set at build time) whose `CHROMATIC_INDEX_URL` is unset or a `chromatic.com` host. `DISABLE_ERROR_MONITORING=false` turns it on for any other run, tagged `development`; `true` turns it off. | Events in Chromatic's Sentry project. | `node-src/failure/` (what is reported), `node-src/errorMonitoring.ts` (Sentry's setup, redaction and grouping), `bin-src/main.ts`, `action-src/main.ts`. Recipe: [`sentry`](.agents/skills/verify-chromatic-cli/features/sentry.md) |

## Cross-repo contracts

- Users pin CLI versions in their projects and upgrade on their own schedule, so the index keeps serving old CLIs long after a release. A CLI change that needs a new GraphQL field or argument only works once the index has shipped it, so check chromaui/chromatic before relying on it.
- Build fields the CLI queries with an app token must be allowed by the index's `authorizedBuildFieldsViaAppCode`. A new field in a CLI build query fails authorization until it is added there.
- The exit codes in `node-src/failure/exitCodes.ts` are documented in chromaui/chromatic-docs, which copies `docs/exit-codes.md`. Keep the two in sync.
