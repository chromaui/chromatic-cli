# Failing one git command

A user's git can refuse one command while every other works: a git too old for an option, a CI sandbox that blocks a command, a repository setting git can't read, or a command that times out. The CLI treats some of what it reads from git as optional and others as required. When an optional read fails, the build leaves that fact out and keeps going. When a required read fails, the build stops at `Retrieving git information`. `getGitInfo()` from `chromatic/node` either resolves without the fact or rejects. `run --fail-git` makes exactly the git calls you name fail in one drive and passes every other call to the real git, so two CLIs can be compared on what each does with that failure.

## Sub-features

- `fail-git-optional` is a publish whose clone-depth read (`git rev-parse --is-shallow-repository`) fails. It keeps going and publishes a build, with exit `0`.
- `fail-git-required` is a publish whose commit read (`git log -n 1 …`) fails. It stops at `Retrieving git information` with exit `255` and `exitCodeKey` `UNKNOWN_ERROR`, and publishes nothing.
- `fail-git-node` is `getGitInfo()` with one read failing. When the uncommitted hash's `git diff --name-only` fails, it resolves with `uncommittedHash` `''` and logs `Failed to retrieve uncommitted files hash` at `warn`. When the clone-depth read fails, it rejects with ``Failed to detect clone depth with `git rev-parse --is-shallow-repository` ``, because `GitInfo.cloneDepth` stays required until the next major release.

## How to get to it (user POV)

- A user never chooses this. It happens when their git or checkout refuses a command. They see the build carry on, or stop at `Retrieving git information`, in the terminal or in CI. The Visual Tests addon sees `getGitInfo()` resolve or reject.

## Driving it with control-chromatic

Preconditions:

- `$S setup` has run and `$S doctor` passes. The publishes also need the `publish-build` preconditions: backend reachable, token from `CHROMATIC_PROJECT_TOKEN`, disposable project. `fail-git-optional` publishes one build per CLI. `fail-git-required` and `fail-git-node` publish nothing.
- Build the other CLI: `MAIN_CLI=$($S build-ref main "$(git merge-base HEAD origin/main)")`, and check its exit status. Its `node.cjs` sits beside it, so `--git-info` with `--cli "$MAIN_CLI"` drives the merge base too. Then run `declare -A CL=([main]="$MAIN_CLI" [branch]="$CLI")`.

- **Fail one command.** `$S run <label> --fail-git '<argv prefix>' [--fail-git-exit N] [--fail-git-stderr TEXT] [other run options] -- <cli args>` puts `scripts/git-fail/git` first on `PATH`.
  - **What matches.** The prefix's words are compared, whole, with the start of the git command, after git's own options such as `-c name=value`, `-C dir` and `--no-pager`. So `diff --name-only` matches `git -c core.quotePath=false -c diff.relative=false diff --name-only --diff-filter=d --cached`, but `rev-parse --is-shallow` matches nothing. The words are split on spaces, so end the prefix before an argument that holds one: `log -n 1` matches `git --no-pager log -n 1 '--format=%H ## %ct ## %ae ## %an'`. The helper refuses, with exit `2` and before the drive starts, a prefix that spans lines or starts with an option, such as `--` taken as the value of a bare `--fail-git`.
  - **What a matching call does.** It exits `N`, a decimal from `1` to `255` (default `128`, git's exit code for a fatal error), and writes `TEXT` (default `fatal: control-chromatic run --fail-git failed this call`) to stderr. Every other call runs the git your shell would run, with the same arguments and stdin.
  - **What the output shows.** It ends with `-- fail-git: failed <n> git call(s) starting with '<prefix>' with exit N` and the first five failed calls. `$EVIDENCE/<label>/git-failed.txt` lists every failed call, and `command.txt` records the prefix, `N` and `TEXT`, quoted as `printf %q` does. Its command line starts with `node` and would run the real git, so rerun a drive with `$S run` and those `--fail-git` options, not by pasting that line.
  - **When nothing matches.** The output ends with `-- fail-git: NEVER FIRED …` instead, and the helper exits `3`, because the drive proved nothing.
  - **Other run options.** It works with `--git-info`, `--node` and `--action`. With `--record-git`, the recorder runs the failing git, so `git.jsonl` holds the failed calls along with the rest.
- **Find the command to fail.** Run the drive once with `--record-git` and no `--fail-git`, then `jq -c .argv "$EVIDENCE/<label>/git.jsonl"` lists every git call in order, with its arguments.
- **A fresh fixture per side.** Before each publish, run `$S fixture > /dev/null && git -C "$FIXTURE" checkout -q -b "vcc-$RUN_ID-<label>"`. Each side then gets its own commit on a branch no other run shares, so neither build becomes the other's parent or a rebuild of its commit.
- **An optional read fails (`fail-git-optional`).** `for side in main branch; do $S fixture > /dev/null && git -C "$FIXTURE" checkout -q -b "vcc-$RUN_ID-depth-$side" && mkdir -p "$EVIDENCE/fail-depth-$side" && $S run "fail-depth-$side" --cli "${CL[$side]}" --cwd "$FIXTURE" --fail-git 'rev-parse --is-shallow-repository' -- --storybook-build-dir "$SB_DIR" --exit-zero-on-changes --skip-update-check --diagnostics-file "$EVIDENCE/fail-depth-$side/d.json"; done`. Each side: exit `0`, `Build <N> initialized`, `-- fail-git: failed 1 git call(s)`, and `jq -r .exitCodeKey` on its `d.json` is `OK`.
- **A required read fails (`fail-git-required`).** The same loop with labels `fail-commit-<side>` and `--fail-git 'log -n 1'`. Each side: exit `255`. stdout shows `Retrieving git information failed` with `→ Command failed with exit code 128: git --no-pager log -n 1 '--format=%H ## %ct ## %ae ## %an'`. stderr has `✖ Failed to retrieve git information`. `exitCodeKey` is `UNKNOWN_ERROR`, and nothing is published. The CLI reads git's stderr for some messages. With `--fail-git-stderr 'fatal: your current branch does not have any commits yet'`, the arrow line names the command with `✖ Unable to execute command:` and adds `Chromatic requires your Git repository to have at least one commit.`
- **`getGitInfo()` (`fail-git-node`).** `$S fixture > /dev/null`, then `for side in main branch; do $S run "fail-hash-$side" --git-info --cli "${CL[$side]}" --cwd "$FIXTURE" --fail-git 'diff --name-only'; $S run "fail-gidepth-$side" --git-info --cli "${CL[$side]}" --cwd "$FIXTURE" --fail-git 'rev-parse --is-shallow-repository'; done`.
  - `fail-hash-<side>`: exit `0`, two failed calls, and `jq -c '{u: .result.uncommittedHash, warn: [.log[] | select(.level == "warn") | .message]}' "$EVIDENCE/fail-hash-<side>/git-info.json"` shows `"u":""` with one `Failed to retrieve uncommitted files hash` line.
  - `fail-gidepth-<side>`: exit `1`, `getGitInfo() rejected with Error: Failed to detect clone depth with `git rev-parse --is-shallow-repository``.
- **Compare the sides.** Each journey's two drives must agree, unless the change is meant to alter what that failure does. A CLI that loses an optional read's failure handling fails the build there instead: with the depth read's handling removed, `fail-git-optional` exits `255` at `Retrieving git information`, and with the hash's handling removed, `fail-hash` rejects with `ExecaError: Command failed with exit code 128: git -c 'core.quotePath=false' -c 'diff.relative=false' diff --name-only …`.

## Gotchas

- Check `git-failed.txt` after each drive. A prefix that is too short fails more than you meant: `log -n 1` also fails `git log -n 1 --skip=1 --format=%H`, which checks for a previous commit, and `rev-parse` alone fails every `rev-parse`.
- The text in `--fail-git-stderr` can change what the CLI prints, because some messages match git's stderr. Keep the default unless the case is about a specific git message.
- The shim catches only the git calls that find `git` on `PATH`. A call by absolute path would bypass it. The CLI doesn't make any today.
