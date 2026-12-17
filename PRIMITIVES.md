# Primitives

The building blocks of the Chromatic CLI: the pieces you compose to build a feature or change one. Running a process, calling the network, reading git or the environment, resolving an option, printing, and setting an exit code each already have a primitive. In this repo, bugs come most often from a second copy of one of them.

## Using this file

- Before writing code, name the primitives the change touches and classify the change to each one, and state those classifications in your plan:
  - **compose**: wires existing primitives together without changing them. A new instance of an existing primitive is a compose, such as a new doctor `Check`, a new message, or a new step built on `runTask`.
  - **extend**: changes a primitive's behavior, contract or shape.
  - **add**: introduces something no entry here describes, such as a new way to run a process or a new kind of state on `Context`.
- Look for a compose first, then an extend. Most changes touch one primitive: of the 241 PRs that changed shipped code from June to December 2026, 129 touched no more than one outside a surface. A PR that adds a primitive, or a second way to do what one below does, says so in its description, names the compose and extend options it rejected and why, and adds the primitive to this file.
- A **Target** line points to a design ticket. Build on today's code; don't start the target shape inside a feature PR.
- A **Gap** line names a known copy that bypasses the primitive. Don't add another, and don't copy from one.
- Update this file in the same PR when you add, remove, merge or move a primitive. Leave it alone for ordinary feature work. The `maintain-verification-skill` pass checks it against source and fixes drift.

## How it is organized

Primitives are grouped by the job they do in a run: surfaces take a command in, input resolves options, the pipeline runs steps, project facts describe the user's checkout, I/O talks to other systems, and output reports the result. Each one names the technology it wraps, if any. We picked this grouping by sorting those 241 PRs both ways: by job, every one of the 755 shipped files has one home, and by technology (git, GraphQL, S3, processes, the filesystem, the terminal), the wrapped files appear in only 52% of PRs, even counting every `node-src/git/`, `ui/` and `renderer/` file as a wrapper. The technology level still matters for one rule, the first invariant below.

The verify skill's [feature index](.agents/skills/verify-chromatic-cli/features/README.md) lists the user flows and how to prove each one, and the Feature map in [AGENTS.md](AGENTS.md) says where each flow lives. This file lists what those flows are built from, and names the recipe that exercises a primitive where one exists.

## Invariants

- **One wrapper per technology.** Git goes through the repository runner, subprocesses through `runCommand`, HTTP through `HTTPClient`, the index through `GraphQLClient`, Sentry through `errorMonitoring.ts`, and `CHROMATIC_*` variables through `getEnvironment`. The Gap lines below are the only exceptions.
- **One writer per fact.** A pipeline step works a fact out once and writes it to `ctx` (`ctx.git`, `ctx.storybook`, `ctx.turboSnap`). Later code reads it there instead of working it out again.
- **Exported shapes change by addition.** `Context`, `Options`, `Configuration`, `GitInfo` and the run output are part of `chromatic/node`. Adding an optional field is fine; removing or retyping one waits for a major release.

## Surfaces

- **`chromatic` command.** `bin-src/register.js` routes `argv[2]` to a module it loads on demand, and `bin-src/commands.ts` builds every Commander command (`createProgram`, `SUBCOMMANDS`). A new subcommand goes in both. A subcommand fails with an exit code other than 1 by throwing `SubcommandFailure` (`bin-src/subcommandFailure.ts`).
- **Utility subcommands.** `bin-src/trace.ts`, `bin-src/turbosnapManifest.ts`, `bin-src/trimStatsFile.ts`, `bin-src/generateManifest.ts`, `bin-src/reactNativeBuild.ts`. Each composes `node-src` primitives and prints a result without running the pipeline.
- **Doctor and init.** `bin-src/doctor.ts`, `bin-src/setup/`. A doctor check is a `Check` with an optional `Fix` (`bin-src/setup/checks.ts`), and a fix is a list of file edits with an ID that `--apply` takes. Add a check by composing those two. Both commands read options through `getPartialOptions`, without the checks for a buildable project that `getOptions` adds. **Gap:** they run git, the package manager, HTTP and processes their own way; see Combine and Expand.
- **GitHub Action.** `action-src/main.ts`, `action.yml`. Maps inputs to `Options`, sets `CHROMATIC_SHA`, `CHROMATIC_BRANCH`, `CHROMATIC_SLUG` and `CHROMATIC_PULL_REQUEST_SHA` for CI detection, calls `run()`, and writes every field of the run output as a step output.
- **Node API.** `chromatic/node`, built from `node-src/index.ts` (`run`, `getGitInfo`, `getConfiguration`, `createLogger`) and `node-src/share.ts` (`share`). The Visual Tests addon depends on its exports and types; AGENTS.md lists them.
- **`isChromatic()`.** The root `isChromatic.*` files.

## Input

- **Command line.** `addMainOptions` in `node-src/lib/parseArguments.ts` declares the main command's flags, and `node-src/lib/parseCommand.ts` parses argv with them into `Flags`.
- **Config file.** `getConfiguration` (`node-src/lib/getConfiguration.ts`) reads `chromatic.config.json` as JSONC and validates it with a zod schema into `Configuration`.
- **Environment.** `getEnvironment` (`node-src/lib/getEnvironment.ts`) reads every `CHROMATIC_*` variable with its default into `ctx.env`. **Gap:** `node-src/errorMonitoring.ts`, `node-src/git/getCommitAndBranch.ts`, `bin-src/setup/projectId.ts` and `bin-src/setup/buildCommandChecks.ts` read `process.env` directly.
- **Options.** `node-src/lib/getOptions.ts`. `getPartialOptions` merges flags, the config file, the environment and the Node API's `options`, and `getOptions` checks combinations and fills defaults into `ctx.options`. One option is declared in 7 to 9 places; `add-option` in `scripts/fanout.json` lists them. **Target:** one option registry (CAP-6156).
- **Project token.** `node-src/lib/projectToken.ts`, which init and doctor also use to load the token from a project's `.env`.

## Pipeline

- **Context.** `Context` in `node-src/types.ts`, one per run. `setupContext` (`node-src/context.ts`) creates `ctx.http`, `ctx.client` and `ctx.configuration`, and `runAll` (`node-src/index.ts`) sets `ctx.options`.
- **Task.** `runTask` and `TaskConfig` in `node-src/renderer/engine/index.ts`. A task is `extractInput(ctx)`, then `run(deps, input)`, then `applyOutput(ctx, output)`. `run` sees only `Deps` (`buildDeps` in `node-src/lib/tasks.ts`: logger, clients, env, options, and `report` for progress) and returns a `TaskResult`: `continue`; `partial`, which stops the pipeline after a step that succeeded; `skip`, which stops the pipeline; or `skip-self`, which skips only this step. It fails with a specific exit code by throwing `TaskFailure`.
- **Steps.** `node-src/tasks/`: `prepareWorkspace`, `auth`, `gitInfo`, `storybookInfo`, `initialize`, `build`, `prepare`, `upload`, `verify`, `snapshot`, `report` and `restoreWorkspace`. A step's logic is in `node-src/tasks/<step>`, its frames in `node-src/ui/tasks/<step>.ts`, and a `render<Step>` in `node-src/renderer/<step>.ts` hands both to `runTask`. `runBuild` in `node-src/index.ts` calls them in order; `share()` runs `build`, `prepare` and `uploadShare`. `build` covers Storybook, E2E archives (`node-src/lib/e2e.ts`) and React Native (`node-src/lib/react-native/`).
- **Listr, legacy.** `report` and `uploadShare` still run under Listr through `createTask` (`node-src/lib/tasks.ts`). Write new steps for `runTask`; see Delete.

## Project facts

- **Repository.** `node-src/git/`; wraps git. `execGit.ts` is the runner, on `runCommand`, with `LANG=C`, the git timeout and error translation. `getCommitAndBranch.ts` combines git with CI variables from `env-ci`. `getParentCommits.ts`, `getBaselineBuilds.ts`, `findAncestorBuildWithCommit.ts` and `getChangedFilesWithReplacement.ts` combine git with the index to find baselines. Recipe: the CI checkouts from `$S fixture --ci`. **Gap:** `bin-src/setup/shared.ts` (`git`, `forEachGitRecord`) and `action-src/main.ts` run git without the runner. **Target:** one `Repository` value on `ctx.repository`, with `describeCheckout()` and about 20 named functions, and the baseline code moved to `node-src/lib/baselines/` (CAP-6155; behavior pinned first in CAP-6212).
- **Storybook project.** `getStorybookInfo` (`node-src/lib/getStorybookInfo.ts`) with `node-src/lib/getStorybookMetadata.ts` (version, builder, `findConfigDirectory`), `node-src/lib/getPrebuiltStorybookMetadata.ts`, `node-src/lib/getStorybookProjectRoot.ts` and `node-src/lib/installedPackages/` (installed versions, Yarn PnP included). The `storybookInfo` step writes the result to `ctx.storybook`; read it there. **Gap:** TurboSnap 2.0, doctor, init, the subcommands and `uploadMetadataFiles` work out the config dir, version or base dir themselves. **Target:** one Storybook project module (CAP-6158).
- **Package manager.** `node-src/lib/getPackageManager.ts` detects npm, pnpm, Yarn or Bun with `@antfu/ni` and builds its commands; `node-src/lib/installDependencies.ts` installs. **Gap:** doctor and init detect it again in `bin-src/setup/install.ts` and `bin-src/setup/detect.ts`, and `node-src/lib/spawn.ts` runs it through `yarn-or-npm`; see Combine and Delete.
- **Stats file.** `readStatsFile` (`node-src/tasks/readStatsFile.ts`) reads the builder's `preview-stats.json`, and `trimStatsFile` (`bin-src/trimStatsFile.ts`) trims it. TurboSnap, `trace`, `turbosnap-manifest` and doctor read it. **Gap:** `node-src/lib/uploadMetadataFiles.ts` imports `trimStatsFile` from `bin-src`, the only `node-src` import of `bin-src`.
- **TurboSnap.** `node-src/lib/turbosnap/`. `resolveOnlyChanged` (`onlyChanged.ts`) decides whether it is on, and `traceChangedFiles` (`index.ts`), called by the `prepare` step, runs both engines and keeps their state on `ctx.turboSnap`. 99 of the 241 PRs touched TurboSnap, and 45 of those changed nothing in it outside `v2/`, so the engines are listed apart. Recipe: `features/turbosnap-only-changed.md`.
  - **TurboSnap 1.0.** `node-src/lib/turbosnap/v1/`. Traces changed git files through the stats file to the story files they affect, which upload sends as `onlyStoryFiles`, and bails to a full build with a reason when it can't.
  - **TurboSnap 2.0.** `node-src/lib/turbosnap/v2/`. Hashes the files behind the Storybook into roll-ups the index compares. `ProjectFiles` (`v2/projectFiles.ts`) is its seam over git and the disk, with a fake in `v2/projectFiles.fake.ts`. Read `v2/README.md` before changing anything here; a change can move hashes.
  - **Gap:** each engine normalizes stats paths its own way (`statsPaths.ts`, `v2/paths.ts`, `node-src/lib/posix.ts`).

## I/O

- **HTTP.** `HTTPClient` (`node-src/io/httpClient.ts`) on `ctx.http`; wraps `node-fetch`. It goes through `HTTPS_PROXY` or `HTTP_PROXY` unless `NO_PROXY` matches (`getProxyAgent.ts`), falls back to its own DNS resolver (`getDNSResolveAgent.ts`), retries, and throws `HTTPClientError`. Outside a pipeline, construct one as `bin-src/setup/cliVersion.ts` does. Recipe: `features/proxy.md`. **Gap:** `bin-src/setup/projectId.ts` and `bin-src/setup/install.ts` call the global `fetch`, which skips the proxy; see Combine.
- **Index client.** `GraphQLClient` (`node-src/io/graphqlClient.ts`) on `ctx.client`; wraps GraphQL over `HTTPClient`. `runQuery<T>(query, variables)` posts to `${CHROMATIC_INDEX_URL}/graphql` and retries. Operations are inline strings next to their callers, and `T` is written by hand and not checked.
- **Storage upload.** `uploadFiles` (`node-src/lib/uploadFiles.ts`) and `uploadZip` (`node-src/lib/uploadZip.ts`) post to the presigned S3 targets the index returns, and `waitForSentinel` (`node-src/lib/waitForSentinel.ts`) polls until a zip is unpacked. `uploadBuild` and `uploadMetadata` (`node-src/lib/upload.ts`) compose them with their mutations, and `node-src/lib/share/` does the same for shares.
- **Build progress.** `waitForBuildToComplete` (`node-src/lib/waitForBuildToComplete.ts`) follows the build over the notify service's WebSocket and polls the index when the socket fails.
- **Process.** `runCommand` (`node-src/lib/shell/shell.ts`); wraps `execa`. Runs one subprocess and kills it with its children on timeout or abort (`treeKill.ts`). It has no default timeout: pass `timeout`, and `cancelSignal` to cancel. Git, the Storybook build, package-manager queries and installs use it. **Gap:** `bin-src/setup/init.ts`, `bin-src/setup/install.ts`, `node-src/lib/react-native/build.ts` and `node-src/lib/react-native/expoConfig.ts` call `execa` directly; see Expand.
- **Telemetry.** `node-src/lib/analytics/` on `ctx.analytics`: sanitized events sent through the index.
- **Update check.** `checkForUpdates` (`node-src/lib/checkForUpdates.ts`) runs beside the build. Doctor's version check is `bin-src/setup/cliVersion.ts`.

## Output and outcome

- **Logger.** `createLogger` (`node-src/lib/log.ts`) on `ctx.log`. It has levels, `file()` for lines only the log file gets, `queue()` and `flush()` to hold lines while a frame draws, and `setSecrets`, which redacts tokens from the log file and from Sentry events but not from the terminal. Write output through it and keep secrets out of what it prints; `bin-src` uses `console` only before a logger exists.
- **Messages.** `node-src/ui/messages/{errors,info,warnings}/`: one function per message that returns the text, each with a story. Text the pipeline prints goes here, not inline in task code.
- **Task frames.** `node-src/ui/tasks/<step>.ts` defines a step's states, such as `initial`, `authenticating` and `authenticated`, as functions of `ctx` that return `{ title, output }`; `.frames.ts` and `.stories.ts` show them in Storybook. `getRenderer` (`node-src/renderer/engine/getRenderer.ts`) picks how they are drawn: the Clack task log, spinner or progress bar (`node-src/renderer/engine/clack/`) in a terminal, and the log renderer otherwise. Colors come from `CLI_COLORS` (`node-src/renderer/engine/clack/colors.ts`).
- **Exit code.** `exitCodes` and `setExitCode` (`node-src/lib/setExitCode.ts`), kept in sync with the public docs. In a task, throw `TaskFailure` with `exitCode` and `userError`; `runBuild` maps HTTP, GraphQL and other errors that reach it. `markNotOurBug` keeps an error out of Sentry. **Target:** one failure policy (CAP-6157).
- **Error monitoring.** `node-src/errorMonitoring.ts`; wraps Sentry. `bin-src/main.ts` and `action-src/main.ts` import it first. Recipe: `features/sentry.md`. **Gap:** 11 other files call Sentry directly; CAP-6157 decides where those calls go.
- **Run output.** `getRunOutput` (`node-src/lib/getRunOutput.ts`) builds the `code`, URLs and counts that `run()` resolves with, and the Action writes each field as a step output. A new result field added here reaches both.
- **Diagnostics and metadata.** `writeChromaticDiagnostics` (`node-src/lib/writeChromaticDiagnostics.ts`) writes a redacted `chromatic-diagnostics.json`. `uploadMetadataFiles` (`node-src/lib/uploadMetadataFiles.ts`) uploads it after the build with the log, the Storybook main and preview files, and the trimmed stats file.

## Planned moves

Each move below rests on evidence in the code. The four deep modules (CAP-6155, CAP-6156, CAP-6157, CAP-6158) are the planned creates, and their tickets hold the designs; this list adds the moves those tickets don't cover.

### Combine

- **Package manager detection.** Doctor and init detect it in `bin-src/setup/install.ts` with a lockfile list that has no Bun entry, while the build uses `node-src/lib/getPackageManager.ts`. In a git repository with only `package.json` and `bun.lock`, `detectPackageManager` returns `npm` and `getPackageManagerName` returns `bun`; with `pnpm-lock.yaml`, both return `pnpm`. That split is why `doctor --apply chromatic.update` installs with npm in a Bun project (CAP-5972). Doctor and init should read the package manager, its commands and its registry URL from `node-src/lib/getPackageManager.ts`. The only proven difference is Bun, so this waits for CAP-5972.
- **Doctor and init's HTTP calls.** `bin-src/setup/projectId.ts` and `bin-src/setup/install.ts` call the global `fetch`, and Node 22's `fetch` ignores `HTTPS_PROXY`: with the variable pointing at a closed port, a global `fetch` to the npm registry still returned 200. `HTTPClient` sends the same request through the proxy. So behind a proxy that is required, doctor's project lookup and the registry lookups go direct where a build would not. Moving both onto `HTTPClient`, as `bin-src/setup/cliVersion.ts` already is, fixes that. `projectId.ts` should also reuse the token mutation from `node-src/tasks/auth.ts` instead of declaring its own.
- **Step list.** `runBuild` calls ten `render*` functions, and each file in `node-src/renderer/` repeats the same 25 to 45 lines of glue around `runTask`. One list of step configs, run in order by one loop, replaces those files and the second order in `node-src/share.ts`.
- **Color palettes.** `color` in `bin-src/setup/shared.ts` gives five of its six roles (`cta`, `muted`, `success`, `warning`, `error`) the same colors as `CLI_COLORS`. Doctor and init should import `CLI_COLORS`, which gains `bold`.

### Delete

- **Listr.** `getTasks` (`node-src/tasks/index.ts`) now holds only `report`, and `share()` runs only `uploadShare` under Listr. Moving those two onto `runTask` lets `createTask`, `node-src/lib/loggingRenderer.ts`, `node-src/lib/nonTTYRenderer.ts` and the `listr`, `listr-update-renderer` and `any-observable` dependencies go, leaving one task primitive. `node-src/renderer/engine/index.ts` already notes that `buildDeps` moves there when Listr goes.
- **`node-src/lib/spawn.ts` and `yarn-or-npm`.** `checkForUpdates` is its only caller, which uses it to read the registry URL. `getPackageManagerCommand` with `runCommand` does the same through the shared runner.
- **Runtime errors.** Nothing in the repo writes `ctx.runtimeErrors` or `ctx.runtimeWarnings`, so the check at the end of `runBuild` and `node-src/ui/messages/errors/runtimeError.ts` never run and can go now. The two fields, like `turboSnapAvailability` (never set on `ctx`), `sentinelUrls` (set, never read from `ctx`) and `Storybook.addons` (never set), leave `Context` in the next major.

### Expand

- **`runCommand` as the only process runner.** Move `bin-src/setup/init.ts`, `bin-src/setup/install.ts` and the React Native build and Expo config calls onto it, so they gain its child cleanup and a `timeout` each call passes; git moves with CAP-6155. A lint check that bans `execa` and `child_process` elsewhere can follow, as the Agent-friendly codebase plan (CAP-6147) proposes.
