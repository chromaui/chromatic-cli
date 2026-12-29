# Update check

Alongside every main-command build, the CLI asks the project's package manager for its `registry` setting, then asks that registry for the latest `chromatic` release and warns when a new major is out. A custom registry logs `Using custom npm registry: <url>`. When the package manager fails or takes longer than 10 seconds, the check falls back to `https://registry.npmjs.org/` and stops the package manager. Doctor and init use the same lookup for their installed-version line.

## Sub-features

- `upd-registry-<pm>` logs the custom registry the package manager returns, for npm, pnpm, Yarn 1 and Bun (asked through npm). Yarn 4 has no `registry` setting, so it falls back to the public registry and logs nothing.
- `upd-blocked` gives up on a package manager that doesn't answer within 10 seconds, uses the public registry, and leaves no package-manager process behind.
- `upd-skip` prints `Skipping update check` with `--skip-update-check` and never asks the package manager.
- `upd-outdated` warns when the CLI is a whole major behind the registry's `latest`. The CLI says `Run npx chromatic@latest doctor --fix to upgrade.`; the GitHub Action, which runs the CLI it bundles, says `Update chromaui/action to v<major> in your workflow to upgrade.` instead. The Action's `skipUpdateCheck=true` input skips it.

## How to get to it (user POV)

- Run `npx chromatic` in a project. `npx chromatic doctor` and `npx chromatic init` use the same lookup for the installed-version line; see [Doctor](./doctor.md) and [Init](./init.md).
- Set a registry in `.npmrc` (`registry=<url>`), or in `.yarnrc` (`registry "<url>"`) for Yarn 1, which ignores the one in `.npmrc`.

## Driving it with control-chromatic

Preconditions:

- `$S doctor` exits 0. No token or backend: every drive uses `-t fake-token`, and `CHROMATIC_INDEX_URL=http://127.0.0.1:9` is exported, so the build stops at authentication with exit `201` while the update check runs to the end beside it.
- To compare against `main`, build it with `MAIN_CLI=$($S build-ref main "$(git merge-base HEAD origin/main)")`, or, when the branch changes `package.json` or `yarn.lock`, use the last release from `install-published`.

Journeys:

- **Registry per package manager.** Make one git repository per package manager under `$WORK`, each with a `package.json` and `registry=https://registry.npmjs.org/custom-verifier/` in `.npmrc`: npm with a `package-lock.json`, pnpm with a `pnpm-lock.yaml`, Yarn 1 with a v1 `yarn.lock` and the same registry in `.yarnrc`, Yarn 4 with an exact `"packageManager": "yarn@4.18.0"` (Corepack rejects a range such as `4.x`, which would only test the fallback) and a v8 `yarn.lock`, where `yarn --version` prints `4.18.0`, Bun with a `bun.lock`, and one with no lockfile. Commit each. Run `$S run upd-registry-<pm> --cwd <dir> -- --debug -t fake-token --storybook-build-dir "$SB_DIR"` on both CLIs; without a build directory or a `build-storybook` script, preflight exits `254` before the update check starts. Each exits `201`. stdout has `Using custom npm registry: https://registry.npmjs.org/custom-verifier/`, and stderr has `Could not retrieve package info from registry` for the 404 on that path, for npm, pnpm, Yarn 1, Bun and no lockfile. Yarn 4 has neither line, and `NODE_DEBUG=net` on the drive shows a connection to `registry.npmjs.org`. Because that fallback looks the same whether or not Yarn ran, drive Yarn 4 with a logging wrapper first on `PATH`: `mkdir -p "$WORK/yarn-log" && printf '#!/bin/sh\necho "yarn $*" >> "$WORK/yarn-calls.txt"\nexec %s "$@"\n' "$(command -v yarn)" > "$WORK/yarn-log/yarn" && chmod +x "$WORK/yarn-log/yarn"`, then run `: > "$WORK/yarn-calls.txt"` right before each drive and prefix the drive with `PATH="$WORK/yarn-log:$PATH"`. `$WORK/yarn-calls.txt` has `yarn config get registry` after the branch's drive. npm, Yarn 1 and Yarn 4 print the same lines on both CLIs. For pnpm, Bun and no lockfile, a CLI from before CAP-6226 asks Yarn whenever `yarn` is on `PATH` and then prints no custom-registry line, so compare those three with `yarn` off `PATH`.
- **Blocked package manager.** In the npm repository, `mkfifo "$WORK/blocked-npmrc"` and prefix the registry drive above (same arguments) with `npm_config_userconfig=$WORK/blocked-npmrc`, so npm blocks reading its config. Time it: the branch exits `201` in about 11 seconds, with no `npm` process left afterwards (`ps -eo pid,args | grep '[n]pm config get'` prints nothing). A CLI without the timeout waits until something writes to the FIFO. Remove the FIFO afterwards.
- **Skipped.** Repeat the blocked drive adding `--skip-update-check` (label `upd-skip`). It prints `Skipping update check` and exits `201` without waiting.
- **A major behind** (`upd-outdated`). Serve a fake registry that answers every GET with a newer major, in the background (in an orb, with `amp orb service start fake-registry --port 4873 --command '<this command>'`): `python3 -c 'import http.server as h,json;b=json.dumps({"name":"chromatic","dist-tags":{"latest":"20.0.0"},"time":{"20.0.0":"2026-12-20T00:00:00.000Z"}}).encode();H=type("H",(h.BaseHTTPRequestHandler,),{"do_GET":lambda s:(s.send_response(200),s.send_header("Content-Type","application/json"),s.end_headers(),s.wfile.write(b))});h.HTTPServer(("127.0.0.1",4873),H).serve_forever()'`. Pick a `latest` whose major is above `package.json`'s. Prepare `F=$($S e2e-fixture react-vite | tail -1)` first, since its install needs the real registry, then `echo 'registry=http://127.0.0.1:4873/' >> "$F/.npmrc"`, `echo '# my-app' > "$F/README.md"` and `$S commit "$F" "Second commit"` (the Action needs two commits). Run three drives, each on both CLIs:
  - `$S run outdated-action --action --cwd "$F" -- projectToken=fake-token "storybookBuildDir=$SB_DIR"`. Exit `201`. stdout has `Using custom npm registry: http://127.0.0.1:4873/`, and stderr has, after the timestamp, `⚠ Using outdated GitHub Action`, `You are using an outdated version of the Chromatic GitHub Action (v<package.json version>).`, `A new major version is available (v20.0.0).` and `Update chromaui/action to v20 in your workflow to upgrade.` A CLI from before CAP-6065 prints the CLI's four lines below instead.
  - `$S run outdated-cli --cwd "$F" -- -t fake-token --storybook-build-dir "$SB_DIR"`. Exit `201`. stderr has `⚠ Using outdated package`, `You are using an outdated version of the Chromatic CLI (v<package.json version>).`, `A new major version is available (v20.0.0).` and `Run npx chromatic@latest doctor --fix to upgrade.`
  - `$S run outdated-action-skip --action --cwd "$F" -- projectToken=fake-token "storybookBuildDir=$SB_DIR" skipUpdateCheck=true`. Exit `201`. stdout has `Skipping update check`, and neither stream has `Using outdated` or `Using custom npm registry`.

  Stop the registry afterwards (`amp orb service stop fake-registry` in an orb).
- **Doctor (shared lookup).** In the npm repository, install `chromatic` from the public registry (`npm install -D chromatic@<version> --registry https://registry.npmjs.org/`), copy `e2e/fixtures/react-vite/.storybook` in, add `"scripts": {"build-storybook": "storybook build"}` to its `package.json`, commit with `$S commit`, then run `env -u CHROMATIC_PROJECT_TOKEN $S run upd-doctor --cwd <dir> -- doctor` on both CLIs. Both exit `0` with the same stdout, including the custom registry's 404 in the installed-version line.

## Gotchas

- The lookup reads the package manager's `registry` setting, not every place it can be configured: Yarn 1 reads `.yarnrc`, and Yarn 2 and later have no such setting.
- A `packageManager` field naming a package manager that isn't installed makes the lookup fail and use the public registry, or, through a Corepack shim, download that package manager first.
- The orb's `pnpm` may be a Corepack shim that fetches pnpm through the registry in `.npmrc`; with a fake registry it fails. Use a standalone pnpm (`npm i --prefix <dir> pnpm@10`) on `PATH`.
