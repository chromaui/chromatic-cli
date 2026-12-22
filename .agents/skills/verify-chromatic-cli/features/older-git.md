# The CLI on an older git

Users run the CLI with whatever git their CI image or machine has, sometimes one that is years old. A git command or option the CLI relies on may not exist there. Git then rejects the call, and the CLI loses what it read with it, such as the changed files TurboSnap traces. The build often still passes, but it captures more than it should. `git-version` builds a git release from its source tarball, so a drive can run with that git first on `PATH`, next to a drive with the orb's own git.

## Sub-features

- `old-git-turbosnap` is a TurboSnap 1.0 build in the `monorepo-npm` fixture, run on an older git and on current git. One story change is committed, one edit is staged and one is unstaged. Each build reports `.git.version`, `.git.uncommittedHash`, `.git.changedFiles` and its capture counts. On a supported git, the older git's build matches current git's.
- `old-git-1925` is the first example, a fix for git older than 2.28. Before the fix, 19.0.2 on git 2.15.0 printed `error: invalid option: --no-relative` and reported no hash and no changed files. TurboSnap bailed with `gitCommandFailed` and captured 2 of 2 stories. With the fix, on git 2.15.0 and on current git, the build lists the same 3 changed files and hash, captures 1 and copies 1.

## How to get to it (user POV)

- A user runs `npx chromatic --only-changed` in a CI image or on a machine whose git is older than the one the CLI was tested with. They see the same command and flags as anyone else. Only the result differs, such as TurboSnap capturing every story, with `Failed to retrieve uncommitted files hash` or `TurboSnap disabled due to missing git history` in the output.

## Driving it with control-chromatic

Preconditions:

- `$S setup` has run, and the `publish-build` preconditions hold: backend reachable, token from `CHROMATIC_PROJECT_TOKEN`, disposable project. `old-git-turbosnap` publishes one baseline and one build per drive.
- A C compiler, `make`, Perl, zlib's headers and `curl`. The orb has them.

- **Build an older git.** `OLD_GIT=$($S git-version 2.15.0) || echo 'git-version failed' >&2` downloads `git-2.15.0.tar.gz` from kernel.org, builds it into `$WORK/git-2.15.0` (about 30 seconds on 4 cores) and prints its `bin` directory, the only line it writes to stdout. On a failure, such as a version kernel.org doesn't have, it prints nothing on stdout and exits `2`, so don't drive until the assignment succeeded. It takes a release number `major.minor.patch`, such as `2.0.0`, not `2.0` or a release candidate. A second call in the same run reuses a finished build and builds again over one that stopped part way, and `cleanup` removes it. A download that stalls for a minute fails. The build uses `NO_RUST=1` and leaves out translations, the Tk GUI and HTTPS remotes, so a drive can't fetch over `https://`. Drive with the older git with `PATH="$OLD_GIT:$PATH" $S run …`; `.git.version` in the drive's `--diagnostics-file` confirms which git the CLI ran.
- **The CLIs.** Use `MAIN_CLI=$($S build-ref main "$(git merge-base HEAD origin/main)")` and `$CLI` for a change on this branch. For a ref whose `package.json` or `yarn.lock` differs from this checkout, `build-ref` refuses; use `install-published` with a release or that PR's canary instead.
- **The fixture and its baseline.** Run `F=$($S e2e-fixture monorepo-npm | tail -1) && UI="$F/packages/ui"`, then set `A=(--build-script-name build-storybook --only-changed --trace-changed --exit-zero-on-changes --skip-update-check)`. Publish the baseline with current git: `mkdir -p "$EVIDENCE/old-git-baseline" && env -u CI CHROMATIC_TURBOSNAP_DISABLE_HASHES=true $S run old-git-baseline --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/old-git-baseline/d.json"`. Exit code `0`. `CHROMATIC_TURBOSNAP_DISABLE_HASHES=true` makes every build in this file use TurboSnap 1.0, which traces the changed files git lists.
- **The change.** `sed -i 's/text="New"/text="Fresh"/' "$UI/src/Button.tsx" && $S commit "$F" "Button badge says Fresh"`. Then stage one edit and leave another unstaged: `echo '// staged edit' >> "$F/packages/backend/src/index.ts" && git -C "$F" add packages/backend/src/index.ts && echo '// unstaged edit' >> "$F/packages/shared/src/index.ts"`.
- **One sibling commit per drive.** Every drive needs its own commit on top of the baseline. A second build of one commit is a rebuild, and a build on top of another drive's commit takes that build as its baseline. So each drive gets a commit with the same tree and the same parent, on its own branch, keeping the staged and unstaged edits:

  ```bash
  sibling() { $S branch "$F" "$1" "$(git -C "$F" -c user.name=verify -c user.email=verify@example.invalid commit-tree 'HEAD^{tree}' -p HEAD~1 -m "$1")"; }
  drive() { local label=$1 cli=$2 path=$3
    sibling "$label" > /dev/null && mkdir -p "$EVIDENCE/$label" \
      && env -u CI CHROMATIC_TURBOSNAP_DISABLE_HASHES=true PATH="$path" $S run "$label" --cli "$cli" --cwd "$UI" -- "${A[@]}" \
        --diagnostics-file "$EVIDENCE/$label/d.json" --log-file "$EVIDENCE/$label/chromatic.log"; }
  show() { jq -c '{git: .git.version, hash: .git.uncommittedHash, changed: .git.changedFiles, bail: .turboSnap.bailReason,
    captured: .build.actualCaptureCount, inherited: .build.inheritedCaptureCount, exitCodeKey}' "$EVIDENCE/$1/d.json"; }
  ```
- **Compare (`old-git-turbosnap`).** `drive old-git-main "$MAIN_CLI" "$OLD_GIT:$PATH"`, `drive old-git-branch "$CLI" "$OLD_GIT:$PATH"`, and the control `drive old-git-control "$CLI" "$PATH"`. Then run `show` on each. Every drive exits `0`. On a git the CLI supports, the older git's line matches current git's in `hash`, `changed`, `bail`, `captured` and `inherited`, and only `git` differs. stdout shows `Found 3 changed files:` with the three paths. A drive whose line has `"changed":null` and `"bail":{"invalidChangedFiles":true,"bailSubreason":"gitCommandFailed"}` lost git's answer: `chromatic.log` names the call git rejected.
- **The first example (`old-git-1925`).** The fix for git older than 2.28 replaced `--no-relative` with `-c diff.relative=false`. Install the last release without it and the fix's canary: `BEFORE=$($S install-published before 19.0.2 | tail -1) && AFTER=$($S install-published after 19.0.4--canary.1925.50353405255.0 | tail -1)`. Then run `drive old-git-before "$BEFORE" "$OLD_GIT:$PATH"`, `drive old-git-after "$AFTER" "$OLD_GIT:$PATH"` and `drive old-git-current "$AFTER" "$PATH"`, and `show` each.
  - `old-git-before`: stderr has `error: invalid option: --no-relative` and `⚠ TurboSnap disabled due to missing git history`. `show` prints `"git":"2.15.0","hash":null,"changed":null,"bail":{"invalidChangedFiles":true,"bailSubreason":"gitCommandFailed"},"captured":2,"inherited":0`.
  - `old-git-after` and `old-git-current`: both print `"changed":["packages/backend/src/index.ts","packages/shared/src/index.ts","packages/ui/src/Button.tsx"]`, the same `hash`, `"bail":null,"captured":1,"inherited":1`. `git` is `2.15.0` and the orb's version.

## Gotchas

- Git before 2.15 doesn't know `git rev-parse --is-shallow-repository`. It prints the option back and exits `0`, so the CLI reads the clone depth as `full` and nothing fails: git 2.0.0's `getGitInfo()` resolves with `cloneDepth` `full`, and its publish exits `0`. That is a different case from `fail-git.md`'s depth read, which exits non-zero.
- `PATH="$OLD_GIT:$PATH"` reaches every git the drive starts, including the ones npm and the Storybook build run. Put the older git only on the drives you compare, and keep the baseline and the fixture setup on current git.
- `git-version` builds from source each run because `cleanup` removes `$WORK`. Run the drives that need one version under one `RUN_ID`.
