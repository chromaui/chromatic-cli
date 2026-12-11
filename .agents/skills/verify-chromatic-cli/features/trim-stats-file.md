# Trim stats file

`chromatic trim-stats-file` lets a user shrink a Storybook `preview-stats.json` to user-code modules and their reasons, so the file can be read or shared for TurboSnap debugging. It writes `<name>.trimmed.json` next to the input and prints `Wrote <path>`.

## Sub-features

- `trim-explicit` trims a stats file passed as a positional argument.
- `trim-default-path` trims `./storybook-static/preview-stats.json` in cwd when no argument is given.
- `trim-missing` prints an ENOENT error for a missing input and exits `1`.
- `trim-no-modules` rejects JSON without a top-level `modules` array and exits `1`.
- `trim-help` prints usage text for `-h` or `--help` anywhere before `--`, even beside a stats path or an unknown flag, writes nothing, and exits `0`.
- `trim-unknown-flag` rejects an unknown flag and exits `254`.
- `trim-wp` drops webpack runtime and `node_modules/` modules from webpack stats.

## How to get to it (user POV)

- Run `chromatic trim-stats-file path/to/preview-stats.json`.
- Run `chromatic trim-stats-file` from a directory that has `storybook-static/preview-stats.json`.
- Run `yarn trim-stats` in this repo, which is a package script.

## Driving it with control-chromatic

Preconditions:

- `$S doctor` exits 0, and `$SB_STATS` exists for this `RUN_ID`.
- No `$SB_DIR/preview-stats.trimmed.json` exists yet. Delete it with `rm -f`.

- **Explicit path.** Run `$S run trim-explicit -- trim-stats-file "$SB_STATS"`. Exit code `0`. stdout is `Wrote <SB_DIR>/preview-stats.trimmed.json`.
- **Side effect.** Copy the file and inspect it. Run `cp "$SB_DIR/preview-stats.trimmed.json" "$EVIDENCE/trim-explicit/"`, then `jq -c 'keys' "$EVIDENCE/trim-explicit/preview-stats.trimmed.json"`, which prints `["modules"]`. Compare `jq '.modules|length'` on both files: the trimmed count is lower. No `jq -r '.modules[].name'` entry contains `node_modules/`.
- **Default path.** Run from the run's work dir, whose `storybook-static/` is `$SB_DIR`. Run `$S run trim-default-path --cwd "$WORK" -- trim-stats-file`. Exit code `0`. stdout is `Wrote ./storybook-static/preview-stats.trimmed.json`.
- **Missing input.** Run `$S run trim-missing -- trim-stats-file "$WORK/nope.json"`. Exit code `1`. stdout is empty, and stderr is `Error: ENOENT: no such file or directory, open '<path>/nope.json'`. No `Wrote` line appears, and no `nope.trimmed.json` exists.
- **Help.** The earlier journeys leave a trimmed file behind, so remove it first with `rm -f "$SB_DIR/preview-stats.trimmed.json"`. Run `$S run trim-help -- trim-stats-file --help`. Exit code `0`. stdout starts with `Trim a stats file down to user code, for debugging TurboSnap` and contains the usage text `$ chromatic trim-stats-file [<stats file>]`, and no file is written. `$S run trim-help-late -- trim-stats-file "$SB_STATS" -h` and `$S run trim-help-unknown -- trim-stats-file --nope -h` print the same text, exit `0`, and write no `preview-stats.trimmed.json`: `ls "$SB_DIR/preview-stats.trimmed.json"` still fails afterwards.
- **No modules array.** Run `echo '{"modules":{}}' > "$WORK/bad-stats.json"`, then `$S run trim-no-modules -- trim-stats-file "$WORK/bad-stats.json"`. Exit code `1`. stdout is empty, stderr is `Error: <WORK>/bad-stats.json must contain a top-level modules array. Rebuild your Storybook with --stats-json to replace it.`, and no `bad-stats.trimmed.json` exists.
- **Unknown flag.** The earlier journeys leave a trimmed file behind, so remove it first with `rm -f "$SB_DIR/preview-stats.trimmed.json"`. Run `$S run trim-unknown-flag -- trim-stats-file --nope "$SB_STATS"`. Exit code `254`. stdout is empty, stderr is `Error: unknown option '--nope'`, and `ls "$SB_DIR/preview-stats.trimmed.json"` fails because no file was written.
- **Webpack filters.** Only webpack stats have `webpack/runtime/` top-level modules to drop; both builders' stats have `node_modules/` ones, and the `react-webpack5` build has no `(webpack)…` names. Reuse the `react-webpack5` copy and Storybook from `trace-wp` (`F=$WORK/e2e-react-webpack5`), or prepare and build one as described there (see `trace`). Run `$S run trim-wp --cwd "$F" -- trim-stats-file`. Exit code `0`. stdout is `Wrote ./storybook-static/preview-stats.trimmed.json`. `jq '[.modules[].name|select(contains("webpack/runtime/"))]|length'` is greater than `0` on `preview-stats.json` and `0` on `preview-stats.trimmed.json`, and the same holds for `contains("node_modules/")`.

## Gotchas

- Pair the exit code with the `Wrote …` line and the file. Read and parse failures exit `1`, and an unknown flag exits `254`, as in every command, unless `-h` or `--help` is also present, which prints help and exits `0`.
- Only top-level module names are filtered. Nested `.modules[].modules[].name` entries of a webpack concatenated module can still name `node_modules/` files.
- Output lands next to the input, never in cwd. Never point it at the repo's `storybook-static/` during verification. Use `$SB_STATS`.
- The output name replaces only a trailing `.json`, or appends `.trimmed.json` if there is none. A directory name that contains `.json` is left alone.
