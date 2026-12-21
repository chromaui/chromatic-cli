# TurboSnap manifest

`chromatic turbosnap-manifest` lets a user build the TurboSnap v2 manifest from a Storybook stats file. The manifest hashes every bundled file on disk and attributes files to story files. It prints the manifest as JSON on stdout and writes nothing to disk. It works offline.

## Sub-features

- `tsm-default` prints a manifest with the top-level keys `attribution`, `externals`, `files`, `skippedFiles`, `staticFiles`, `storyFiles`, `storybookConfigFiles`, `storybookConfigHashes` and `storybookHash`.
- `tsm-externals` records hashes for repo files that match an `--externals` glob.
- `tsm-static` records hashes for files under `--static-dir` directories.
- `tsm-missing-stats` fails with a clear message and exit `1` when the stats file is missing, and `tsm-bad-stats` when it has no top-level `modules` array.
- `tsm-help` prints the usage for `-h` or `--help` anywhere before `--` and exits `0` without reading the stats file.
- `tsm-mono` builds a manifest for a monorepo package with `-b`, including externals outside it.
- `tsm-no-stories` fails with exit `1` when the stats resolve to no story files from the project root, instead of printing a manifest with an empty `storyFiles`.
- `tsm-empty` fails with exit `1` and the same message as `tsm-no-stories` for a Storybook with no stories, whose stories entry is in the stats but imports nothing.
- `tsm-unknown-entry` fails with exit `1` and a different message when the stats hold no stories entry TurboSnap recognizes.

## How to get to it (user POV)

- Run `chromatic turbosnap-manifest` from the Storybook project root after `storybook build --stats-json`.
- Run `chromatic turbosnap-manifest -s <stats> [--externals <glob>] [--static-dir a,b] [-u <glob>]` to customize it. `--vitest` builds the manifest of a `chromatic --vitest` build; see `e2e-vitest`. A real build also hashes the `staticDirs` that `main.*` declares, while this command hashes only `--static-dir` directories, so pass the same directories when comparing.

## Driving it with control-chromatic

Preconditions:

- `$S doctor` exits 0, and `$SB_STATS` exists for this `RUN_ID`.
- Drive from the repo root. Globs are relative to the repo root.

- **Default manifest.** Run `$S run tsm-default -- turbosnap-manifest -s "$SB_STATS"`. Exit code `0`. Then run `jq -c 'keys' "$EVIDENCE/tsm-default/stdout.txt"`, which prints the nine keys listed above. `jq '.storyFiles|length'` is greater than `0`. Every `.storyFiles` value is a 16-hex-char hash. Only allowlisted config files are hashed: `jq -c '.storybookConfigFiles|keys'` is `["./.storybook/main.ts","./.storybook/preview-head.html","./.storybook/preview.ts"]`, and `./.storybook/clackCapture.ts` is in neither that map nor `.skippedFiles`. `.storybookConfigHashes.storybookVersion` is the installed `storybook` version, not a hash.
- **No disk writes.** Before and after the run, `ls "$SB_DIR"` and `git -C "$REPO" status --short` are identical.
- **Externals.** Run `$S run tsm-externals -- turbosnap-manifest -s "$SB_STATS" --externals 'node-src/lib/log.ts'`. Exit code `0`. `jq -c '.externals' "$EVIDENCE/tsm-externals/stdout.txt"` is `{"./node-src/lib/log.ts":"<16-hex hash>"}`.
- **Static dir.** Run `$S run tsm-static -- turbosnap-manifest -s "$SB_STATS" --static-dir static`. Exit code `0`. `jq -c '.staticFiles|keys' "$EVIDENCE/tsm-static/stdout.txt"` includes `./static/css/global.css`.
- **Missing stats.** Run `$S run tsm-missing-stats -- turbosnap-manifest -s "$WORK/nope.json"`. Exit code `1`. stdout is empty, and stderr starts with `Error: No stats file at <path>/nope.json`, followed by the usage text.
- **Malformed stats.** Run `echo '{}' > "$WORK/empty-stats.json"`, then `$S run tsm-bad-stats -- turbosnap-manifest -s "$WORK/empty-stats.json"`. Exit code `1`. stdout is empty, and stderr is `Error: <path>/empty-stats.json must contain a top-level modules array. Rebuild your Storybook with --stats-json to replace it.`
- **Help.** Run `$S run tsm-help -- turbosnap-manifest -s "$WORK/nope.json" --help`. Exit code `0`. stdout starts with `Usage: chromatic turbosnap-manifest [options]`, then `Build the TurboSnap 2.0 manifest from a stats file`, with no `No stats file`.
- **Monorepo project root.** Reuse the `monorepo-pnpm` copy and Storybook from `trace-mono` (`F=$WORK/e2e-monorepo-pnpm`), or prepare and build one as described there (see `trace`). Run `$S run tsm-mono --cwd "$F" -- turbosnap-manifest -b packages/ui -s storybook-static/preview-stats.json --externals 'packages/backend/**'`. Exit code `0`. `-s` is resolved against `packages/ui`. `jq -c '.storyFiles|keys'` is `["./src/Badge.stories.tsx","./src/Button.stories.tsx"]`, and `jq -c '.externals|keys'` is `["../backend/package.json","../backend/src/index.ts"]`: keys are relative to the project root, with `../` for files outside it.
- **No story files.** In the same `monorepo-pnpm` copy, point the project root at the repository root, where the stats paths don't resolve: `$S run tsm-no-stories --cwd "$F" -- turbosnap-manifest -b . -s packages/ui/storybook-static/preview-stats.json -c packages/ui/.storybook`. Exit code `1`. stdout is empty, and stderr is `Error: Found no story files in the stats file for the project at <F>. The stats file has a stories entry, but no story file on disk under that directory. Storybook may have no stories, or it may have been built in another directory; if so, pass --storybook-base-dir <dir> pointing at it.` On a real `--only-changed` build with the same mistake (`--storybook-base-dir . --storybook-build-dir packages/ui/storybook-static --storybook-config-dir packages/ui/.storybook`), the output shows the warning `⚠ TurboSnap 2.0 could not find your story files` and no `Uploaded hashes` line. The CLI does not report it to Sentry. Once the branch has an ancestor build, TurboSnap 1.0 fails the build with exit `254` and `✖ TurboSnap disabled until base directory is set correctly`.
- **Unrecognized stories entry.** Copy the stats with the Vite stories entry renamed: `sed 's#virtual:/@storybook/builder-vite/storybook-stories.js#virtual:/@other/builder/stories-entry.js#g' "$F/packages/ui/storybook-static/preview-stats.json" > "$F/packages/ui/storybook-static/renamed-stats.json"`, then `$S run tsm-unknown-entry --cwd "$F" -- turbosnap-manifest -b packages/ui -s storybook-static/renamed-stats.json`. Exit code `1`. stderr is `Error: Found no stories entry TurboSnap recognizes in the stats file, so it cannot tell which modules are story files.`, with no project root in it, so a real build reports one shared Sentry issue across projects.
- **Storybook with no stories.** Prepare a `react-vite` copy (`E=$($S e2e-fixture react-vite empty | tail -1)`), delete its stories with `rm -- "$E"/src/*.stories.tsx`, `$S commit "$E" 'Remove stories'`, and build it with `(cd "$E" && : | npx storybook build --stats-json)`. Run `$S run tsm-empty --cwd "$E" -- turbosnap-manifest`. Exit code `1`, with the same `Found no story files` error as above, not the unrecognized-entry one above. On a real build the CLI does not report it to Sentry.
- **Proof.** The `$EVIDENCE/tsm-*` dirs hold the JSON on stdout. Keep the `jq` outputs above with them: `jq -c 'keys' … > "$EVIDENCE/tsm-default/keys.txt"`.

## Gotchas

- `-s` resolves against the project root (`-b`, else cwd), but `trace -s` resolves against cwd. Running from a monorepo root without `-b` fails with exit `1`, as long as `STORYBOOK_BASE_DIR` is unset; when it is set, in the environment or in a `.env` file in cwd, it stands in for `-b` and moves where `-s` and the config dir resolve. In `monorepo-pnpm`, with no `-s` the error is `Error: No stats file at <root>/storybook-static/preview-stats.json` followed by the usage text. With `-s packages/ui/storybook-static/preview-stats.json` the error is `Error: No Storybook main config file found in <root>/.storybook`, the same message a wrong `-c` gives.
- The manifest is large. `$S run` prints only the first 40 lines, so always inspect `stdout.txt` with `jq`.
- `--externals 'static/*.css'` matches nothing here because the CSS lives in `static/css/`. An empty `{}` usually means a glob that is too narrow, not a bug.
- `-u/--untraced` globs are relative to the git root. Each graph, config or `--static-dir` file a glob matches gets `"untraced"` in `.skippedFiles` (a static file also drops out of `.staticFiles`), but `--externals` ignores `-u`: with `--static-dir static -u 'static/**' --externals 'static/**'`, `./static/css/global.css` is `"untraced"` and still in `.externals`. A config file, the Storybook main config (`main.*`) included, drops out of `.storybookConfigFiles`; with `-u '.storybook/**'` that detail is `{}` and editing `main.ts` leaves `.storybookConfigHashes.storybookConfigFiles` unchanged. But `storyFiles` keeps its keys: `-u 'node-src/ui/messages/errors/**'` takes `.skippedFiles` from 0 to over 100 entries here while `.storyFiles|length` stays the same. A glob that matches nothing leaves both unchanged.
- Files git doesn't track are skipped, not hashed (CAP-5348), whether or not `.gitignore` matches them. Installed packages under `node_modules/` are the exception: they are hashed even though they are gitignored. A new, uncommitted file a story imports appears in `.skippedFiles` as `"untracked"` and in `.files` with `"hash":"<skipped>"`, so editing it never changes the manifest. Commit it (or, in the repo, use an existing tracked file) before proving a hash change. A tracked file with uncommitted edits is still hashed.
- Hashes come from files on disk, not the stats. To prove a hash changes, edit only a file with no uncommitted changes (`git -C "$REPO" status --short -- <file>` prints nothing), so restoring it with `git -C "$REPO" checkout -- <file>` afterward discards only your edit.
