# E2E build with Vitest

`chromatic --vitest` lets a user publish the archives that `@chromatic-com/vitest` captures during their Vitest browser tests, with no Storybook of their own. The CLI runs the package's `build-archive-storybook`, which builds the Storybook that ships inside the package around the archives, then uploads it like any other build. With `--only-changed`, TurboSnap traces changed files through the `preview-stats.json` the package's Vitest reporter writes, and TurboSnap 2.0 uploads hashes keyed by the generated `.stories.json` files.

## Sub-features

- `vitest-baseline` publishes the first Vitest build on a fresh branch.
- `vitest-onechange` traces a change in a tested component to the one test that renders it, captures that snapshot and copies the rest.
- `vitest-ts2` uploads TurboSnap 2.0 hashes without the `TurboSnap 2.0 could not find your Storybook config` warning.
- `tsm-vitest` prints the manifest of a Vitest build offline with `chromatic turbosnap-manifest --vitest`.
- `vitest-no-turbosnap` refuses TurboSnap 2.0 when the tests ran without `chromaticPlugin({ turboSnap: true })`, so TurboSnap 1.0 fails the build and asks for it.
- `vitest-pw-cypress` skips TurboSnap 2.0 for `--playwright` and `--cypress`, which report no module graph.

## How to get to it (user POV)

- Add `chromaticPlugin({ turboSnap: true })` from `@chromatic-com/vitest/plugin` to `vitest.config.ts`, run the tests, then run `npx chromatic --vitest [--only-changed]`.
- Run `npx build-archive-storybook --stats-json=storybook-static` then `npx chromatic turbosnap-manifest --vitest` to inspect the manifest.

## Driving it with control-chromatic

Preconditions:

- Everything in `publish-build` preconditions for the networked journeys: backend reachable, token from `CHROMATIC_PROJECT_TOKEN`, disposable project.
- Prepare the fixture with `F=$($S e2e-fixture react-vitest | tail -1)`. Besides the install, `e2e-fixture` runs `npx playwright install chromium` and `npm test` for it, so `$F/.vitest/chromatic` already holds two archives and `preview-stats.json`.
- For drives whose args include `--vitest`, `$S run` and `$S tty` set `NODE_PATH` to `<cwd>/node_modules`, so `dist/bin.cjs` can find `@chromatic-com/vitest` the way a project-local `chromatic` install would.
- After every `$S commit`, run `(cd "$F" && npm test)` so the archives and stats describe the new commit.

- **Baseline.** Run `$S run vitest-baseline --cwd "$F" -- --vitest --only-changed --exit-zero-on-changes`. Exit code `0`. stdout shows `Running command: node <F>/node_modules/@chromatic-com/vitest/dist/bin/build-archive-storybook.mjs --output-dir=<tmp> --webpack-stats-json=<tmp>` and `Tested 2 tests; captured 2 snapshots`.
- **One change.** Run `sed -i 's/{label}/{label}!/' "$F/src/Button.tsx" && $S commit "$F" "Button change" && (cd "$F" && npm test)`. Run `LOG_LEVEL=debug $S run vitest-onechange --cwd "$F" -- --vitest --only-changed --exit-zero-on-changes`. Exit code `0`. stdout shows `Capturing 1 snapshot; copying 1 snapshot with TurboSnap.` and `Tested 2 tests; captured 1 snapshot`.
- **TurboSnap 2.0.** In the `vitest-onechange` evidence, `grep -a 'could not find your Storybook config' stdout.txt stderr.txt` prints nothing, and stdout has `Uploaded hashes for TurboSnap 2.0 to Chromatic: {…"turboSnapHashBailReason":null}`. The first build after the baseline may say `NO_ANCESTOR_HASHES` instead, if the baseline ran an older CLI.
- **Offline manifest.** Run `(cd "$F" && npx build-archive-storybook --stats-json=storybook-static --output-dir=storybook-static)`, then `$S run tsm-vitest --cwd "$F" -- turbosnap-manifest --vitest`. Exit code `0`. `jq -r '.storybookConfigHashes.storybookVersion' "$EVIDENCE/tsm-vitest/stdout.txt"` is `@chromatic-com/vitest@<installed version>`, and `jq -c '.storyFiles|keys' "$EVIDENCE/tsm-vitest/stdout.txt"` equals `jq -c '[.entries[].importPath]|unique' "$F/storybook-static/index.json"`. Without `--vitest` the command exits `1` with `Error: No Storybook main config file found in <F>/.storybook`.
- **Without `turboSnap: true`.** Run this after the baseline and last. TurboSnap 1.0 only traces on a new commit with an ancestor build, and this step rewrites the archives. Turn the option off, commit, and rebuild: `sed -i 's/chromaticPlugin({ turboSnap: true })/chromaticPlugin()/' "$F/vitest.config.ts" && $S commit "$F" "Turn off turboSnap" && (cd "$F" && rm -rf .vitest storybook-static && npm test && npx build-archive-storybook --stats-json=storybook-static --output-dir=storybook-static)`. `ls "$F/.vitest/chromatic"` lists no `preview-stats.json`, and with 1.1.0 `cat "$F/storybook-static/preview-stats.json"` prints `{"modules":[]}`: the warning below comes from the stories in `index.json`. A CLI from before that comparison (18.15.5 and earlier) instead prints `Error: Found no stories entry TurboSnap recognizes in the stats file …` from `turbosnap-manifest`, has `Failed to build manifest for TurboSnap 2.0` on stderr of the build instead of the warning, and reports that error to Sentry; the exit codes are the same.
  - Run `$S run tsm-vitest-no-turbosnap --cwd "$F" -- turbosnap-manifest --vitest`. Exit code `1`. stdout is empty, and stderr starts with `Error: Found no tracked files behind the E2E story file ./.vitest/chromatic/chromatic-archives/` and names one of the two archives, `and 1 more story file`.
  - Run `LOG_LEVEL=debug $S run vitest-no-turbosnap --cwd "$F" -- --vitest --only-changed --exit-zero-on-changes`. Exit code `254`. stdout shows `found 1 parent build and 1 changed file`. stderr has the warning `TurboSnap found Vitest stories without instrumentation`, listing both archives, `grep -a 'Uploaded hashes' stdout.txt` prints nothing, and stdout's prepare failure shows `✖ TurboSnap failed` and `Make sure you've enabled chromaticPlugin({ turboSnap: true }) in your test Vitest configuration before running tests.`, followed by `ℹ Read more at https://www.chromatic.com/docs/vitest/turbosnap`.
  - Restore the fixture: `sed -i 's/chromaticPlugin()/chromaticPlugin({ turboSnap: true })/' "$F/vitest.config.ts" && $S commit "$F" "Turn on turboSnap" && (cd "$F" && rm -rf .vitest storybook-static && npm test)`.
- **Partly instrumented.** Use its own copy, so the other journeys keep their fixture: `P=$($S e2e-fixture react-vitest partial | tail -1)`. Split the config into two projects, only one with the option. With `@chromatic-com/vitest` 1.1.0 the reporter records only the instrumented project, so `jq -c '[.modules[].name|select(test("stories.json"))]' "$P/.vitest/chromatic/preview-stats.json"` lists Button's archive alone, while `index.json` lists both. The CLI finds Badge's story by comparing the two. Each project needs its own `browser` object; a shared one makes Vitest reject the duplicate project name.

  ```bash
  cat > "$P/vitest.config.ts" <<'EOF'
  import { chromaticPlugin } from '@chromatic-com/vitest/plugin';
  import react from '@vitejs/plugin-react';
  import { playwright } from '@vitest/browser-playwright';
  import { defineConfig } from 'vitest/config';

  const browser = () => ({
    enabled: true,
    headless: true,
    provider: playwright(),
    instances: [{ browser: 'chromium' as const }],
  });

  export default defineConfig({
    test: {
      projects: [
        {
          plugins: [react(), chromaticPlugin({ turboSnap: true })],
          test: { name: 'tracked-project', include: ['src/Button.test.tsx'], browser: browser() },
        },
        {
          plugins: [react(), chromaticPlugin()],
          test: { name: 'untracked-project', include: ['src/Badge.test.tsx'], browser: browser() },
        },
      ],
    },
  });
  EOF
  $S commit "$P" "Two Vitest projects, one instrumented" && (cd "$P" && rm -rf .vitest && npm test)
  ```

  - Baseline: run `$S run vitest-partial-baseline --cwd "$P" -- --vitest --only-changed --exit-zero-on-changes`. Exit code `0`.
  - Change only the uninstrumented project's test: `sed -i 's/text="New"/text="Changed"/' "$P/src/Badge.test.tsx" && $S commit "$P" "Badge change" && (cd "$P" && rm -rf .vitest && npm test)`. Run `$S run vitest-partial --cwd "$P" -- --vitest --only-changed --exit-zero-on-changes --log-file "$EVIDENCE/vitest-partial.log"`. Exit code `0`. stderr and the log file have `TurboSnap found Vitest stories without instrumentation`, listing `./.vitest/chromatic/chromatic-archives/untracked-project-chromium-src-badge-<n>.stories.json`, and `Add chromaticPlugin({ turboSnap: true }) to each Vitest project`. stdout shows `Found 0 test files potentially affected by recent changes` and `Bypassed 2 snapshots`: TurboSnap 1.0 decides the build from the instrumented project, so the Badge change is bypassed and the warning is the only signal. A CLI from before the `index.json` comparison (18.15.5 and earlier) prints no warning here with 1.1.0: stderr is empty, and stdout has `Found 1 story files from preview-stats.json` and `Bypassed 2 snapshots`.
  - With `--untraced '.vitest/**'` added to the same build, stderr has no `TurboSnap found Vitest stories without instrumentation`.
- **Playwright and Cypress.** `--playwright` builds have no recipe yet; build one from a separate copy of this fixture (see [`README.md`](./README.md)). `--cypress` builds have no fixture, so they are not covered (see SKILL.md). Only the unit tests in `node-src/lib/turbosnap/index.test.ts` cover `vitest-pw-cypress` for Cypress.
- **Proof.** Keep `stdout.txt`, `stderr.txt` and `exit_code` for each label, and copy the written manifest into the label dir: with `LOG_LEVEL=debug`, its path is on the `Wrote manifest for TurboSnap 2.0 to …` line.

## Gotchas

- Pass `turbosnap-manifest --vitest` the stats `build-archive-storybook --stats-json` writes, as the CLI does itself on a real build. The command reads `index.json` from the stats file's directory, and only there does it see stories the stats leave out, so give `--stats-json` and `--output-dir` the same directory. With 1.1.0, `-s .vitest/chromatic/preview-stats.json` (the reporter's copy) builds a manifest and exits `0`, but has no `index.json` beside it, so it never reports an uninstrumented project. With 1.0.2 the reporter's copy had no story-entry module and exited `1` with `Error: Found no stories entry TurboSnap recognizes in the stats file …`.
- `@chromatic-com/vitest` 1.0.2 numbered `.stories.json` files in the order tests finish, so the same test could be `src-badge-1` on one run and `src-badge-2` on the next, and TurboSnap 2.0 then saw a different story key and recaptured it. Do not report that as a CLI bug. 1.1.0 numbers them by the test's position, so the fixture's names stay `-0` across runs.
- `--storybook-base-dir` must be the directory the tests ran in, because the reporter names paths relative to it. Anywhere else, TurboSnap 2.0 finds no story files and uploads nothing (see `tsm-no-stories` in `turbosnap-manifest`).
- `NODE_PATH` is scoped to E2E drives on purpose. It is a fallback for every `require`, in the bundle and the processes it spawns, so setting it everywhere could hide a real bug where the CLI can't find a package the project installs. A project-local `npx chromatic --vitest` finds `@chromatic-com/vitest` without it; the helper only needs it because it runs this checkout's bundle from outside the project.
- Running the main command without `NODE_PATH` (outside `$S run`/`$S tty`) fails with exit `210` and ``Failed to import `@chromatic-com/vitest`, is it installed in `package.json`?``, because the bundle resolves packages from its own location.
- Without `turboSnap: true`, a build where TurboSnap 1.0 is disabled exits `0` and captures every snapshot, while TurboSnap 2.0 still refuses. That happens on the first build of a branch (stdout: `no ancestor found; TurboSnap disabled`), and on a rerun of a commit whose last build didn't pass or with `--force-rebuild` (stdout: `found 1 parent build; TurboSnap disabled`). Unless the project is still onboarding, rerunning a commit whose last build `PASSED` or was `ACCEPTED` prints `ℹ Skipping rebuild of an already fully passed/accepted build`, exits `0` and creates no build. Commit before the build to see the `254`.
- A copy of the fixture made with `cp -r` keeps stats naming the original path. Rerun `npm test` in the copy.
- A `--vitest` build without `--only-changed` gets no stats flag, so it uploads no TurboSnap 2.0 hashes: with `LOG_LEVEL=debug`, stdout has `No stats file; skipping TurboSnap hash collection`. A later `--only-changed` build then has no ancestor hashes from it.
- The `build-archive-storybook` output goes to `build-archive.log` in cwd, not `build-storybook.log`. `--storybook-log-file` or `storybookLogFile` in the config file moves or disables it.
