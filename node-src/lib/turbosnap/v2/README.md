# How TurboSnap 2.0 manifest hashes decide recaptures

TurboSnap 2.0 is hash-based. The CLI does not decide which stories to capture. It hashes the files behind the Storybook, rolls those hashes up into a few comparable values, and sends them to the index. The index compares them against the ancestor builds' values and decides what to capture.

Read this before changing anything in this directory. Changes here can move hashes and cause recaptures for projects that upgrade, even without changes to their Storybook. See [Changes that reset hashes](#changes-that-reset-hashes).

## The two halves of the manifest

When stats are available and hash collection is enabled, the CLI attempts to build one manifest, even without `--only-changed`. It is used in two ways:

| Half | Fields | Where it goes | Drives recaptures? |
|---|---|---|---|
| Roll-ups | `storybookHash`, `storybookConfigHashes`, `storyFiles` (sent as `storyFileHashes`) | Sent to the index | Yes, these are the hash inputs the index compares; build eligibility and baselines also matter |
| Debug detail | `files`, `storybookConfigFiles`, `staticFiles`, `externals`, `attribution`, `skippedFiles`, and `typeStripping` when [type stripping](#type-stripping) is on | Always written to `<storybook-build>/.chromatic/turbosnap-manifest.json`. Uploaded to S3 only when the build's metadata is uploaded: by default whenever TurboSnap is on, by default or with `--only-changed`, and never with `--no-upload-metadata` | No, they exist to explain a decision after the fact |

The whole serialized manifest, including the roll-ups, is written to that file. `--no-only-changed`, `--only-changed=false`, `"onlyChanged": false` and `CHROMATIC_TURBOSNAP_DISABLE_HASHES=true` turn hash collection off, so no roll-ups reach the index. With TurboSnap off any other way, such as by default for Vitest or on a branch that `--no-only-changed <glob>` matches, the roll-ups still reach the index, but the manifest does not reach S3. The roll-ups use the per-file hashes recorded in the debug detail, along with path identities and the Storybook version. When a roll-up moves, compare those inputs across the two manifests. `chromatic turbosnap-manifest` prints the same serialized structure locally.

Adding or changing a debug-only field never changes what gets captured. Adding or changing anything that feeds a roll-up always might.

## The roll-up tree

```
storybookHash
├── storybookConfigHashes      one entry per Storybook-wide category
│   ├── preview                = <configDir>/preview.* found in the graph and their imports
│   ├── storybookGlobals       = global graph inputs, plus unreached graph files and their imports
│   ├── storybookConfigFiles   = <configDir>/main.*, preview.*, preview-head.html and preview-body.html, read off disk
│   ├── staticFiles            = configured static files and directory contents, read off disk
│   ├── externals              = every git-tracked file matching --externals, read off disk
│   └── storybookVersion       = the installed Storybook version string, not a hash
└── storyFiles                 one entry per story file identified by the builder's graph
    └── ./src/Button.stories.tsx   = that story file and everything it imports
```

The tree is subject to the [skip rules](#skipped-files). Global tracing stops at story files and leaves preview's subtree to `preview`; a dependency shared by a story and a global input can still affect every story.

`storybookHash` is a hash of every entry in the other two maps, keys included. It moves when any roll-up moves, and when a story file or category is added, removed, or renamed. It is computed from roll-ups, not directly from the debug detail.

A file can feed more than one entry. A file that both a story and preview import, for example, moves both, and the moved `preview` entry recaptures every story.

A few things the tree doesn't show:

- **Paths matter as well as bytes.** Renaming an input can change a roll-up without changing its contents. Graph roll-ups ignore pnpm store-directory renames when the graph contains only one copy of that package; multiple copies keep their distinct paths. Debug paths and story-file keys keep their actual locations. Graph-only module identities can also contribute to story and preview roll-ups even though they have no file contents and are omitted from the serialized `files` detail.
- **A file in the graph that no story or preview reaches is treated as global.** Builders sometimes leave out the edge from their composition root, so "unreached" usually means "reached by something the stats don't show". Treating it as global over-captures instead of missing a change. Files behind an `--untraced` wall are the exception; see [Skipped files](#skipped-files). Known gap: `@storybook/builder-vite` before 10.6.8 (and 11.0.0-alpha.0 to alpha.8) leaves every module ID starting with `\0` out of the stats, such as Vite virtual modules and Rollup's CommonJS proxies, so the files behind them land in `storybookGlobals` and a change to one bails with `NO_ANCESTOR_CONFIGURATION_MATCH`. After this bail the index captures every story instead of a selected set, though the CLI still traces with TurboSnap 1.0 and the index can bypass the build when 1.0 finds no affected stories. 1.0 can't trace through those modules either, so the CLI adds no other fallback; for a release before 10.6.8 it names the installed builder in the "TurboSnap 2.0 disabled" warning so the user upgrades Storybook (CAP-6116). Prereleases get no hint.
- **The off-disk entries exist because some inputs never appear in the module graph.** `main.ts` is Node-side config and static assets are referenced by URL, so no module hash can see them change. `preview.*` is covered twice on purpose: by its imports in `preview` and by its bytes in `storybookConfigFiles`.
- **The Storybook version is tracked as a string** because on some builders the preview runtime is served outside the module graph, so no file hash would see an upgrade. If no version can be resolved, building the manifest fails rather than silently under-capturing.
- **`package.json` and lockfiles have no special roll-up.** Dependency changes are normally detected through the installed files in the graph, avoiding recaptures on lockfile churn alone. A package manifest or lockfile is still hashed if it appears in the graph or an off-disk sweep, including `--externals`. Known gap: Vite's stats, which `--vitest` builds use too, list a package's CSS but not the assets it references with `url()`. An upgrade that changes only such an asset moves no hash, where TurboSnap 1.0 under pnpm recaptures through the changed package name. webpack and rsbuild list those assets. Tracked in CAP-5721.
- **A manifest needs at least one story file.** The index compares each story under its key in both builds, so a manifest with none would make every story look unchanged. Stats that resolve to no story files, usually because the project root is not where Storybook was built, fail the manifest and TurboSnap 1.0 decides the build.
- **Categories with no files are left out** of `storybookConfigHashes`. `storybookConfigFiles` and `storybookVersion` are always present, because the index requires them; with no config files, `storybookConfigFiles` is the roll-up of nothing, a constant. For E2E builds, see [E2E builds](#e2e-builds).

## E2E builds

A `--vitest` build uploads the Storybook that `@chromatic-com/vitest` ships, so the project needs no Storybook config or Storybook install of its own. The stats come from the package's Vitest reporter: each generated `.stories.json` imports its test file, which imports the components under test. Story files live in the gitignored `.vitest` directory, so their bytes are skipped as untracked, but their edges still roll the test file and components into the story hash.

The two config entries the index requires are filled without one:

| Entry | Storybook project | Vitest build |
|---|---|---|
| `storybookVersion` | The installed Storybook version | The package and its version, e.g. `@chromatic-com/vitest@1.0.2` |
| `storybookConfigFiles` | Roll-up of the config directory | Roll-up of no files, a constant. A package upgrade moves `storybookVersion` instead; see [E2E package upgrades](#e2e-package-upgrades) |

There is no config-directory sweep, so the manifest's `storybookConfigFiles` detail is empty. `preview` and `staticFiles` are usually omitted, but not always. A project that also has a Storybook, as with portable stories, can get both. A graph file under the config directory, such as `.storybook/preview.ts` imported by a Vitest setup file, counts as `preview`. A real build also hashes the static directories the project's `main.*` declares, while `chromatic turbosnap-manifest --vitest` only hashes the ones you pass with `--static-dir`. Both only add hashes, so they over-capture at worst.

`--playwright` and `--cypress` builds skip TurboSnap 2.0 entirely. They report no module graph, so their generated story files reach no tracked files and would hash the same on every build.

A Vitest build has the same problem when the tests ran without `chromaticPlugin({ turboSnap: true })`. With `@chromatic-com/vitest` 1.0.x, the stats still listed every story file, and the ones from projects without the option imported nothing. From 1.1.0, the reporter's stats leave those stories out, and with no project instrumented they are `{"modules":[]}`; only the build's `index.json` names them. `buildManifest` refuses any E2E build where even one story file reaches no tracked file, or where `index.json` lists a story file on disk that the stats lack, unless `--untraced` matches it, and names those stories. TurboSnap 1.0 then decides the build. When no project has the option and 1.0 traces the build, it fails the build with a message that asks for `turboSnap: true`, unless the package itself changed (see [E2E package upgrades](#e2e-package-upgrades)). When some projects have it, 1.0 traces the graph it has, so it can still miss changes to the other projects' tests. The refusal is a configuration error, so it is not reported to Sentry. When the build uses TurboSnap, the CLI warns instead, listing the stories and asking for `turboSnap: true` in their projects; nothing else about the build changes. The warning's title, "TurboSnap found Vitest stories without instrumentation", is fixed so logs can be searched for it. The CLI log uploads to S3 only with a published build, since `shouldUploadMetadata` in `node-src/index.ts` needs the build's `storybookUrl`. A build that bypasses every snapshot, such as one whose only change was to an uninstrumented project's test, or that fails before publishing never reaches S3, so S3 logs undercount this warning. CI logs and `--log-file` always have it.

`--untraced` cuts edges before this check, so it is not a plain reachability test on the uncut graph. A story passes when it reaches a file with a content hash or a file the user untraced, since that is where the user chose to stop tracing. A story file the user untraced is not checked at all, so its hash stays constant by the user's choice, even when its project lacks `turboSnap: true`.

Known gap, as of `@chromatic-com/vitest` 1.0.x: the package numbers its `.stories.json` files in the order tests finish, so the same test can get a different key on the next run. The index compares a story's hash under the same key in both builds, so a renamed key recaptures that story. That over-captures; it never skips a change.

Known gap, as of `@chromatic-com/vitest` 1.0.x: the package adds the Vitest config file to the stats, so a change to it moves every story hash. On Vitest 5, a Vitest bug ([vitest-dev/vitest#11951](https://github.com/vitest-dev/vitest/issues/11951)) drops it when Vitest finds the config on its own, so it is only there when the tests run with `--config`. Until the package ships a fallback, pass `--externals '**/vitest.config.ts'` so a change to it recaptures every story. `--externals` globs match paths from the repository root, so a bare `vitest.config.ts` only matches a config at the root. TurboSnap 1.0 has the same gap.

Known gap, as of `@chromatic-com/vitest` 1.0.x: files the Vitest config imports are never tracked, because the package adds the config without following its imports. A change there, such as to a shared Vite config, moves no hash. Add those files to `--externals` too.

### E2E package upgrades

The stats hold no file from the E2E package, so tracing would find no test an upgrade affects. TurboSnap 1.0 instead bails, recapturing every snapshot, when its dependency analysis reports the build's own package (`@chromatic-com/vitest`, `@chromatic-com/playwright` or `@chromatic-com/cypress`) as changed. That bail comes before tracing, so it also covers a Vitest build without `turboSnap: true`. For Vitest, the upgrade also moves `storybookVersion`, which matches no ancestor's configuration, so the index bails with `NO_ANCESTOR_CONFIGURATION_MATCH` and lets 1.0 decide the build. Playwright and Cypress builds skip 2.0, so 1.0 decides them anyway.

## What the index does with the roll-ups

This section describes another service, so it can drift from what is written here. Treat it as the model to design against, not a specification.

Each story is judged on its own, against the build its baseline came from. It is recaptured when any `storybookConfigHashes` entry or its own `storyFiles` hash differs from that build. Baselines can come from different builds, so two stories in the same build can be compared against different ancestors. A story whose hash matches the parent build can still recapture because its baseline came from an older one.

`storybookHash` is a shortcut, not a step in that decision: when it matches the ancestors, nothing hashed changed and the build may be bypassed, capturing nothing at all.

The index stores uploaded hashes for later builds, but only evaluates them when `--only-changed` is requested. It decides whether hash-based TurboSnap is applied and tells the CLI. The CLI still runs git-based tracing when eligible and sends that result too, so a failure to build, write, or upload the manifest never fails the build.

## Skipped files

Some on-disk files are deliberately not content-hashed. There are two reasons, recorded in the manifest's `skippedFiles`:

| Reason | What it means | Its own bytes | Its imports |
|---|---|---|---|
| `untracked` | Git reports it as untracked within the repository, ignored or not. Usually generated output, which can change on every build. | Feed no roll-up | Keep their edges, so a tracked file imported through a generated barrel still rolls up into the story |
| `untraced` | Matches an `--untraced` glob. The user asked that changes here not recapture stories. | Feed no roll-up | Edges are cut, and files reached only through it are excluded from graph roll-ups, including the globals fallback; off-disk sweeps still apply independently |

A skipped file contributes neither its own content hash nor its path to a subtree roll-up. Its path is excluded because generated files are often renamed on every build, so even their path would move the roll-up each time. The file stays in the graph so the edges through an untracked file still connect a story to the tracked files behind it. A skipped story file still has an entry in `storyFiles`, and adding, removing, or renaming that key still moves `storybookHash`. For an untracked story file, its tracked dependencies can move its hash. An untraced story file has its edges cut, so its hash never moves.

The allowlisted config files, `main.*` included, follow the same rules. A config file that is untraced or untracked drops out of `storybookConfigFiles`; with all of them skipped, as with `--untraced '.storybook/**'`, that entry is the roll-up of nothing, as for an E2E build. A config directory with no `main.*` on disk still fails the manifest.

The globs for `--untraced` and `--externals` are relative to the git root. Skip rules follow symlinks to the real file, so a linked workspace package's generated output is still untracked. An external glob on that untracked output does not help: use its tracked source to detect changes Storybook-wide. Files outside the repository are not classified as untracked by this repository's git listing.

Exceptions:

- Installed packages under `node_modules` are hashed even though they are gitignored, since a dependency upgrade is a real change. They can still be excluded with `--untraced`. Generated directories under `node_modules`, such as `.federation`, are not exempt from the untracked rule.
- Externals ignore the skip rule. A file that is both untraced and external still moves the `externals` entry.
- Uncommitted edits do not make a tracked file untracked; it is still hashed unless explicitly untraced.

### Why untracked files are skipped

Generated files are often left out of git, ignored or merely uncommitted, and they can change on every build: a build stamp, or a manifest a CI step writes before the Storybook build. Recapturing on those changes would be more "correct" but a much worse experience, so v2 matches TurboSnap 1.0, which takes its changed files from `git diff` and never sees an untracked file, ignored or not. A tracked file with uncommitted edits is still hashed, since 1.0 sees it through the working-tree diff. An untracked story file is still a story, but its own edits go unseen until it is tracked, as in 1.0.

Git's answer applies across the whole repository, as 1.0 sees it, so untracked files in any workspace package are skipped, not just the Storybook package's own. Git only scans the directories holding files the manifest reads, but every answer matches a scan of the whole repository. The accepted cost: a workspace package the graph reaches only through its gitignored `dist` (the bundler resolves the `node_modules` link to it, so its source never appears) is not hashed, as in 1.0. `--externals` cannot rescue that `dist`, because externals come from the git index, which never holds an untracked file, so a glob like `packages/icons/dist/**` matches nothing. That is the same reason 1.0's `git diff` never sees it. The workaround is an external glob on the package's tracked source: any change there recaptures Storybook-wide, which covers changes to its built `dist` too.

## Type stripping

Experimental and off by default. With `CHROMATIC_TURBOSNAP_STRIP_TYPES=true`, every `.ts`, `.tsx`, `.mts` and `.cts` file the manifest hashes, graph files and off-disk sweeps alike, is hashed after the project's own esbuild strips its types, comments and formatting. An edit to types or comments alone then moves no roll-up, while any change to the code that runs still does. Every other file is hashed as it is, and the per-file hashes in `files` are those of the stripped code. JSX is kept as written, so reformatting it still moves the hash.

The CLI ships no compiler. It loads esbuild from the project, or through the `storybook`, `@storybook/core` or `@storybook/core-common` package that depends on it, resolving from the config directory and then the project root (`typeStripper.ts`).

Stripping is skipped for the whole build, with a warning, wherever a type can reach the rendered output. The checks read every graph file before anything is hashed, so all of a build's graph files are hashed one way:

| Reason | What triggers it | Why a hash of the stripped code would miss a change |
|---|---|---|
| `vue` | A `.vue` file in the graph | Vue compiles `defineProps<Props>()` into runtime props from the type, even one imported from a `.ts` file |
| `decorators` | A TypeScript graph file whose stripped code calls esbuild's `__decorate` helper, Angular's decorators included | Decorator metadata can record a constructor parameter's type |
| `argTypesRegex` | A source file outside `node_modules` that names `argTypesRegex` | Storybook adds an action for each matching prop that docgen reads off the prop types, so a new `on*` prop in a type changes the args a story renders with |
| `esbuild-not-found` | No esbuild loads from the project or its Storybook install | Nothing can strip |

A file over 2 MB, a file esbuild can't parse, and a decorated file outside the graph are hashed as they are, which can only recapture more. The `typeStripping` field records which way the build went: `applied`, with the esbuild version, the number of stripped files and the files hashed as they are, or `skipped`, with the reason and the file that caused it. Like the rest of the debug detail, it feeds no roll-up.

Turning stripping on or off moves the hash of every TypeScript file, and so does a build switching between applied and skipped, such as when a decorator or `argTypesRegex` first appears. See [Changes that reset hashes](#changes-that-reset-hashes).

Known gap: esbuild's output for the same source can differ between esbuild versions. It did between 0.18, 0.21 and 0.23, while 0.23 to 0.28 strip the same way. An esbuild upgrade can then move the hash of every stripped file, even though esbuild isn't in the graph. That over-captures; it never skips a change.

## Story-file keys are a cross-repo contract

The keys in `storyFiles` must match how the index names story files: relative to the Storybook project root and prefixed with `./`, or `../` for files outside the project root, like Storybook's own import paths. Changing how those keys are spelled is the riskiest change in this directory. A mismatch doesn't necessarily cause a recapture: stories can look unchanged instead, and silently stop being recaptured. Coordinate any such change with the index before shipping it.

## Changes that reset hashes

Changing how a roll-up is computed can move it even when no user file changed. A change to the hash format can affect every project; a change to which files contribute affects only projects with those inputs. Their first builds on the new CLI can then recapture against ancestors built with the old one. Because users pin CLI versions and upgrade on their own schedule, this happens project by project. It can also repeat when branches of the same project run different CLI versions.

What moves and what it costs:

| Change | Moves | Effect on the first build after upgrading |
|---|---|---|
| The shared content-hash or roll-up format | All entries using that format | TurboSnap 1.0 decides the build if a config entry moves, otherwise the affected stories recapture |
| How file paths are named in a roll-up | Any roll-up containing an affected path | TurboSnap 1.0 decides the build if any config entry moves, otherwise the affected stories recapture. For `storyFiles` keys, see [the contract above](#story-file-keys-are-a-cross-repo-contract) |
| Which files land in a `storybookConfigHashes` entry | That entry, for projects with affected inputs | TurboSnap 1.0 decides the build |
| Which files land in a story subtree, or what the skip rule skips | Affected story and/or config entries; a file can move between them | TurboSnap 1.0 decides the build if a config entry moves, otherwise the affected stories recapture |
| Adding, removing, or renaming a `storybookConfigHashes` key | The config map | TurboSnap 1.0 decides the build |
| Turning `CHROMATIC_TURBOSNAP_STRIP_TYPES` on or off, or a build switching between [type stripping](#type-stripping) applied and skipped | Every entry containing a TypeScript file, `storybookConfigFiles` included for a TypeScript config | TurboSnap 1.0 decides the build if a config entry moves, as it does for any TypeScript config or preview, otherwise every story reaching a TypeScript file recaptures. Builds compared against ancestors hashed the other way keep resetting, so every CI job of a project must set the variable the same way |
| How the debug detail is written to `turbosnap-manifest.json` (format, ordering, which entries it lists) | Nothing | None |

When a config entry moves, no ancestor's configuration matches, so the index bails with `NO_ANCESTOR_CONFIGURATION_MATCH` and TurboSnap 1.0 decides the build. 1.0 skips a build with nothing to test, so the bail repeats until a build captures something.

When making one of these changes:

- Say so in the PR description, so users know why one build recaptured.
- Batch roll-up changes into one release, and keep unrelated changes out of it, so each reset is traceable to one version.
- Expect the golden hash test to fail when the change affects its fixture. It pins that project's roll-ups, not every possible input. Update its values only when the move is intended.
