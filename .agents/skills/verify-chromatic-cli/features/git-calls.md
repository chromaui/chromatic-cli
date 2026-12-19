# Git calls across entry points

Every way a user publishes a build runs git to learn the branch, the commit, the baseline builds and what changed since them: the `chromatic` binary, `run()` from `chromatic/node` as the Visual Tests addon calls it, and the GitHub Action. A change to how the CLI runs git must leave each entry point running the same git commands, with the same arguments, in the same directories, and capturing the same stories. These journeys publish paired real builds with two CLIs, usually the merge base and the branch, on one fixture copy, record every git call each drive makes, and compare the two sides.

## Sub-features

- `git-record` records every git call a drive makes, the Storybook build's included, with its arguments and working directory (`$S run --record-git`, which writes `git.jsonl`).
- `git-pair` gives each CLI its own sibling branch and baseline build in one fixture copy, so both CLIs build the same change on the same history and neither takes the other's build as its parent.
- `git-ts-v1` is TurboSnap 1.0 on a change to a workspace package, traced to the one story that imports it.
- `git-ts-v2-fallback` is TurboSnap 2.0 bailing with `NO_ANCESTOR_HASHES` after a 1.0 build and falling back to 1.0.
- `git-node-cwd` is `run()` started from `packages/ui` with `options.cwd` naming another repository and `options.gitTimeout` `null`.
- `git-action` is the Action on a push, with `workingDir=packages/ui`.
- `git-lockfile-fallback` is TurboSnap 1.0 failing to parse a changed `package-lock.json`, reading both versions of the package files with `git show`, and bailing to a full build.

## How to get to it (user POV)

- Run `npx chromatic` in a monorepo package with TurboSnap, on by default or with `--only-changed`.
- In Storybook with the Visual Tests addon, run a build from its panel. The addon calls `run()` from the Storybook's directory and can pass `options.cwd` and `options.gitTimeout`.
- Add a workflow step `uses: chromaui/action@latest` with `workingDir` set to the Storybook's package.

## Driving it with control-chromatic

Preconditions:

- Everything in `publish-build` preconditions: backend reachable, token from `CHROMATIC_PROJECT_TOKEN`, disposable project. The journeys publish 12 builds.
- `$S doctor` passes, so `dist/` and `action/register.cjs` match this checkout. Build the other CLI: `MAIN_CLI=$($S build-ref main "$(git merge-base HEAD origin/main)")`, and check its exit status. Its Action and `node.cjs` sit beside it, so `--action` and `--node` with `--cli "$MAIN_CLI"` drive the merge base too.
- Run every command from the repo root, in one shell, in the order below: the 2.0 fallback needs the 1.0 builds before it.

- **Record git calls.** Add `--record-git` to any `$S run`. The helper puts `scripts/git-record/git` first on `PATH`, which appends `{"cwd": …, "argv": […]}` for each call to `$EVIDENCE/<label>/git.jsonl` and then runs the git your shell would run, with the same arguments and stdin, so the CLI gets git's own output and exit code. The output ends with `-- git calls: <n> recorded in …/git.jsonl`, and `command.txt` says `(git calls recorded in git.jsonl)`. A git you put first on `PATH`, such as the one that never answers in `node-api.md`, still runs, and its calls are recorded.
- **Pair the CLIs.** Prepare a copy and give it a second commit, which the Action needs: `F=$($S e2e-fixture monorepo-npm git | tail -1) && UI="$F/packages/ui" && echo '# my-app' > "$F/README.md" && $S commit "$F" "Second commit"`. Make one sibling branch per CLI from that commit, and name each side's branch and CLI: `declare -A BR CL=([main]="$MAIN_CLI" [branch]="$CLI") && BR[main]=$($S branch "$F" main) && BR[branch]=$($S branch "$F" branch)`. `$S branch` names them after the copy's own branch, so no other copy that publishes to the project shares them. Set the drive's arguments, a helper that commits the same change on one side, and a helper that prints a drive's git calls without what always differs between the sides (the copy's path, which becomes `F`, branch names and SHAs), sorted, because the CLI runs some git calls in parallel, and a helper that prints a drive's outcome from its diagnostics:

  ```bash
  A=(--build-script-name build-storybook --only-changed --skip-update-check --exit-zero-on-changes)
  on() { git -C "$F" checkout -q "${BR[$1]}" && echo "$2" >> "$F/packages/shared/src/index.ts" && $S commit "$F" "$2" > /dev/null; }
  G() { jq -c --arg f "$F" '{cwd: (.cwd | split($f) | join("F")),
    argv: [.argv[] | split($f) | join("F") | gsub("vcc-[A-Za-z0-9._-]+"; "BRANCH") | gsub("\\b[0-9a-f]{7,40}\\b"; "SHA")]}' \
    "$EVIDENCE/$1/git.jsonl" | sort; }
  O() { jq -c '{exitCode, exitCodeKey, captured: .build.actualCaptureCount, inherited: .build.inheritedCaptureCount, turboSnapOutcome, bail: .turboSnap.bailReason}' "$EVIDENCE/$1/d.json"; }
  ```

  Then publish a baseline on each side: `for s in main branch; do git -C "$F" checkout -q "${BR[$s]}" && mkdir -p "$EVIDENCE/git-baseline-$s" && $S run "git-baseline-$s" --cli "${CL[$s]}" --record-git --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/git-baseline-$s/d.json"; done`. Both exit `0`. The main side has no ancestor and captures both stories. The branch side finds the main side's build on the same commit as its parent and copies both stories. So the baselines differ in their outcome and in a few git calls, such as the ancestor lookups; don't compare them.
- **Compare a journey.** Each drive takes about 30 seconds. For each journey below, with `<j>` its label: `diff <(G <j>-main) <(G <j>-branch) && echo SAME-GIT`, `diff <(O <j>-main) <(O <j>-branch) && echo SAME-OUTCOME`, and `cat "$EVIDENCE"/<j>-{main,branch}/exit_code`. A line that `diff` prints is a git call one CLI made and the other didn't, or made with other arguments or in another directory. Explain every one before you call the change safe.
- **TurboSnap 1.0** (`git-ts-v1`). `for s in main branch; do on $s 'export const v1 = 1;' && mkdir -p "$EVIDENCE/git-ts-v1-$s" && CHROMATIC_TURBOSNAP_DISABLE_HASHES=true $S run "git-ts-v1-$s" --cli "${CL[$s]}" --record-git --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/git-ts-v1-$s/d.json" --log-file "$EVIDENCE/git-ts-v1-$s/chromatic.log"; done`. Each side: exit `0`, `turboSnapOutcome` `{"mechanism":"v1","bailed":false}`, `captured` `1` and `inherited` `1`, and every call in `git.jsonl` runs in `$UI`.
- **TurboSnap 2.0 fallback** (`git-ts-v2-fallback`). The same loop without `CHROMATIC_TURBOSNAP_DISABLE_HASHES`: `for s in main branch; do on $s 'export const v2 = 2;' && mkdir -p "$EVIDENCE/git-ts-v2-fallback-$s" && $S run "git-ts-v2-fallback-$s" --cli "${CL[$s]}" --record-git --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/git-ts-v2-fallback-$s/d.json" --log-file "$EVIDENCE/git-ts-v2-fallback-$s/chromatic.log"; done`. The 1.0 builds before it uploaded no 2.0 hashes, so each side has `turboSnapOutcome` `{"mechanism":"v2","bailed":true,"bailReason":"NO_ANCESTOR_HASHES"}`, stderr `⚠ TurboSnap 2.0 disabled`, and `captured` `2`: after a 2.0 bail, a 1.0 trace that reaches a story captures everything. This build uploads 2.0 hashes, so the journeys after it run on TurboSnap 2.0 and each capture `1` and inherit `1`.
- **`run()` with another `options.cwd`** (`git-node-cwd`). Make the other repository with `$S fixture`, which prints `$FIXTURE`. Then:

  ```bash
  for s in main branch; do
    on $s 'export const v3 = 3;' && mkdir -p "$EVIDENCE/git-node-cwd-$s"
    flags=$(jq -nc --arg d "$EVIDENCE/git-node-cwd-$s/d.json" '{interactive: false, buildScriptName: "build-storybook", onlyChanged: true, skipUpdateCheck: true, exitZeroOnChanges: true, diagnosticsFile: $d}')
    options=$(jq -nc --arg cwd "$FIXTURE" '{cwd: $cwd, gitTimeout: null}')
    $S run "git-node-cwd-$s" --node --cli "${CL[$s]}" --record-git --cwd "$UI" -- "flags=$flags" "options=$options"
  done
  ```

  Each side: `-- node API: run() returned code 0`, `turboSnapOutcome` `{"mechanism":"v2","bailed":false}`, `jq -c '.options | {cwd, gitTimeout}'` on its `d.json` is `{"cwd":"<$FIXTURE>","gitTimeout":null}`, and `jq -r .cwd "$EVIDENCE/git-node-cwd-$s/git.jsonl" | sort -u` lists only `$F` and `$UI`, never `$FIXTURE`. A side that runs git in `$FIXTURE` reads another repository than the one it builds.
- **The Action** (`git-action`). `for s in main branch; do on $s 'export const v4 = 4;' && mkdir -p "$EVIDENCE/git-action-$s" && $S run "git-action-$s" --action --cli "${CL[$s]}" --record-git --cwd "$F" -- workingDir=packages/ui buildScriptName=build-storybook skipUpdateCheck=true "diagnosticsFile=$EVIDENCE/git-action-$s/d.json"; done`. Each side: exit `0`, no `::error::` line, and `outputs.json` `code` `"0"`. Also compare `diff <(jq -S 'del(.url, .buildUrl, .storybookUrl)' "$EVIDENCE/git-action-main/outputs.json") <(jq -S 'del(.url, .buildUrl, .storybookUrl)' "$EVIDENCE/git-action-branch/outputs.json")`.
- **Unparseable lockfile** (`git-lockfile-fallback`). Prepend a line to `package-lock.json` on each side, which breaks parsing without changing what's installed:

  ```bash
  for s in main branch; do
    git -C "$F" checkout -q "${BR[$s]}"
    { printf 'MY_LOCKFILE_MARKER\n'; cat "$F/package-lock.json"; } > "$WORK/pl" && mv "$WORK/pl" "$F/package-lock.json" && $S commit "$F" "unparseable lockfile" > /dev/null
    mkdir -p "$EVIDENCE/git-lockfile-fallback-$s"
    CHROMATIC_TURBOSNAP_DISABLE_HASHES=true $S run "git-lockfile-fallback-$s" --cli "${CL[$s]}" --record-git --cwd "$UI" -- "${A[@]}" --diagnostics-file "$EVIDENCE/git-lockfile-fallback-$s/d.json" --log-file "$EVIDENCE/git-lockfile-fallback-$s/chromatic.log"
  done
  ```

  Each side: exit `0`, stderr `⚠ TurboSnap disabled due to file change` and `Found a package file change in package-lock.json`, `turboSnapOutcome` `{"mechanism":"v1","bailed":true}`, `bail` with `changedPackageFiles` `["package-lock.json"]` and `bailSubreason` `lockfileParseFailed`, `captured` `2`, and `git.jsonl` has `git show <sha>:package-lock.json` and `git show HEAD:package-lock.json` (`G` prints them as `SHA:package-lock.json` and `HEAD:package-lock.json`).
- **Restore.** `$S cleanup` removes the copy, its branches and both bundles, and scrubs the evidence. The 12 builds stay on the project.

## Gotchas

- Run the CLIs one after another, never in parallel. Each side's parent build is the last one on its own branch, and two drives at once would also share the fixture's checkout.
- Every side's change must be a new commit. A rerun on the same commit is a rebuild: TurboSnap 1.0 turns off, or the build is skipped when the last one passed.
- The sides differ in branch names and SHAs in every run, and in nothing else that `G` keeps. When `diff` shows another difference, check whether it comes from the two runs' builds before calling it the change: the first TurboSnap journey on each side can compare against an older baseline when its parent build was skipped (see `.git.baselineCommits` in `d.json`).
- `git.jsonl` counts every git call from the drive's process tree, the Storybook build's included. A git call `G` shows on only one side but whose `cwd` or arguments point at the Storybook build is not the CLI's.
- `G` leaves the order out, since the CLI runs some git calls in parallel. To see the order, read `git.jsonl` itself.
- The branch side's baseline copies its snapshots from the main side's build, which is on the same commit. That is expected, and it doesn't change later journeys: from the first commit after the baselines, each side's parent is its own build.
- `--record-git` needs `jq`, which the helper already needs, and runs it once per git call. These builds make about 30.
