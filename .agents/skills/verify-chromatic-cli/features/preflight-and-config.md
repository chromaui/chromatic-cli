# Preflight and configuration

Before the main `chromatic` command touches the network, it resolves flags, env vars and `chromatic.config.json`. It rejects invalid combinations with a clear message and a specific exit code. It can also write a diagnostics JSON and a log file that show the resolved options. Every journey here is observable offline, except where a valid setup proceeds to `Authenticating`.

## Sub-features

- `pre-no-package` refuses to run outside a JS project (exit `253`).
- `pre-no-token` requires a project token (exit `254`, `✖ Missing project token`).
- `pre-incompatible` rejects incompatible flag pairs (exit `254`, `✖ Incompatible options: …`).
- `cfg-loaded` loads `chromatic.config.json` and merges it into options.
- `cfg-invalid` rejects unknown keys or wrong types in a config file (exit `254`).
- `cfg-unparseable` rejects malformed JSON in a config file (exit `254`).
- `cfg-missing` rejects a `--config-file` path that does not exist (exit `254`).
- `diag-files` writes `--diagnostics-file` and `--log-file` with tokens redacted.
- `pre-tty` renders the same preflight error in an interactive terminal.
- `pre-help` shows help instead of running for `-h` or `--help` anywhere before `--` (exit `0`), before any package.json, config or token check.
- `pre-dependent` rejects an option that needs another, such as `--build-command` without `--output-dir` (exit `254`).
- `pre-strict` refuses input it can't run with before authenticating (exit `254`, `Error: …`): an unknown flag or first word, a true/false flag given another value (`1` and `0` count as true and false), a flag that requires a value at the end with no value (`--project-token` and flags with an optional value, such as `--skip`, are exempt), and extra words after the main command or any subcommand other than `trace` and `trim-stats-file`.

## How to get to it (user POV)

- Run `npx chromatic` (or `chromatic --project-token <t> [flags]`) in a project directory.
- Put options in `chromatic.config.json` (also `.jsonc` or `.json5`) or pass `--config-file <path>`.
- Set `CHROMATIC_PROJECT_TOKEN` instead of `-t`.

## Driving it with control-chromatic

Preconditions:

- `$S doctor` exits 0.
- `$S fixture` has just run, so `$FIXTURE` has only `package.json` and one git commit, and no `chromatic.config.json`.
- `CHROMATIC_PROJECT_TOKEN` is unset in your shell for these journeys. Use `env -u CHROMATIC_PROJECT_TOKEN $S run …` if needed.

- **No package.json.** Run in an empty dir. Run `mkdir -p "$WORK/empty" && $S run pre-no-package --cwd "$WORK/empty" -- --skip-update-check`. Exit code `253`. Output contains `✖ No package.json found`.
- **No token.** Run `$S run pre-no-token --cwd "$FIXTURE" -- --skip-update-check`. Exit code `254`. Output contains `✖ Missing project token` and `CHROMATIC_PROJECT_TOKEN`.
- **Incompatible flags.** Run `$S run pre-incompatible --cwd "$FIXTURE" -- -t fake-project-token --build-script-name foo --build-command bar --skip-update-check`. Exit code `254`. Output contains `✖ Incompatible options: --build-script-name, --build-command`. Repeat with `-t fake-project-token --junit-report --exit-once-uploaded` (label `pre-incompatible-junit`) for `✖ Incompatible options: --junit-report, --exit-once-uploaded`.
- **Help.** Run `$S run pre-help --cwd "$WORK/empty" -- -t fake-project-token --only-changed -h`. Exit code `0`. stdout starts with `Usage: chromatic [command] [options]` and has `npx chromatic --project-token <token>`, and no `No package.json found`: help runs before every check. A `-h` after `--` is an argument, not a help request.
- **Strict input.** Each of these runs in `$FIXTURE` with `-t fake-project-token --skip-update-check` after the listed arguments, except the last two, and exits `254` with no `Authenticating` line. `--no-such-flag`: stderr `Error: unknown option '--no-such-flag'`. `--projet-token=chpt_secret`: `Error: unknown option '--projet-token'` and `(Did you mean --project-token?)`, without `chpt_secret`. `doctr`: `Error: unknown command 'doctr'` and `(Did you mean doctor?)`. `no-such-command`: `Error: unknown command: the first argument isn't a chromatic command.` `--dry-run=yes`: `Error: option '--dry-run' takes only true or false`. `--log-level=nope`: the allowed levels. `--branch-name a --branch-name b`: `can only be set once`. `--branch-name --no-such-flag`: `unknown option '--no-such-flag'`. `--ci foo` and `--zip main`: `Error: too many arguments for 'chromatic'. Expected 0 arguments but got 1.` With the arguments last, `--dry-run --branch-name`: `Error: option '--branch-name <branch>' argument missing`. `doctor foo`: `Error: too many arguments for 'doctor'. Expected 0 arguments but got 1.` Controls: `--branch-name --dry-run` and `--branch-name ''` read an empty branch name and reach `Authenticating`; `--ci=true` and `--ci=false` are accepted, and so are `--ci=1`, `--ci 1`, `--ci=0` and `--ci 0`, though the error for `--ci=yes` names only `true` and `false`; `init help` shows init's help with exit `0`.
- **Dependent option.** Run `$S run pre-dependent --cwd "$FIXTURE" -- -t fake-project-token --build-command bar --skip-update-check`. Exit code `254`. Output contains `✖ Invalid --build-command` and `This option can only be used in conjunction with --output-dir`. `--untraced foo` alone passes preflight, since TurboSnap is on by default, and with `--no-only-changed` it exits `254` with `✖ Incompatible options: --untraced, --no-only-changed`.
- **Config loaded.** Write `{"onlyChanged":true,"buildScriptName":"build-storybook"}` to `$FIXTURE/chromatic.config.json`. Run `$S run cfg-loaded --cwd "$FIXTURE" -- -t fake-project-token --skip-update-check --storybook-build-dir /nonexistent --diagnostics-file "$EVIDENCE/cfg-loaded/d.json"`. `jq -c '.configuration' "$EVIDENCE/cfg-loaded/d.json"` is `{"configFile":"chromatic.config.json","onlyChanged":true,"buildScriptName":"build-storybook"}`. `.options.onlyChanged` is `true`. The run continues into `Authenticating with Chromatic`, so its exit depends on the backend, not on the config. Do not assert on it.
- **Invalid config.** Write `{"projectToken": 1, "nope": true}` to `$FIXTURE/bad.json`. Run `$S run cfg-invalid --cwd "$FIXTURE" -- -c bad.json --skip-update-check`. Exit code `254`. Output contains `✖ Configuration file bad.json was invalid`, `Unrecognized key(s) in object: 'nope'`, and `projectToken: Expected string, received number`.
- **Unparseable config.** Write `{bad` to `$FIXTURE/broken.json`. Run `$S run cfg-unparseable --cwd "$FIXTURE" -- -c broken.json --skip-update-check`. Exit code `254`. Output contains `✖ Configuration file broken.json could not be parsed, is it valid JSON?`.
- **Missing config.** Keep a default `$FIXTURE/chromatic.config.json` in place, for example `{"onlyChanged":true}`, so the journey proves that an explicit path never falls back to the default. Run `$S run cfg-missing --cwd "$FIXTURE" -- -c missing.json --skip-update-check`. Exit code `254`. Output contains `✖ Configuration file missing.json could not be found.`
- **Diagnostics and log.** Run `$S run diag-files --cwd "$FIXTURE" -- -t secret-token-value --skip-update-check --storybook-build-dir /nonexistent --log-file "$EVIDENCE/diag-files/chromatic.log" --diagnostics-file "$EVIDENCE/diag-files/d.json"`. Both files exist. `jq -r '.exitCodeKey' "$EVIDENCE/diag-files/d.json"` is set. `grep -c secret-token-value "$EVIDENCE/diag-files/d.json"` must be `0`, and `.options.originalArgv` must not hold the token: on 18.13.1 and later `jq '.options | has("originalArgv")'` is `false`, because the key is dropped. CLIs older than 18.13.1 fail this (see Gotchas). `grep -c secret-token-value "$EVIDENCE/diag-files/chromatic.log"` must also be `0`: the log file redacts the token as `<redacted>`, both in the debug line with the backend's `No app with code '<token>' found` error and in the CLI's `✖ Invalid --project-token '<token>'`. With a reachable backend the run fails (exit `202`, `GRAPHQL_ERROR`) with `✖ Invalid --project-token 'secret-token-value'`, which the helper records in `stderr.txt` as `'REDACTED'`. The helper replaces the token in `d.json` and `chromatic.log` too, so `grep -c REDACTED` on each must also be `0`; CLI 18.13.0 gives `1` and `3`.
- **TTY rendering.** Run `$S tty pre-tty --cwd "$FIXTURE" -- --skip-update-check`. `pane.txt` shows the clack intro `┌  Chromatic CLI v<version>` and `✖ Missing project token`. `exit_code` is `254`. The non-TTY `pre-no-token` prints a plain `Chromatic CLI v<version>` line with no `┌`, so the `┌` is what proves TTY rendering; both print `"interactive": true`, which only echoes the flag's default. Interactive mode also needs `CI` unset, so run with `env -u CI` if your shell sets it.
- **Proof.** Each label dir holds the command, both streams and the exit code. The `cfg-loaded` dir also holds the diagnostics JSON, and the `diag-files` dir holds the diagnostics JSON and log.

## Gotchas

- `diag-files` guards CAP-5317, fixed in 18.13.1. Older CLIs keep `-t <token>` verbatim in `.options.originalArgv`, which is expected when driving one with `--cli`. If it fails on 18.13.1 or later, report it as a regression. Do not drop the assertion or switch the journey to `CHROMATIC_PROJECT_TOKEN` to make it pass. Users attach this file to CI artifacts and support requests, and `--upload-metadata` uploads it to the published Storybook.
- An explicit `--config-file` always wins, even when it does not exist (since 18.13.1; older CLIs fell back to `chromatic.config.json`). If `cfg-missing` proceeds to `Authenticating` on 18.13.1 or later, that is a regression.
- `pre-no-package` relies on no `package.json` existing in any parent of `$WORK/empty`. Keep `VERIFY_ROOT` outside any JS project. Exit `253` comes before the CLI reads its options, so it writes no diagnostics file and sets no `exitCodeKey`.
- `--dry-run` does not make a run offline. With a token it goes straight to `Authenticating with Chromatic`. See `publish-build`.
- Any journey that gets past preflight hits the backend. Its exit code then depends on the network and on the backend's answer to the token, not on the preflight behavior under test. With the fake tokens used here, a reachable backend gives `202` (`GRAPHQL_ERROR`) with `✖ Invalid --project-token '<token>'`, and an unreachable one gives a fetch error.
- Diagnostics and the log file replace every occurrence of the token, even inside unrelated strings, and so does the helper in every evidence file. With `-t x`, `.options.storybookBuildDir` in `cfg-loaded`'s `d.json` reads `/none<redacted>istent`, and stderr's `Expected 0 arguments` reads `EREDACTEDpected 0 arguments`. Use a long, distinct fake token, such as `fake-project-token`, when you assert on other strings.
- Preflight errors also print a large support JSON (not the diagnostics file) to the terminal, in TTY and non-TTY runs. Assert on the `✖` line, not on line positions.
- Running in the repo root writes `chromatic.log` into the checkout during the run, keeps it and `chromatic-diagnostics.json` when `--debug` is set or the run crashes, and reads the repo's own config and `.env`. Always use `--cwd "$FIXTURE"`.
- A run that fails preflight (exit `254`) writes neither `--diagnostics-file` nor `--log-file`, even when both are passed. `diag-files` and `cfg-loaded` must get past preflight to produce them.
- The CLI loads `.env` from cwd, so a `CHROMATIC_PROJECT_TOKEN` there makes `pre-no-token` go on to `Authenticating`. Run `$S fixture` again after any `init` or `doctor --fix` journey, which write one.
