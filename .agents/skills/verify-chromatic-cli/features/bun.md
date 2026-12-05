# Bun projects

Bun is best-effort in the CLI: users run it in Bun workspaces with a text `bun.lock`, and the CLI has to build, trace and fix their project without knowing Bun's lockfile. These journeys drive the built CLI in the `monorepo-bun` fixture (Bun workspaces, `packageManager: bun@<pin>`, Storybook in `packages/ui`) and in a single-package Bun project, so a fix can show its Bun case next to the npm, Yarn and pnpm ones. Two are known bugs at CLI 18.17.0: TurboSnap 1.0 bails on any `package.json` change (CAP-5027), and `doctor --apply chromatic.update` installs with npm and leaves `bun.lock` stale (CAP-5972).

## Sub-features

- `bun-packed` runs `e2e/checkPackedCli.sh monorepo-bun`, the same checks the merge queue runs on the other fixtures: an invalid token, a first build, TurboSnap 2.0 and 1.0 builds, `trace` and `turbosnap-manifest`.
- `bun-ts-package-change` builds with TurboSnap 1.0 after a workspace that the Storybook doesn't load adds a dependency. Today it bails with `changedPackageFiles` (CAP-5027); `monorepo-yarn` with the same change traces it and captures nothing.
- `bun-doctor-update` applies `chromatic.update` with `doctor --apply` in a Bun project. Today it installs with npm and leaves `bun.lock` behind `package.json` (CAP-5972).

## How to get to it (user POV)

- A Bun user runs `bunx chromatic`, `bun run chromatic` or `npx chromatic` in a repository with `bun.lock`, usually in CI, with `--only-changed`.
- They run `npx chromatic doctor --fix` or `--apply <id>` in that repository.

## Driving it with control-chromatic

Preconditions:

- Baseline preconditions from the README. The TurboSnap journeys also need the `publish-build` preconditions (backend reachable, `CHROMATIC_PROJECT_TOKEN` for a disposable project); `bun-doctor-update` needs only the npm registry.
- Bun comes from the fixture's pin, never from whatever `bun` is on PATH: set `F` first, then `B=(npx --yes "bun@$(jq -r '.packageManager | ltrimstr("bun@")' "$F/package.json")")` and run every Bun command as `"${B[@]}" …`. The first `npx` fetch takes about 3 to 4 seconds, and later ones hit the npm cache. In orbs, `.agents/setup` also puts the same pinned version on PATH as `bun`, which is what a CLI drive that starts Bun itself would run.
- Export `DISABLE_ERROR_MONITORING=true` as for every drive.

Quick check for a fix on a small change. A fix for another ticket that is cheap to make work under Bun checks it here:

1. `BASE=$(git merge-base HEAD origin/main) && MAIN_CLI=$($S build-ref main "$BASE")`.
2. Prepare one fixture copy per CLI, because a journey commits: `F=$($S e2e-fixture monorepo-bun main | tail -1)` and `FB=$($S e2e-fixture monorepo-bun branch | tail -1)`.
3. Run the journey below that your change touches with `--cli "$MAIN_CLI"` in `$F` and without `--cli` in `$FB`, under labels ending `-main` and `-branch`, and put the two results side by side in the report. For a change the journeys below don't cover, run the matching journey from another feature file with `--cwd "$FB/packages/ui"` and say which steps follow no recipe.

Journeys:

- **Packed CLI (`bun-packed`).** `yarn build && yarn pack --out "$WORK/chromatic.tgz" && yarn clean-package restore`, then `e2e/checkPackedCli.sh monorepo-bun "$WORK/chromatic.tgz" "$WORK/packed-bun" > "$EVIDENCE/bun-packed.log" 2>&1; echo $?`. Exit code `0`, and the log ends `✅ monorepo-bun: every check passed`. It takes about 75 seconds and publishes four builds. It installs the tarball with `bun add` and runs the CLI with `bun run chromatic`, as a Bun user does.
- **TurboSnap 1.0 and a `package.json` change (`bun-ts-package-change`).** `F=$($S e2e-fixture monorepo-bun ts | tail -1) && UI="$F/packages/ui"`, then `export CHROMATIC_TURBOSNAP_DISABLE_HASHES=true` so the index picks TurboSnap 1.0, and set `A=(--build-script-name build-storybook --only-changed --skip-update-check --exit-zero-on-changes)`.
  - Baseline: `$S run bun-ts-baseline --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/bun-ts-baseline/d.json"`. Exit code `0`, `.turboSnap.bailReason` is `{"noAncestorBuild":true}`, and `.build.actualCaptureCount` is `2`.
  - Add `"dependencies": {"is-number": "7.0.0"}` to `packages/backend/package.json`, run `(cd "$F" && "${B[@]}" install)`, and `$S commit "$F" "backend adds is-number"`. `git -C "$F" show --stat HEAD` lists `bun.lock` and `packages/backend/package.json`.
  - `$S run bun-ts-package-change --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/bun-ts-package-change/d.json"`. At 18.17.0: exit code `0`, stdout `Found 2 changed files:` with `bun.lock` and `packages/backend/package.json`, stderr `Could not retrieve dependency changes from lockfiles; checking package.json`, `⚠ TurboSnap disabled due to file change` and `Found a dependency change in packages/backend/package.json`, `jq -c .turboSnap.bailReason` has `"changedPackageFiles":["packages/backend/package.json"]`, and `.build.actualCaptureCount` is `2`. Fixed, it matches the control.
  - Control: the same three steps in `F=$($S e2e-fixture monorepo-yarn ts | tail -1)`, installing with `(cd "$F" && corepack yarn install)`, under labels `yarn-ts-baseline` and `yarn-ts-package-change`. stdout has `Found 1 changed dependencies:` with `is-number`, `✔ TurboSnap enabled` and `✔ This build was skipped and will not be displayed in Chromatic.`, `.turboSnap.bailReason` is `null`, and `.build.actualCaptureCount` is `0`.
- **Doctor updates `chromatic` (`bun-doctor-update`).** Run `$S fixture`, then in `$FIXTURE` write `export default {};` to `.storybook/main.js`, `node_modules` to `.gitignore`, and `"devDependencies": {"chromatic": "18.10.0"}` to `package.json`. Set `F=$FIXTURE` and `B` as above, add `"packageManager": "bun@<pin from e2e/fixtures/monorepo-bun/package.json>"` so the project pins Bun, run `(cd "$F" && "${B[@]}" install)`, and `$S commit "$F" "bun project pins chromatic 18.10.0"`. The commit adds `bun.lock`.
  - `CI=1 $S run bun-doctor-update --cwd "$F" -- doctor --apply chromatic.update`. At 18.17.0: exit code `0`, stdout has `◆  Applied: Update chromatic to <latest> in package.json and install it`, `◇  Running npm install…` and `◆  Installed with npm`. `git -C "$F" status --short` is ` M package.json` and `?? package-lock.json`, and `grep -o '"chromatic@[0-9.]*"' "$F/bun.lock"` still names 18.10.0.
  - `(cd "$F" && "${B[@]}" install --frozen-lockfile)`. At 18.17.0: exit code `1`, with `error: lockfile had changes, but lockfile is frozen` and `chromatic changed from 18.10.0 to <latest>`. Save both outputs into the label dir. Fixed, doctor updates `bun.lock` so this passes, or refuses with a message and no `Installed` line.
  - In the monorepo, from `packages/ui` after `"${B[@]}" add --dev --exact chromatic@18.10.0` and a commit, the same `--apply` exits `1` with `■  npm install failed` and `npm error Unsupported URL Type "workspace:": workspace:*`, and the same frozen install fails.

## Gotchas

- Don't use a bare `bun`. Some images ship their own Bun (the orb base image had 1.4.4 before `.agents/setup` replaced it), and a lockfile written by another Bun version can make `--frozen-lockfile` fail for reasons that have nothing to do with the CLI.
- `CHROMATIC_TURBOSNAP_DISABLE_HASHES=true` is what makes CAP-5027 show on stdout and in `.turboSnap.bailReason`. Without it the index can pick TurboSnap 2.0 for the project, and the 1.0 lines go to `--log-file` only (see `turbosnap-only-changed.md`).
- A build in `packages/ui` builds the Storybook with `npm run build-storybook` (see `Running build command` in `--log-file`), not `bun run`. That works because npm reads the same scripts, so it doesn't change these journeys.
- Doctor doesn't know Bun: with no `package-lock.json`, `yarn.lock` or pnpm file, it treats the project as npm. Every journey that applies a fix which installs leaves a `package-lock.json`; restore with `git -C "$F" clean -fdq && git -C "$F" checkout .` and reinstall with `"${B[@]}" install --frozen-lockfile`.
- `e2e-fixture monorepo-bun` installs with `--frozen-lockfile`. After changing the fixture's dependencies in this repo, prepare a copy, install there with `"${B[@]}" install`, and copy `bun.lock` back, as `e2e/README.md` says for every fixture.
- `monorepo-bun` isn't in the `e2e-fixtures` CI matrix, so nothing in CI runs `bun-packed`. Run it yourself for any change to how the CLI installs, builds or reads lockfiles.
