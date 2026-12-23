# Share a Storybook (`share()` in `chromatic/node`)

The Visual Tests addon shares a Storybook without a Chromatic build by calling `share()` from `chromatic/node`. `share()` reserves a share URL with the index, builds the Storybook in its working directory with the project's `build-storybook` script, uploads every file to the share's S3 target with `index.html` last, then tells the index whether the upload completed, failed, or was cancelled. The caller learns the outcome from what `share()` resolves with (`shareUrl`, `daysToExpire`), the error it rejects with or passes to `onError`, and its `onUrl` and `onProgress` callbacks. `run --share` calls the real `share()` from a built `node.cjs` against a local fake index and S3 bucket and records what the caller and the fakes saw, so it needs no user token and nothing leaves the machine.

## Sub-features

- `share-ok` resolves with the reserved `shareUrl` and the confirmed `daysToExpire`, calls `onUrl` once with that URL before any upload, uploads every file of the built Storybook with `index.html` started only after every other upload ended, and confirms `complete`.
- `share-fail` passes the failed upload's error to `onError`, never uploads `index.html`, confirms `error`, and resolves with the `shareUrl`.
- `share-abort` stops when the caller aborts through `abortSignal`, passes the abort reason to `onError`, never uploads `index.html`, and confirms `cancelled`.
- `share-reserve` passes the index's refusal to reserve a share to `onError`, builds and uploads nothing, confirms nothing, and resolves with an empty `shareUrl`.
- `share-confirm` resolves with the `shareUrl` and no `daysToExpire` when the index refuses the confirmation after a complete upload; the refusal is only logged as a warning.
- `share-throw` rejects with the error instead of resolving when the caller passes no `onError`.

## How to get to it (user POV)

- In Storybook with the Visual Tests addon, share the Storybook from the addon's panel. The addon calls `share({ userToken, onUrl, onProgress, onError, abortSignal })` with the working directory at the project's root.
- In any Node script, `const { share } = require('chromatic/node')`, then `await share({ userToken })`.
- There is no command-line or config-file entry point.

## Driving it with control-chromatic

Preconditions:

- `$S setup` has run, and `F=$($S e2e-fixture react-vite | tail -1)` has made a fixture with a real Storybook and a `build-storybook` script. Any project whose `build-storybook` script accepts `--output-dir` works.
- No token or backend: the fakes listen on `127.0.0.1`. The driver drops `CHROMATIC_PROJECT_TOKEN`, `CHROMATIC_APP_CODE` and the proxy variables from the drive's environment, so the CLI can't print them and no request goes through a proxy.

- **Drive `share()`.** `$S run <label> --share [--cli BUNDLE] --cwd "$F" [-- <fake modes>]` calls `share()` from the `node.cjs` beside the bundle, `dist/node.cjs` by default or the one beside a `build-ref` or `install-published` `bin.cjs`, with an `onError` unless `callback=throw`. The modes are `fail=<path>` and `abort=<path>`, with the file's path in the built Storybook, and `reserve=error`, `confirm=error` and `callback=throw`, plus `logFile=<path>`, which passes `share()` that log file relative to `--cwd`; any other name or value, or a repeated one, exits `2` before `share()` runs. It writes `$EVIDENCE/<label>/share-api.json`: `returned`, `result`, `error` (`name`, `message`, `cause`, and the error's own keys), `onUrl`, `onProgress` (`[bytes, total]` per call), `confirmStatus`, `events` in the order they happened (`reserve`, `onUrl`, `upload-start <path>`, `upload-end <path>`, `onError`, `confirm <status>`; an upload cut off before its form body arrives stays `upload-start ?`, as `abort=` leaves several, so their count can differ between runs), and `checks`, worked out from that order: `indexHtml` (`started after every other upload ended`, `never started`, or what it overlapped), `onUrlBeforeUploads`, `contractViolations`, and `unmatchedModes`. The output ends with a summary of these. `exit_code` is `0` when `share()` resolved, `1` when it rejected, and `3` when the drive proves nothing: a request broke the fakes' contract (summary line `CONTRACT VIOLATION`) or a `fail=` or `abort=` path matched no upload (`MODE NEVER FIRED`). stdout and stderr hold what the CLI's logger printed; warnings go to stderr.
- **Success.** `$S run share-ok --share --cwd "$F"`. `share()` resolved with `{"shareUrl":"https://share.example.invalid/share-1","daysToExpire":7}`, error `none`, confirm `complete`, `index.html started after every other upload ended`, and `onUrl before uploads: true`. `jq '.onUrl' "$EVIDENCE/share-ok/share-api.json"` shows one URL.
- **A failed upload.** `$S run share-fail --share --cwd "$F" -- fail=iframe.html`. The fake answers `403` to `iframe.html`, and the CLI retries it, so more uploads start than on success. `share()` resolved with the `shareUrl` only, the error's message is the file's local path, confirm `error`, and `index.html never started`. The stdout ends with the step's failure and the file.
- **An abort.** `$S run share-abort --share --cwd "$F" -- abort=iframe.html`. The fake holds `iframe.html` open and aborts. The error is `share-api: aborted by the caller`, the abort reason itself, confirm `cancelled`, and `index.html never started`.
- **No reservation.** `$S run share-reserve --share --cwd "$F" -- reserve=error`. `events` holds only `reserve` then `onError`, `result` is `{"shareUrl":""}`, confirm `none`, and `onUrl` is empty.
- **A refused confirmation.** `$S run share-confirm --share --cwd "$F" -- confirm=error`. `result` has the `shareUrl` and no `daysToExpire`, and stderr warns `Failed to confirm share status (complete): share-api: no confirm`.
- **An unwritable log file.** `mkdir "$F/readonly" && chmod 555 "$F/readonly"`, then `$S run share-log --share --cwd "$F" -- logFile=readonly/chromatic.log`, and `logFile=readonly/missing/chromatic.log` for a folder it can't create. Run it as a user other than root, which ignores the mode. stderr starts with `EACCES: permission denied, open 'readonly/chromatic.log'` (or `mkdir 'readonly/missing'`), and the rest is the same as `share-ok`: `exit_code` `0`, confirm `complete`. CLI 19.0.3 and earlier crash here with exit `1` before `share()` settles (`returned: false`, no confirmation). `chmod 755 "$F/readonly"` afterwards.
- **No `onError`.** `$S run share-throw --share --cwd "$F" -- fail=iframe.html callback=throw`. `exit_code` `1`, `returned` `false`, and the same error as `share-fail`.
- **Branch against its base.** `BASE=$(git merge-base HEAD origin/main)`, `MAIN_CLI=$($S build-ref main "$BASE")`, then run each case with `--cli "$MAIN_CLI"` (label `<label>-main`) and without it (`<label>-branch`), and check each record's `checks` before comparing. Then compare `jq -S 'del(.onProgress) | .events |= sort | .error.message |= (. // "" | gsub("chromatic-[^/]+"; "TMP")) | .error.cause |= (. // "" | gsub("127\\.0\\.0\\.1:[0-9]+"; "PORT"))' share-api.json` of both records. Diff `stdout.txt` and `stderr.txt` too, after replacing the `chromatic-…` temporary directory names.

## Gotchas

- Upload order within the files other than `index.html` varies between runs, because they upload in parallel. Compare `events` as sets, or check only where `index.html` falls. Under `abort=`, the uploads already in flight when the abort lands also vary, so compare only `confirmStatus`, `error` and whether `index.html` started.
- `onProgress` is throttled and reports only the first update in each 100 ms window, so the number of calls and their values differ between runs, and the last call can fall short of the total. Compare that each call's total is the same and that the bytes never go down.
- `share()` builds the Storybook every time, so each drive takes as long as `build-storybook`. Pass `fail=` or `abort=` a file that exists in the built Storybook, such as `iframe.html`; a path that matches nothing exits `3`.
- `share()` accepts no CLI flags, so `--storybook-build-dir` and the others can't be driven through it.
- The fakes check a small wire contract: every request is a `POST`, index calls go to `/api` with `Authorization: Bearer <userToken>` and JSON naming `UploadShareMutation` or `ConfirmShare` with this share's ID and a known status, and each S3 form carries the target's fields, a key under the share's prefix and a file part. They don't check the GraphQL schema, field selections, S3 signing or size limits, so a change there passes here and needs the real backend.
- The fakes' share URL is `share.example.invalid`, so no link in the evidence opens a real share.
