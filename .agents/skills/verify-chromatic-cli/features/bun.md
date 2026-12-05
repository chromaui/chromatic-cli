# Bun projects

Bun is best-effort in the CLI: users run it in Bun workspaces with a text `bun.lock`, and the CLI has to build, trace and fix their project without knowing Bun's lockfile. These journeys drive the built CLI in the `monorepo-bun` fixture (Bun workspaces, `packageManager: bun@<pin>`, Storybook in `packages/ui`) and in a single-package Bun project, so a fix can show its Bun case next to the npm, Yarn and pnpm ones. Two are known bugs at CLI 18.17.0: TurboSnap 1.0 bails on any `package.json` change (CAP-5027), and `doctor --apply chromatic.update` installs with npm and leaves `bun.lock` stale (CAP-5972).

## Sub-features

- `bun-packed` runs `e2e/checkPackedCli.sh monorepo-bun`, the same checks the merge queue runs on the other fixtures: an invalid token, a first build, TurboSnap 2.0 and 1.0 builds, `trace` and `turbosnap-manifest`.
- `bun-ts-package-change` builds with TurboSnap 1.0 after a workspace that the Storybook doesn't load adds a dependency. Today it bails with `changedPackageFiles` (CAP-5027); `monorepo-yarn` with the same change traces it and captures nothing.
- `bun-doctor-update` applies `chromatic.update` with `doctor --apply` in a single-package Bun project. Today it installs with npm and leaves `bun.lock` behind `package.json` (CAP-5972).
- `bun-doctor-update-mono` applies the same fix in the monorepo's `packages/ui`. Today npm fails on `workspace:*` and `bun.lock` is stale too (CAP-5972).

## How to get to it (user POV)

- A Bun user runs `bunx chromatic`, `bun run chromatic` or `npx chromatic` in a repository with `bun.lock`, usually in CI, with `--only-changed`.
- They run `npx chromatic doctor --fix` or `--apply <id>` in that repository.

## Driving it with control-chromatic

Preconditions:

- Baseline preconditions from the README. `bun-packed` and the TurboSnap journeys also need the `publish-build` preconditions (backend reachable, `CHROMATIC_PROJECT_TOKEN` for a disposable project); the doctor journeys need only the npm registry.
- Bun comes from the fixture's pin, never from whatever `bun` is on PATH. Set once: `B=(npx --yes "bun@$(jq -r '.packageManager | ltrimstr("bun@") | split("+")[0]' e2e/fixtures/monorepo-bun/package.json)")`, from the repo root, and run every Bun command as `"${B[@]}" …`. The first `npx` fetch takes about 3 to 4 seconds; later ones hit the npm cache. In orbs, `.agents/setup` also puts the same pinned version on PATH as `bun`, which is what a CLI drive that starts Bun itself would run.
- Export `DISABLE_ERROR_MONITORING=true` as for every drive.
- Each journey below commits, so it runs on its own fixture copy `$F` and writes evidence under labels ending in `$X`. For one run on its own, set `X=` (empty) and drive the CLI without `--cli`, or with `--cli "$MAIN_CLI"` to reproduce at main.

Quick check for a fix on a small change. A fix for another ticket that is cheap to make work under Bun checks it here:

1. `BASE=$(git merge-base HEAD origin/main) && MAIN_CLI=$($S build-ref main "$BASE")`, and check both exit statuses.
2. Run the journey your change touches twice: once with `X=-main` and `C=(--cli "$MAIN_CLI")`, once with `X=-branch` and `C=()`. The TurboSnap and monorepo doctor journeys put `$X` in their copy names, so each pass gets its own copy. `bun-doctor-update` recreates `$FIXTURE`, so run its passes one after the other. `bun-packed` packs the checkout, so run it on the branch only. Put the two results side by side in the report.
3. For a change the journeys below don't cover, prepare `F=$($S e2e-fixture monorepo-bun "check$X" | tail -1)` for each CLI, run the matching journey from another feature file with `--cwd "$F/packages/ui"`, and say which steps follow no recipe.

Journeys (`C=()` when you aren't comparing):

- **Packed CLI (`bun-packed`).** It packs this checkout, so it runs on the branch only; use a fresh `X` for each run. `yarn build && yarn pack --out "$WORK/chromatic$X.tgz" && yarn clean-package restore`, then `mkdir -p "$EVIDENCE/bun-packed$X" && env -u CHROMATIC_TURBOSNAP_DISABLE_HASHES e2e/checkPackedCli.sh monorepo-bun "$WORK/chromatic$X.tgz" "$WORK/packed-bun$X" > "$EVIDENCE/bun-packed$X/output.txt" 2>&1; echo $? > "$EVIDENCE/bun-packed$X/exit_code"`. `env -u` keeps a value left over from another journey from turning off its TurboSnap 2.0 build. `exit_code` is `0`, and `output.txt` ends `✅ monorepo-bun: every check passed`. It takes about 75 to 85 seconds and publishes three builds. It installs the tarball with `bun add` and runs the CLI with `bun run chromatic`, as a Bun user does.
- **TurboSnap 1.0 and a `package.json` change (`bun-ts-package-change`).** `F=$($S e2e-fixture monorepo-bun "ts${X#-}" | tail -1) && UI="$F/packages/ui"`, `H=(env -u CI CHROMATIC_TURBOSNAP_DISABLE_HASHES=true)`, which makes the index pick TurboSnap 1.0 and keeps the one-commit copy from failing with `Found only one commit`, and `A=(--build-script-name build-storybook --only-changed --skip-update-check --exit-zero-on-changes)`.
  - Baseline: `"${H[@]}" $S run "bun-ts-baseline$X" "${C[@]}" --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/bun-ts-baseline$X/d.json"`. Exit code `0`, `.turboSnap.bailReason` is `{"noAncestorBuild":true}`, and `.build.actualCaptureCount` is `2`.
  - Add `"dependencies": {"is-number": "7.0.0"}` to `$F/packages/backend/package.json`, run `(cd "$F" && "${B[@]}" install)`, and `$S commit "$F" "backend adds is-number"`. `git -C "$F" show --stat HEAD` lists `bun.lock` and `packages/backend/package.json`.
  - `"${H[@]}" $S run "bun-ts-package-change$X" "${C[@]}" --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/bun-ts-package-change$X/d.json"`. At 18.17.0: exit code `0`, stdout `Found 2 changed files:` with `bun.lock` and `packages/backend/package.json`, stderr `Could not retrieve dependency changes from lockfiles; checking package.json`, `⚠ TurboSnap disabled due to file change` and `Found a dependency change in packages/backend/package.json`, `jq -c .turboSnap.bailReason` has `"changedPackageFiles":["packages/backend/package.json"]`, and `.build.actualCaptureCount` is `2`. Fixed, it matches the control.
  - Control: `F=$($S e2e-fixture monorepo-yarn "ts${X#-}" | tail -1) && UI="$F/packages/ui"`, then the same three steps with the labels `yarn-ts-baseline$X` and `yarn-ts-package-change$X`, installing with `(cd "$F" && YARN_ENABLE_IMMUTABLE_INSTALLS=false corepack yarn install)`. Check that the commit lists `yarn.lock`. stdout has `Found 1 changed dependencies:` with `is-number`, `✔ TurboSnap enabled` and `✔ This build was skipped and will not be displayed in Chromatic.`, `.turboSnap.bailReason` is `null`, and `.build.actualCaptureCount` is `0`.
- **Doctor updates `chromatic` in a single-package project (`bun-doctor-update`).** Run `F=$($S fixture | tail -1)` (it recreates `$FIXTURE`, so run the comparison's two CLIs one after the other) and `mkdir -p "$F/.storybook"`. In `$F`, write `export default {};` to `.storybook/main.js` and `node_modules` to `.gitignore`, and set `"devDependencies": {"chromatic": "18.10.0"}` and `"packageManager"` to the fixture's pin, for example with `jq --arg pm "$(jq -r .packageManager e2e/fixtures/monorepo-bun/package.json)" '.devDependencies = {"chromatic": "18.10.0"} | .packageManager = $pm' "$F/package.json" > "$WORK/pkg.json" && mv "$WORK/pkg.json" "$F/package.json"`. Run `(cd "$F" && "${B[@]}" install)` and `$S commit "$F" "bun project pins chromatic 18.10.0"`. The commit adds `bun.lock`.
  - `CI=1 $S run "bun-doctor-update$X" "${C[@]}" --cwd "$F" -- doctor --apply chromatic.update`. At 18.17.0: exit code `0`, stdout has `◆  Applied: Update chromatic to <latest> in package.json and install it`, `◇  Running npm install…` and `◆  Installed with npm`. `git -C "$F" status --short` is ` M package.json` and `?? package-lock.json`, and `grep -o '"chromatic@[0-9.]*"' "$F/bun.lock"` still names 18.10.0.
  - `(cd "$F" && "${B[@]}" install --frozen-lockfile > "$EVIDENCE/bun-doctor-update$X/frozen.txt" 2>&1; echo $? > "$EVIDENCE/bun-doctor-update$X/frozen_exit")`. At 18.17.0: `1`, with `error: lockfile had changes, but lockfile is frozen` and `chromatic changed from 18.10.0 to <latest>`. Fixed, doctor updates `bun.lock` so this passes, or refuses with a message and no `Installed` line.
- **Doctor in the monorepo (`bun-doctor-update-mono`).** `F=$($S e2e-fixture monorepo-bun "doctor${X#-}" | tail -1)`, then `(cd "$F/packages/ui" && "${B[@]}" add --dev --exact chromatic@18.10.0)` and `$S commit "$F" "ui pins chromatic 18.10.0"`. Run `CI=1 $S run "bun-doctor-update-mono$X" "${C[@]}" --cwd "$F/packages/ui" -- doctor --apply chromatic.update`. At 18.17.0: exit code `1`, stdout has `■  npm install failed` and `npm error Unsupported URL Type "workspace:": workspace:*`, and `(cd "$F" && "${B[@]}" install --frozen-lockfile)` fails as above.

## Gotchas

- Don't use a bare `bun`. Some images ship their own Bun (the orb base image had 1.4.4 before `.agents/setup` replaced it), and a lockfile written by another Bun version can make `--frozen-lockfile` fail for reasons that have nothing to do with the CLI.
- `CHROMATIC_TURBOSNAP_DISABLE_HASHES=true` (in `H`) is what makes CAP-5027 show on stdout and in `.turboSnap.bailReason`. Without it the index can pick TurboSnap 2.0 for the project, and the 1.0 lines go to `--log-file` only (see `turbosnap-only-changed.md`).
- A build in `packages/ui` builds the Storybook with `npm run build-storybook` (see `Running build command` in `--log-file`), not `bun run`. That works because npm reads the same scripts, so it doesn't change these journeys.
- Doctor doesn't know Bun: with no `package-lock.json`, `yarn.lock` or pnpm file, it treats the project as npm. Every journey that applies a fix which installs leaves a `package-lock.json`; restore with `git -C "$F" clean -fdq && git -C "$F" checkout .` and reinstall with `"${B[@]}" install --frozen-lockfile`.
- `e2e-fixture monorepo-bun` installs with `--frozen-lockfile`. After changing the fixture's dependencies in this repo, prepare a copy, install there with `"${B[@]}" install`, and copy `bun.lock` back, as `e2e/README.md` says for every fixture.
- `monorepo-bun` isn't in the `e2e-fixtures` CI matrix, so nothing in CI runs `bun-packed`. Run it yourself for any change to how the CLI installs, builds or reads lockfiles.
