# Patch build install output

`chromatic --patch-build <head>...<base>` installs dependencies at the merge base and again when it returns to the branch it started on. When an install fails, the CLI prints the install's output in its error, writes it to `chromatic.log`, and sends Sentry the failures that are ours to look into, such as an install whose output passes the 100,000,000-character buffer. Output too large to keep must not crash the CLI: the run ends with a handled error, a bounded amount of output, and the secrets the log redacts still redacted.

## Sub-features

- `pbo-both-overflow` runs installs that print 110,000,000 characters on both branches: exit `104`, two Sentry events, output under 1 MB.
- `pbo-base-overflow` overflows only the merge base's install: exit `104` with one Sentry event.
- `pbo-under-limit` prints 90,000,000 characters, which fits, so the install succeeds and the run stops at authentication with exit `201`.
- `pbo-token-cut` fails an install whose output puts the project token where the output is cut, and `chromatic.log` keeps `<redacted>`.

## How to get to it (user POV)

- Run `npx chromatic --patch-build <head>...<base>` in a project whose dependency install prints a lot, such as a `preinstall` script or a package with a noisy build step.

## Driving it with control-chromatic

Preconditions:

- `$S doctor` exits 0, and `$WORK` is outside this checkout (the default under `/tmp`).
- Build both CLIs with Sentry pointed at the local sink: `BASE_CLI=$($S build-ref base "$(git merge-base HEAD origin/main)" --sentry)` and `HEAD_CLI=$($S build-ref head WORKTREE --sentry)`. Drive with `export CHROMATIC_INDEX_URL=http://127.0.0.1:9 DISABLE_ERROR_MONITORING=false`, so nothing leaves the machine and the sink counts events.
- Each journey starts from a fresh fixture whose `common` branch has a `preinstall` script and whose `patch-head` branch has one more commit:

  ```bash
  noisy() { # noisy <chunks of 1,000,000 characters> [exit code]
    printf "for (let i = 0; i < %s; i++) process.stdout.write('x'.repeat(999999) + '\\\\n');\nprocess.exitCode = %s;\n" "$1" "${2:-0}" > "$F/noisy.js"
  }
  $S fixture > /dev/null && F=$FIXTURE && git -C "$F" branch -m common
  jq '.scripts.preinstall = "node noisy.js"' "$F/package.json" > "$F/p.json" && mv "$F/p.json" "$F/package.json"
  noisy 110 && $S commit "$F" "noisy install"
  git -C "$F" checkout -q -b patch-head && echo a > "$F/a.txt" && $S commit "$F" "head change"
  ```

- Each drive is `$S run <label> --cwd "$F" --cli "$CLI" -- -t chpt_0000000000000000 --skip-update-check --patch-build patch-head...common`, once with each CLI and a fresh fixture each time. Count events with `jq -c 'select(.type == "event")' "$EVIDENCE/<label>/sentry.jsonl" | wc -l`, and size the output with `wc -c "$EVIDENCE/<label>/"std*.txt`.

- **Both installs overflow.** The setup as written. Drive as `pbo-both-overflow`. Exit `104`, stdout has `Failed to install dependencies`, stderr has `maxBuffer exceeded`, a `[N characters cut]` line and `Failed to restore your workspace to its original branch`, and stdout plus stderr stay under 1 MB. Two events: the `TaskFailure` `Failed to install dependencies`, caused by `MaxBufferError: maxBuffer exceeded`, and the restore's own `MaxBufferError`. 19.0.3 and earlier print about 200 MB, end with `FATAL ERROR: Reached heap limit`, exit `134` and send no event. A CLI that keeps the output bounded but not the install failure, as `main` did before CAP-6298, exits `255` with only the restore's event, because the restore's failed install replaces the first one.
- **Only the merge base overflows.** Before driving, on `patch-head`, run `noisy 0` and commit. Drive as `pbo-base-overflow`. Exit `104`, one event, stdout has `Failed to install dependencies` and `Restored your workspace`, and stderr is about 100 KB. 19.0.3 and earlier also exit `104` with one event, but print about 100 MB to stderr.
- **Output that fits.** Set up with `noisy 90` instead of `noisy 110`. Drive as `pbo-under-limit`. Both installs succeed, stdout has `Prepared your workspace`, and the run exits `201` at authentication on both CLIs.
- **A token where the output is cut.** Set up with a `noisy.js` on `common` that fails after printing the token across the cut point, and a quiet one on `patch-head`: `printf "process.stdout.write('x'.repeat(49944) + 'chpt_' + '0000000000000000' + 'x'.repeat(49990));\nprocess.exitCode = 1;\n" > "$F/noisy.js"` before the first commit, and `noisy 0` committed on `patch-head`. npm's two lifecycle lines make the captured stdout 100,001 characters, just over the limit. Drive as `pbo-token-cut` with `--log-file chromatic.log` added. Exit `104`, and `grep -o 'chpt_.\{0,20\}\|<redacted>.\{0,10\}\|.\{10\}characters cut.\{12\}' "$F/chromatic.log"` shows `<redacted>` and no `chpt_` or run of token zeros next to the cut marker. A build that cuts before redacting leaves part of the token, such as `\n0000000000`, after `characters cut]`.

## Gotchas

- Output is cut per string on the error, so a run that overflows stdout and fails on stderr too prints up to about 300 KB on each stream; check the total stays under 1 MB, not that it is under 100 KB.
- Leave `--sentry` off and the helper runs the CLI with Sentry off, so zero events proves nothing. Count events only on `build-ref --sentry` bundles.
- Without `--log-file`, the CLI deletes `chromatic.log` when the run ends, so `pbo-token-cut` has nothing to inspect.
- Run fixtures outside this checkout. The package manager is chosen by walking up from the project for a lockfile, so a fixture under the repo picks up its `yarn.lock` and installs with Yarn.
