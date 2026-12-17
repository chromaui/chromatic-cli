# Primitives

The building blocks of the Chromatic CLI: the pieces you compose to build a feature or change one. Running a process, calling the network, reading git or the environment, resolving an option, printing, and setting an exit code each already have a primitive. In this repo, bugs come most often from a second copy of one of them.

## Using this file

- Before writing code, name the primitives the change touches and classify the change to each one, and state those classifications in your plan:
  - **compose**: wires existing primitives together without changing them. A new instance of an existing primitive is a compose, such as a new doctor `Check`, a new message, or a new step built on `runTask`.
  - **extend**: changes a primitive's behavior, contract or shape.
  - **add**: introduces something no entry here describes, such as a new way to run a process or a new kind of state on `Context`.
- Look for a compose first, then an extend. A PR that adds a primitive, or a second way to do what one below does, says so in its description, names the compose and extend options it rejected and why, and adds the primitive to this file.
- Where an entry says code does the same job in a second place, a change to that job has to be made in both. Don't add a third copy, and don't copy from the second.
- This file describes the code as it is. Update it in the same PR when you add, remove, merge or move a primitive, and leave it alone for ordinary feature work. The `maintain-verification-skill` pass checks it against source and fixes drift.

Primitives are grouped by the job they do in a run: surfaces take a command in, input resolves options, the pipeline runs steps, project facts describe the user's checkout, I/O talks to other systems, and output reports the result. Each one names the technology it wraps, if any. The verify skill's [feature index](.agents/skills/verify-chromatic-cli/features/README.md) lists the user flows and how to prove each one, and the Feature map in [AGENTS.md](AGENTS.md) says where each flow lives. This file lists what those flows are built from, and names the recipe that exercises a primitive where one exists.

## Invariants

- **One wrapper per technology.** Git goes through the repository runner, subprocesses through `runCommand`, HTTP through `HTTPClient`, the index through `GraphQLClient`, Sentry through `errorMonitoring.ts`, and `CHROMATIC_*` variables through `getEnvironment`. The copies the entries below name are the only exceptions.
- **One writer per fact.** A pipeline step works a fact out once and writes it to `ctx` (`ctx.git`, `ctx.storybook`, `ctx.turboSnap`). Later code reads it there instead of working it out again.
- **Exported shapes change by addition.** `Context`, `Options`, `Configuration`, `GitInfo` and the run output are part of `chromatic/node`. Adding an optional field is fine; removing or retyping one waits for a major release.

## Surfaces

- **`chromatic` command.** `bin-src/register.js` routes `argv[2]` to a module it loads on demand, and `bin-src/commands.ts` builds every Commander command (`createProgram`, `SUBCOMMANDS`). A new subcommand goes in both. A subcommand fails with an exit code other than 1 by throwing `SubcommandFailure` (`bin-src/subcommandFailure.ts`).
- **Utility subcommands.** `bin-src/trace.ts`, `bin-src/turbosnapManifest.ts`, `bin-src/trimStatsFile.ts`, `bin-src/generateManifest.ts`, `bin-src/reactNativeBuild.ts`. Each composes `node-src` primitives and prints a result without running the pipeline.
- **Doctor and init.** `bin-src/doctor.ts`, `bin-src/setup/`. A doctor check is a `Check` with an optional `Fix` (`bin-src/setup/checks.ts`), and a fix is a list of file edits with an ID that `--apply` takes. Add a check by composing those two. Both commands read options through `getPartialOptions`, without the checks for a buildable project that `getOptions` adds. They run git, detect the package manager, call HTTP and start processes their own way; the Repository, Package manager, HTTP and Process entries say where.
- **GitHub Action.** `action-src/main.ts`, `action.yml`. Maps inputs to `Options`, sets `CHROMATIC_SHA`, `CHROMATIC_BRANCH`, `CHROMATIC_SLUG` and `CHROMATIC_PULL_REQUEST_SHA` for CI detection, calls `run()`, and writes every field of the run output as a step output.
- **Node API.** `chromatic/node`, built from `node-src/index.ts` (`run`, `getGitInfo`, `getConfiguration`, `createLogger`) and `node-src/share.ts` (`share`). The Visual Tests addon depends on its exports and types; AGENTS.md lists them.
- **`isChromatic()`.** The root `isChromatic.*` files.

## Input

- **Command line.** `addMainOptions` in `node-src/lib/parseArguments.ts` declares the main command's flags, and `node-src/lib/parseCommand.ts` parses argv with them into `Flags`.
- **Config file.** `getConfiguration` (`node-src/lib/getConfiguration.ts`) reads `chromatic.config.json` as JSONC and validates it with a zod schema into `Configuration`.
- **Environment.** `getEnvironment` (`node-src/lib/getEnvironment.ts`) reads every `CHROMATIC_*` variable with its default into `ctx.env`. `node-src/errorMonitoring.ts`, `node-src/git/getCommitAndBranch.ts`, `bin-src/setup/projectId.ts` and `bin-src/setup/buildCommandChecks.ts` read `process.env` directly instead.
- **Options.** `node-src/lib/getOptions.ts`. `getPartialOptions` merges flags, the config file, the environment and the Node API's `options`, and `getOptions` checks combinations and fills defaults into `ctx.options`. One option is declared in 7 to 9 places; `add-option` in `scripts/fanout.json` lists them.
- **Project token.** `node-src/lib/projectToken.ts`, which init and doctor also use to load the token from a project's `.env`.

## Pipeline

- **Context.** `Context` in `node-src/types.ts`, one per run. `setupContext` (`node-src/context.ts`) creates `ctx.http`, `ctx.client` and `ctx.configuration`, and `runAll` (`node-src/index.ts`) sets `ctx.options`. Nothing sets `runtimeErrors`, `runtimeWarnings`, `turboSnapAvailability` or `storybook.addons`, and nothing reads `sentinelUrls` back from `ctx`.
- **Task.** `runTask` and `TaskConfig` in `node-src/renderer/engine/index.ts`. A task is `extractInput(ctx)`, then `run(deps, input)`, then `applyOutput(ctx, output)`. `run` sees only `Deps` (`buildDeps` in `node-src/lib/tasks.ts`: logger, clients, env, options, and `report` for progress) and returns a `TaskResult`: `continue`; `partial`, which stops the pipeline after a step that succeeded; `skip`, which stops the pipeline; or `skip-self`, which skips only this step. It fails with a specific exit code by throwing `TaskFailure`.
- **Steps.** `node-src/tasks/`: `prepareWorkspace`, `auth`, `gitInfo`, `storybookInfo`, `initialize`, `build`, `prepare`, `upload`, `verify`, `snapshot`, `report` and `restoreWorkspace`. A step's logic is in `node-src/tasks/<step>`, its frames in `node-src/ui/tasks/<step>.ts`, and a `render<Step>` in `node-src/renderer/<step>.ts` hands both to `runTask`. `runBuild` in `node-src/index.ts` calls them in order; `share()` in `node-src/share.ts` runs `build`, `prepare` and `uploadShare` in its own order. `build` covers Storybook, E2E archives (`node-src/lib/e2e.ts`) and React Native (`node-src/lib/react-native/`).
- **Listr.** `report` and `uploadShare` run under Listr through `createTask` (`node-src/lib/tasks.ts`), with `node-src/lib/loggingRenderer.ts` and `node-src/lib/nonTTYRenderer.ts`. Every other step runs on `runTask`; write new steps for `runTask`.

## Project facts

- **Repository.** `node-src/git/`; wraps git. `execGit.ts` is the runner, on `runCommand`, with `LANG=C`, the git timeout and error translation. `getCommitAndBranch.ts` combines git with CI variables from `env-ci`. `getParentCommits.ts`, `getBaselineBuilds.ts`, `findAncestorBuildWithCommit.ts` and `getChangedFilesWithReplacement.ts` combine git with the index to find baselines. Recipe: the CI checkouts from `$S fixture --ci`. `bin-src/setup/shared.ts` (`git`, `forEachGitRecord`) runs git for doctor and init without the runner's timeout or `LANG=C`, and `action-src/main.ts` runs one git command itself.
- **Storybook project.** `getStorybookInfo` (`node-src/lib/getStorybookInfo.ts`) with `node-src/lib/getStorybookMetadata.ts` (version, builder, `findConfigDirectory`), `node-src/lib/getPrebuiltStorybookMetadata.ts`, `node-src/lib/getStorybookProjectRoot.ts` and `node-src/lib/installedPackages/` (installed versions, Yarn PnP included). The `storybookInfo` step writes the result to `ctx.storybook`; read it there. TurboSnap 2.0, doctor, init, the subcommands and `uploadMetadataFiles` work out the config dir, version or base dir themselves.
- **Package manager.** `node-src/lib/getPackageManager.ts` detects npm, pnpm, Yarn or Bun with `@antfu/ni` and builds its commands; `node-src/lib/installDependencies.ts` installs. Doctor and init detect it again with their own lockfile list in `bin-src/setup/install.ts` and their own command table in `bin-src/setup/detect.ts`, which have no Bun entry, so a Bun project reads as npm there. `checkForUpdates` reads the registry URL through `node-src/lib/spawn.ts` and `yarn-or-npm` instead of `runCommand`.
- **Stats file.** `readStatsFile` (`node-src/tasks/readStatsFile.ts`) reads the builder's `preview-stats.json`, and `trimStatsFile` (`bin-src/trimStatsFile.ts`) trims it. TurboSnap, `trace`, `turbosnap-manifest` and doctor read it. `node-src/lib/uploadMetadataFiles.ts` imports `trimStatsFile` from `bin-src`, the only `node-src` import of `bin-src`.
- **TurboSnap.** `node-src/lib/turbosnap/`. `resolveOnlyChanged` (`onlyChanged.ts`) decides whether it is on, and `traceChangedFiles` (`index.ts`), called by the `prepare` step, runs both engines and keeps their state on `ctx.turboSnap`. Each engine normalizes stats paths its own way (`statsPaths.ts`, `v2/paths.ts`, `node-src/lib/posix.ts`). Recipe: `features/turbosnap-only-changed.md`.
  - **TurboSnap 1.0.** `node-src/lib/turbosnap/v1/`. Traces changed git files through the stats file to the story files they affect, which upload sends as `onlyStoryFiles`, and bails to a full build with a reason when it can't.
  - **TurboSnap 2.0.** `node-src/lib/turbosnap/v2/`. Hashes the files behind the Storybook into roll-ups the index compares. `ProjectFiles` (`v2/projectFiles.ts`) is its seam over git and the disk, with a fake in `v2/projectFiles.fake.ts`. Read `v2/README.md` before changing anything here; a change can move hashes.

## I/O

- **HTTP.** `HTTPClient` (`node-src/io/httpClient.ts`) on `ctx.http`; wraps `node-fetch`. It goes through `HTTPS_PROXY` or `HTTP_PROXY` unless `NO_PROXY` matches (`getProxyAgent.ts`), falls back to its own DNS resolver (`getDNSResolveAgent.ts`), retries, and throws `HTTPClientError`. Outside a pipeline, construct one as `bin-src/setup/cliVersion.ts` does. Recipe: `features/proxy.md`. `bin-src/setup/projectId.ts` and `bin-src/setup/install.ts` call Node's global `fetch` instead, which ignores `HTTPS_PROXY`.
- **Index client.** `GraphQLClient` (`node-src/io/graphqlClient.ts`) on `ctx.client`; wraps GraphQL over `HTTPClient`. `runQuery<T>(query, variables)` posts to `${CHROMATIC_INDEX_URL}/graphql` and retries. Operations are inline strings next to their callers, and `T` is written by hand and not checked. `bin-src/setup/projectId.ts` declares its own copy of `CreateAppTokenMutation` from `node-src/tasks/auth.ts`.
- **Storage upload.** `uploadFiles` (`node-src/lib/uploadFiles.ts`) and `uploadZip` (`node-src/lib/uploadZip.ts`) post to the presigned S3 targets the index returns, and `waitForSentinel` (`node-src/lib/waitForSentinel.ts`) polls until a zip is unpacked. `uploadBuild` and `uploadMetadata` (`node-src/lib/upload.ts`) compose them with their mutations, and `node-src/lib/share/` does the same for shares.
- **Build progress.** `waitForBuildToComplete` (`node-src/lib/waitForBuildToComplete.ts`) follows the build over the notify service's WebSocket and polls the index when the socket fails.
- **Process.** `runCommand` (`node-src/lib/shell/shell.ts`); wraps `execa`. Runs one subprocess and kills it with its children on timeout or abort (`treeKill.ts`). It has no default timeout: pass `timeout`, and `cancelSignal` to cancel. Git, the Storybook build, package-manager queries and installs use it. `bin-src/setup/init.ts`, `bin-src/setup/install.ts`, `node-src/lib/react-native/build.ts` and `node-src/lib/react-native/expoConfig.ts` call `execa` directly.
- **Telemetry.** `node-src/lib/analytics/` on `ctx.analytics`: sanitized events sent through the index.
- **Update check.** `checkForUpdates` (`node-src/lib/checkForUpdates.ts`) runs beside the build. Doctor's version check is `bin-src/setup/cliVersion.ts`.

## Output and outcome

- **Logger.** `createLogger` (`node-src/lib/log.ts`) on `ctx.log`. It has levels, `file()` for lines only the log file gets, `queue()` and `flush()` to hold lines while a frame draws, and `setSecrets`, which redacts tokens from the log file and from Sentry events but not from the terminal. Write output through it and keep secrets out of what it prints; `bin-src` uses `console` only before a logger exists.
- **Messages.** `node-src/ui/messages/{errors,info,warnings}/`: one function per message that returns the text, each with a story. Text the pipeline prints goes here, not inline in task code.
- **Task frames.** `node-src/ui/tasks/<step>.ts` defines a step's states, such as `initial`, `authenticating` and `authenticated`, as functions of `ctx` that return `{ title, output }`; `.frames.ts` and `.stories.ts` show them in Storybook. `getRenderer` (`node-src/renderer/engine/getRenderer.ts`) picks how they are drawn: the Clack task log, spinner or progress bar (`node-src/renderer/engine/clack/`) in a terminal, and the log renderer otherwise. Colors come from `CLI_COLORS` (`node-src/renderer/engine/clack/colors.ts`); doctor and init use their own `color` in `bin-src/setup/shared.ts`, which repeats five of its roles.
- **Exit code.** `exitCodes` and `setExitCode` (`node-src/lib/setExitCode.ts`), kept in sync with the public docs. In a task, throw `TaskFailure` with `exitCode` and `userError`; `runBuild` maps HTTP, GraphQL and other errors that reach it. `markNotOurBug` keeps an error out of Sentry.
- **Error monitoring.** `node-src/errorMonitoring.ts`; wraps Sentry. `bin-src/main.ts` and `action-src/main.ts` import it first. Recipe: `features/sentry.md`. 11 other files call Sentry directly.
- **Run output.** `getRunOutput` (`node-src/lib/getRunOutput.ts`) builds the `code`, URLs and counts that `run()` resolves with, and the Action writes each field as a step output. A new result field added here reaches both.
- **Diagnostics and metadata.** `writeChromaticDiagnostics` (`node-src/lib/writeChromaticDiagnostics.ts`) writes a redacted `chromatic-diagnostics.json`. `uploadMetadataFiles` (`node-src/lib/uploadMetadataFiles.ts`) uploads it after the build with the log, the Storybook main and preview files, and the trimmed stats file.
