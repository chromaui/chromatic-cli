# E2E build with Playwright

`chromatic --playwright` lets a user publish the archives that `@chromatic-com/playwright` captures during their Playwright tests, with no Storybook of their own. The CLI runs the package's `build-archive-storybook`, which builds the Storybook that ships inside the package around the archives in `test-results/chromatic-archives`, then uploads it like any other build. TurboSnap is off by default for Playwright builds, because the archives carry no module graph to trace.

## Sub-features

- `pw-baseline` publishes the first Playwright build on a fresh branch and captures both tests.
- `pw-change` publishes a build after a commit, finds the parent build, and captures every test again.
- `pw-output-dir-space` builds into an `--output-dir` with a space in it.
- `pw-tmpdir-space` builds into the default temporary directory when `TMPDIR` has a space in it.
- `pw-only-changed` refuses `--only-changed` with exit `254`, because TurboSnap 1.0 finds no test files the change reaches.
- `pw-no-archives` fails the build with exit `51` when the tests haven't run.
- `pw-config` builds with `"playwright": true` in `chromatic.config.json` and no flag, and logs the archive build to `build-archive.log`, as `--playwright` does.

## How to get to it (user POV)

- Import `test` and `expect` from `@chromatic-com/playwright` in the Playwright tests, run `npx playwright test`, then run `npx chromatic --playwright`.
- Add `--output-dir <dir>` to keep the built Storybook, or `--only-changed` to ask for TurboSnap.

## Driving it with control-chromatic

Preconditions:

- Everything in `publish-build` preconditions: backend reachable, token from `CHROMATIC_PROJECT_TOKEN`, disposable project.
- Prepare the fixture with `F=$($S e2e-fixture react-playwright | tail -1)`. Besides the install, `e2e-fixture` runs `npx playwright install chromium` and `npm test` for it, so `$F/test-results/chromatic-archives` already holds `button-button.stories.json`, `badge-badge.stories.json` and their snapshots. The tests open `/button` and `/badge` from Vite's dev server, which Playwright starts on port `5173`.
- For drives whose args include `--playwright`, `$S run` and `$S tty` set `NODE_PATH` to `<cwd>/node_modules`, so `dist/bin.cjs` can find `@chromatic-com/playwright` the way a project-local `chromatic` install would.
- After every `$S commit`, run `(cd "$F" && npm test)` so the archives describe the new commit.

- **Baseline.** Run `$S run pw-baseline --cwd "$F" -- --playwright --exit-zero-on-changes --diagnostics-file "$EVIDENCE/pw-baseline/d.json"`. Exit code `0`. stdout shows `no ancestor found`, `Running command: node <F>/node_modules/@chromatic-com/playwright/dist/bin/build-archive-storybook.mjs --output-dir=<tmp>` and `Tested 2 tests; captured 2 snapshots`, and `jq .build.actualCaptureCount "$EVIDENCE/pw-baseline/d.json"` is `2`.
- **A change.** Run `echo '// Button change' >> "$F/src/Button.tsx" && $S commit "$F" "Button change" && (cd "$F" && npm test)`. The tests pass with `2 passed`. An edit to the rendered text fails `Button.spec.ts`, which checks the button's text. Run `$S run pw-change --cwd "$F" -- --playwright --exit-zero-on-changes`. Exit code `0`. stdout shows `found 1 parent build` and `Tested 2 tests; captured 2 snapshots`: without TurboSnap, every build captures every test.
- **Output directory with a space.** Start with no output left from an earlier drive: `rm -rf "$F/my" "$F/my dir"`. Run `$S run pw-output-dir-space --cwd "$F" -- --playwright --output-dir "my dir" --force-rebuild --exit-zero-on-changes`. Exit code `0`. stdout shows `--output-dir=my\ dir` on the `Running command` line and `Tested 2 tests; captured 2 snapshots`. To see the bug this guards against, run `rm -rf "$F/my" "$F/my dir"` again, then drive 18.17.0 the same way: `OLD=$($S install-published v18170 18.17.0 | tail -1)`, then add `--cli "$OLD"` (label `pw-output-dir-space-base`). It exits `255` with `Invalid test suite build at my dir (check the build log): ENOENT: no such file or directory, scandir 'my dir'`, because its unquoted `--output-dir=my dir` made the builder write to `my/`. Without that cleanup, 18.17.0 uploads the `my dir` the head's drive left behind and exits `0`, which hides the bug. Run `rm -rf "$F/my" "$F/my dir"` once more before the next commit.
- **`TMPDIR` with a space.** Run `mkdir -p "$WORK/tmp with space" && VERIFY_ROOT="${VERIFY_ROOT:-${TMPDIR:-/tmp}/verify-chromatic-cli}" TMPDIR="$WORK/tmp with space" $S run pw-tmpdir-space --cwd "$F" -- --playwright --force-rebuild --exit-zero-on-changes`. Exit code `0`. stdout shows `--output-dir=<WORK>/tmp\ with\ space/chromatic-…` and `Tested 2 tests; captured 2 snapshots`. 18.17.0 also exits `0` here.
- **Only changed.** Commit another change and rerun the tests: `echo '// Another Button change' >> "$F/src/Button.tsx" && $S commit "$F" "Another Button change" && (cd "$F" && npm test)`. Then run `LOG_LEVEL=debug $S run pw-only-changed --cwd "$F" -- --playwright --only-changed --exit-zero-on-changes`. Exit code `254`. stdout shows `found 1 parent build and 1 changed file`, `Tracing changed files with TurboSnap 1.0`, `Could not retrieve dependent test files.` and `✖ TurboSnap disabled until base directory is set correctly`.
- **No archives.** Run `mv "$F/test-results" "$WORK/pw-results" && $S run pw-no-archives --cwd "$F" -- --playwright --force-rebuild --exit-zero-on-changes; mv "$WORK/pw-results" "$F/test-results"`. Exit code `51`. stderr starts with ``✖ Failed to run `chromatic --playwright`:`` and ends with `ENOENT: no such file or directory, scandir '<F>/test-results/chromatic-archives/archive'`.
- **Config file instead of the flag.** Run `echo '{"playwright":true}' > "$F/chromatic.config.json" && $S commit "$F" "Configure Playwright" && (cd "$F" && npm test) && rm -f "$F"/build-*.log`. Then run `NODE_PATH="$F/node_modules" $S run pw-config --cwd "$F" -- --exit-zero-on-changes --diagnostics-file "$EVIDENCE/pw-config/d.json"`, with no `--playwright`. The helper sets `NODE_PATH` only from the E2E flags, and passes the shell's own `NODE_PATH` through, so a config-only drive sets it itself. Exit code `0`. stdout shows `View build log at <F>/build-archive.log` and `Tested 2 tests; captured 2 snapshots`, `jq -r .options.storybookLogFile "$EVIDENCE/pw-config/d.json"` is `build-archive.log`, and `ls "$F"/build-*.log` lists only `build-archive.log`. CLI 19.0.3 and earlier log to `build-storybook.log` here (CAP-5964). Remove `chromatic.config.json` and commit before the next step.
- **Proof.** Keep `stdout.txt`, `stderr.txt` and `exit_code` for each label, and the diagnostics file for the baseline.

## Gotchas

- The steps that don't commit pass `--force-rebuild`, because a rerun of a commit whose last build passed or was accepted creates no build (see the gotchas in [`e2e-vitest.md`](./e2e-vitest.md)).
- `$S run` puts `$EVIDENCE` under `$TMPDIR` unless `VERIFY_ROOT` is set, so a drive with another `TMPDIR` writes its evidence somewhere else. Set `VERIFY_ROOT` to the usual root for those drives, as **`TMPDIR` with a space** does.
- The Vite server's port is fixed at `5173` with `--strictPort`, so two copies can't run their tests at the same moment. Run them one after the other.
- The archives keep whatever the page loaded from the dev server, such as `vite/` and `src/` modules, so the upload is about 70 files. That is expected.
- Running the main command without `NODE_PATH` (outside `$S run`/`$S tty`) fails with exit `210` and ``Failed to import `@chromatic-com/playwright`, is it installed in `package.json`?``, because the bundle resolves packages from its own location.
- The `build-archive-storybook` output goes to `build-archive.log` in cwd, not `build-storybook.log`.
- Cypress has no fixture, so `--cypress` builds are not covered (see SKILL.md).
