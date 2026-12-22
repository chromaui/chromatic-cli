# Patch build workspace

`chromatic --patch-build <head>...<base>` checks out the merge base of the two branches, installs dependencies there, runs the build, then returns to the branch or commit it started on and installs again. Afterwards the user's checkout must be where it was: the same `HEAD`, no lockfile the installs wrote that git would show as untracked, and every untracked or ignored file the user had still there. The restore runs even when the build fails, so every journey here runs offline: with a closed index URL the build stops at authentication (exit `201`) after the workspace step, and the restore still prints `Restored your workspace`.

## Sub-features

- `pb-no-lockfile` leaves no lockfile behind in a project that commits none.
- `pb-committed-lockfile` leaves a committed lockfile as it was committed.
- `pb-head-lockfile` returns to a branch that commits a lockfile the merge base lacks.
- `pb-ignore-change` keeps a lockfile the user has that the branch ignores and the merge base doesn't.
- `pb-user-untracked` keeps the user's own untracked lockfile and other files.
- `pb-yarn` and `pb-workspace` leave no lockfile behind for Yarn 1 and for npm workspaces run from a package.
- `pb-dirty` refuses to start with untracked files git shows (exit `101`).

## How to get to it (user POV)

- Run `npx chromatic --patch-build <head>...<base>` in a git checkout, usually on the head branch.

## Driving it with control-chromatic

Preconditions:

- `$S doctor` exits 0, and `$WORK` is outside this checkout (the default under `/tmp`).
- `export CHROMATIC_INDEX_URL=http://127.0.0.1:9`, so nothing leaves the machine.
- Each journey starts from a fresh fixture on branch `common` with a commit on `patch-head`: `$S fixture > /dev/null && F=$FIXTURE && git -C "$F" branch -m common && git -C "$F" checkout -q -b patch-head`, then the journey's edits, committed with `$S commit "$F" <message>`.
- Each drive is `$S run <label> --cwd "$F" -- -t chpt_0000000000000000 --skip-update-check --patch-build patch-head...common`. Record `git -C "$F" status --short --ignored` and `git -C "$F" rev-parse --abbrev-ref HEAD` before and after it.

- **No lockfile.** Write `a.txt`, commit, drive as `pb-no-lockfile`. Exit `201`, stdout has `Restored your workspace`, `HEAD` is `patch-head` and `git status --short` is empty. 19.0.3 and earlier leave `?? package-lock.json`.
- **Committed lockfile.** Before branching, on `common`, run `(cd "$F" && npm install --package-lock-only)` and commit; then on `patch-head` write `a.txt` and commit. Drive as `pb-committed-lockfile`. Status is empty and `package-lock.json` matches `git -C "$F" show HEAD:package-lock.json`.
- **Lockfile only on the branch.** On `patch-head`, run `(cd "$F" && npm install --package-lock-only)` and commit. Drive as `pb-head-lockfile`. `HEAD` is `patch-head`, status is empty, and stderr has no `Failed to restore your workspace`. 19.0.3 and earlier print that line with `untracked working tree files would be overwritten by checkout` and leave `HEAD` detached on the merge base.
- **Ignore rule only on the branch.** On `patch-head`, write `manual/yarn.lock` to `.gitignore` and commit, then write `unique user data` to `$F/manual/yarn.lock`. Drive as `pb-ignore-change`. `manual/yarn.lock` still holds `unique user data`, and status is empty apart from `!! manual/`.
- **The user's untracked files.** Write `a.txt` and commit, then write `{"user":"own lockfile"}` to `$F/package-lock.json` and `mine` to `$F/notes.txt`, and run `git -C "$F" config status.showUntrackedFiles no` so the run starts. Drive as `pb-user-untracked`. Both files are still there and `notes.txt` is unchanged (see Gotchas for the lockfile's contents).
- **Yarn 1 and npm workspaces.** For `pb-yarn`, on `common` set `"packageManager": "yarn@1.22.22"` in `package.json` and commit before branching. For `pb-workspace`, on `common` add `"workspaces": ["packages/*"]` and `packages/ui/package.json` (`{"name":"ui","version":"1.0.0","scripts":{}}`; without a `scripts` block the CLI stops with `Invalid package.json`, exit `254`) and commit, then drive with `--cwd "$F/packages/ui"`. Both end with no `yarn.lock` or `package-lock.json` anywhere in `git status`.
- **Untracked files git shows.** Write `a.txt` and commit, then write `$F/notes.txt`. Drive as `pb-dirty`. Exit `101`, output has `Workspace not clean`, `notes.txt` is unchanged and nothing was installed.
- **CI checkouts.** A change to `--patch-build` also runs the CI shape loop in SKILL.md on both CLIs.

## Gotchas

- `--skip` without a token stops before the workspace step, so it proves nothing here; pass the fake token with the closed index URL instead.
- Run fixtures outside this checkout. The package manager is chosen by walking up from the project for a lockfile, so a fixture under the repo picks up its `yarn.lock` and installs with Yarn.
- Every install leaves an untracked `node_modules/` for Yarn 1 and npm workspaces, on every version so far. That is the install's output, not a leftover lockfile.
- The install rewrites the contents of a user's untracked `package-lock.json` in `pb-user-untracked` on every version so far; check that the file still exists, not its contents.
- A lockfile an install writes where the checked-out branch's `.gitignore` ignores it stays behind, as `!! package-lock.json` in `git status --short --ignored`, on every version so far: the cleanup never deletes ignored files, so it can't delete a user's own. Ignored only at the merge base, it is removed.
- Recreate the fixture for every drive: a drive checks out other commits and installs into it.
