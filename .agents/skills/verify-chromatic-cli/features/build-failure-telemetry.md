# Build-failure telemetry

When a Storybook build fails, the main command and `run()` send Chromatic a `CLI_STORYBOOK_BUILD_FAILED` telemetry event. Users never see it, but what it carries is a privacy promise: since CAP-6354 it holds how the build command failed and the CLI's own stack frames, never the build's output, the run's tokens or the user's folder names. This recipe makes a build fail with fake secrets in its output and arguments, and reads the event from the CLI's debug log without sending the event.

## Sub-features

- `telemetry-output` keeps the build's stdout and stderr out of the event: `stackTrace` is `ExecaError: Command failed with exit code 1` followed only by `    at ` frames, without the command or a stack trace the build printed.
- `telemetry-command-paths` reduces every argument of `buildCommand` with a slash or backslash in it to `<path>/<last segment>`, after any `--flag=`, whatever characters its folders use.
- `telemetry-command-quotes` redacts quoted text in `buildCommand`, including a quoted value with a space in it, as `<redacted>`.
- `telemetry-run-secret` redacts the run's own tokens, such as a `userToken` passed to `run()`, wherever they appear in the event.
- `telemetry-timeout` sends `Error: Command timed out after <n>ms` and frames for a build that runs past `STORYBOOK_BUILD_TIMEOUT`, with exit code `106`.

## How to get to it (user POV)

- Run `chromatic` with a project token in a project whose `build-storybook` script fails, or with a failing `--build-command`. Ordinary failures exit `105`.
- Call `run()` from `chromatic/node`, as the Visual Tests addon does, with `flags.buildCommand` that fails. It resolves with `105`.
- Set `CHROMATIC_DISABLE_ANALYTICS`, `CHROMATIC_DISABLE_TELEMETRY` or `DO_NOT_TRACK` to `1` to stop sending. The CLI then logs the event instead.

## Driving it with control-chromatic

Preconditions:

- `CHROMATIC_PROJECT_TOKEN` is set to a disposable project's token and the backend is reachable: the build only starts after authentication and the build announcement, so without them no event fires.
- `export CHROMATIC_DISABLE_ANALYTICS=1` in the shell that drives. The CLI then uses its log-only client, which logs the same `[analytics] trackEvent: <name> <properties>` debug line the sending client logs before it sends, so `--debug` shows the event and the event isn't sent. The drives still authenticate and announce builds. Keep it set for base drives too: a base CLI sends the unsafe payload this recipe looks for.
- `$S fixture` has made `$FIXTURE`. Give it a build that fails with fake secrets, then commit it:

  ```bash
  cat > "$FIXTURE/fail.cjs" <<'EOF'
  console.log('npm_FAKE0000000000SECRET Bearer fakebearer0123456789');
  console.error("password 'hunter2fake' rejected");
  console.error('GET https://user:fakepass@registry.example.com/pkg 401');
  console.error('    at fetchConfig (/home/fake/OUTPUT_FRAME.js:1:1)');
  process.exit(1);
  EOF
  for d in private-build '開発チーム' 'research&design' 'private-build/team(v2)' "bob's" 'private team'; do mkdir -p "$FIXTURE/$d"; cp "$FIXTURE/fail.cjs" "$FIXTURE/$d/"; done
  echo 'setTimeout(() => {}, 30000);' > "$FIXTURE/sleep.cjs"
  jq '.packageManager = "npm@10.9.4" | .scripts["build-storybook"] = "node fail.cjs"' "$FIXTURE/package.json" > "$WORK/p.json" && mv "$WORK/p.json" "$FIXTURE/package.json"
  $S commit "$FIXTURE" npm
  ```

- Read a drive's event with `grep -ao '\[analytics\] trackEvent: CLI_STORYBOOK_BUILD_FAILED .*' "$EVIDENCE/<label>/stdout.txt" | sed 's/^[^{]*//' | jq`. `grep -a` matters: the output holds terminal control bytes. For `run --node`, grep every file in the label's directory.
- Prove a failing script ran: `grep -c hunter2fake "$EVIDENCE/<label>/stderr.txt"` is at least `1`, since the CLI passes the build's output through to the terminal. A `0` means the command never ran, and the event proves nothing. The timeout's `sleep.cjs` prints nothing, so skip this check there.

- **Output (`telemetry-output`).** `$S run tel-output --cwd "$FIXTURE" -- --debug --force-rebuild --no-only-changed --skip-update-check`. Exit code `105`. The event's `stackTrace` first line is `ExecaError: Command failed with exit code 1`, every other line starts with `    at `, and `grep -c -E 'npm_FAKE|fakebearer|hunter2fake|fakepass|OUTPUT_FRAME|REDACTED'` on the event line is `0`. Its `buildCommand` is `npm run build-storybook -- --output-dir=<path>/chromatic--<pid>-<random>`. On a base before CAP-6354, the same drive's `stackTrace` holds the command and every line `fail.cjs` printed to stderr, such as `hunter2fake`, `fakepass` and `OUTPUT_FRAME`. The stdout line doesn't reach it.
- **Command paths (`telemetry-command-paths`).** For each folder above except `private team`, `$S run tel-path-<n> --cwd "$FIXTURE" -- --build-command "node <folder>/fail.cjs" --output-dir storybook-static --debug --force-rebuild --no-only-changed --skip-update-check`. Exit code `105` and `buildCommand` `node <path>/fail.cjs` for every one. The folder with a space needs it escaped, `--build-command 'node private\ team/fail.cjs'`, which gives the same result; `--output-dir "/tmp/Alice Smith/sb"` with the default script gives `--output-dir=<path>/sb`.
- **Quotes (`telemetry-command-quotes`).** `$S run tel-quotes --cwd "$FIXTURE" -- --build-command "node private-build/fail.cjs --title \"My Project\" --team 'Acme Corp'" --output-dir storybook-static --debug --force-rebuild --no-only-changed --skip-update-check`. Exit code `105` and `buildCommand` `node <path>/fail.cjs --title <redacted> --team <redacted>`. The CLI doesn't honor quotes when it runs a command, so the script gets them as literal arguments.
- **Run secret (`telemetry-run-secret`).** `$S run tel-secret --node --cwd "$FIXTURE" -- 'flags={"interactive":false,"skipUpdateCheck":true,"debug":true,"forceRebuild":true,"onlyChanged":false,"buildCommand":"node ./private-build/fail.cjs FAKE_RUN_SECRET_6354","outputDir":"storybook-static"}' 'options={"userToken":"FAKE_RUN_SECRET_6354"}'`. `jq .code "$EVIDENCE/tel-secret/node-api.json"` is `105` and `exit_code` is `0`. The event's `buildCommand` is `node <path>/fail.cjs <redacted>`, the CLI's own redaction. The helper replaces the token's value with `REDACTED` in the evidence files, so `REDACTED` in the event means the CLI leaked it.
- **Timeout (`telemetry-timeout`).** Set the script to `node sleep.cjs` with `jq` as above and `$S commit`, then `STORYBOOK_BUILD_TIMEOUT=3000 $S run tel-timeout --cwd "$FIXTURE" -- --debug --force-rebuild --no-only-changed --skip-update-check`. Exit code `106`, and `stackTrace` starts `Error: Command timed out after 3000ms`. Put the script back afterwards.
- **Base against branch.** `BASE=$(git merge-base HEAD origin/main)`, `MAIN_CLI=$($S build-ref main "$BASE")` and `BRANCH_CLI=$($S build-ref branch WORKTREE)`, then repeat a journey with `--cli "$MAIN_CLI"` and `--cli "$BRANCH_CLI"` under `-main` and `-branch` labels. Both keep the same exit codes.

## Gotchas

- An event without `--debug` isn't printed. With analytics on, the CLI sends it as well as logging it, so never drive this recipe without `CHROMATIC_DISABLE_ANALYTICS=1`.
- Every drive announces a build on the project, so use a disposable project's token. Nothing is uploaded, because the build fails first.
- Never make the build print `CHROMATIC_PROJECT_TOKEN` or another real credential: the fake `userToken` in `telemetry-run-secret` covers the run's own tokens without putting a real one in build logs.
- Name fake secrets in shapes the CLI doesn't redact on its own, such as `hunter2fake`, so a missing redaction shows. A `chpt_` or `npm_` value in the event may be the output, not a redaction failure, so check the whole `stackTrace`.
- The output stays out of the event only. The terminal, `build-storybook.log` and `chromatic.log` still show the build's output, as they should, so grep the event line, never the whole `stdout.txt`.
