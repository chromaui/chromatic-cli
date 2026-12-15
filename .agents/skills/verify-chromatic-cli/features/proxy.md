# Authenticated proxy

Users behind a corporate proxy set `HTTPS_PROXY` or `HTTP_PROXY` (or the lowercase forms), and the CLI sends its index, S3 and update-check requests through it. The notify WebSocket (`wss://notify.chromatic.com`) doesn't use it. An authenticated proxy carries its credentials in that value, such as `http://user:password@host:port`, so a change to proxy handling has to show two things: requests still go through the proxy and authenticate, and the password stays out of everything the CLI prints or writes. This recipe runs a local proxy that requires Basic auth and drives the built CLI through it.

## Sub-features

- `proxy-publish` publishes a real build with its index and S3 requests tunnelled through the authenticated proxy.
- `proxy-wrong-password` fails with the proxy's `407 Proxy Authentication Required` and exit `201` when the password is wrong.
- `proxy-debug-log` keeps the password out of the CLI's own `Using proxy agent` debug line, in the console and in `chromatic.log`.
- `proxy-dependency-debug` covers `DEBUG=https-proxy-agent` (or `DEBUG=*`), which makes the proxy dependency print its own `Creating new HttpsProxyAgent instance:` line, forwarded into the CLI's logger. Since #1847 the CLI prints `<redacted>` in place of the proxy URL there; before it, the line carried the password.
- `proxy-upload-stall` stalls one upload to S3, so its request goes out and no response comes back, and shows the attempt time out and retry instead of hanging.
- `proxy-schemeless` covers a value without a scheme, such as `user:password@host:port`. Node parses it as a URL with scheme `user:` and no host, so the agent tries `''` on port 80, never reaches the proxy, and fails with `ECONNREFUSED`. The value is still printed as given.

## How to get to it (user POV)

- Export `HTTPS_PROXY=http://user:password@proxy:port` (or `HTTP_PROXY`, `https_proxy`, `http_proxy`) and run `npx chromatic`, in a terminal or CI.
- Add `--debug`, or read `chromatic.log`, which records debug lines on every run.
- Set `DEBUG=https-proxy-agent` or `DEBUG=*` to see the dependency's own output.
- `NO_PROXY` lists hosts that skip the proxy.

## Driving it with control-chromatic

Preconditions:

- `$S setup`, `eval "$($S env)"` and `$S fixture` are done, and `DISABLE_ERROR_MONITORING=true` is exported. Use only fake credentials; the examples use `fake-user` and `PROXYPW123`.
- `proxy-publish` and `proxy-upload-stall` also need `CHROMATIC_PROJECT_TOKEN` and a reachable backend, as in [`publish-build`](./publish-build.md). The other journeys fail before publishing, but still need a token, since without one the CLI stops with `✖ Missing project token` and exit `254` before it makes any request. A fake one (`chpt_0000000000000000`) is enough: authentication then fails with exit `202`, after the proxy agent is created.
- Keep raw copies in `RAW="$RUN_DIR/raw"` (`mkdir -p "$RAW"`), outside `$EVIDENCE`: cleanup masks proxy passwords in every file under `$EVIDENCE`, which would turn a real leak count into 0.

- **Start the proxy.** `mkdir -p "$EVIDENCE/proxy" && node .agents/skills/verify-chromatic-cli/scripts/auth-proxy.mjs 18080 fake-user PROXYPW123 > "$EVIDENCE/proxy/proxy.log" 2>&1 &`, and keep its PID (`echo $! > "$RUN_DIR/proxy.pid"`). The log starts with `listening on 127.0.0.1:18080`, then gets one `CONNECT <host:port> auth=ok` or `auth=rejected` line per tunnel. It never prints the credentials. Stop it with `kill "$(cat "$RUN_DIR/proxy.pid")"` before `$S cleanup`.
- **Publish through it.** `export HTTPS_PROXY=http://fake-user:PROXYPW123@127.0.0.1:18080`, then `$S run proxy-publish --cwd "$FIXTURE" -- --debug --skip-update-check --storybook-build-dir "$SB_DIR" --exit-zero-on-changes`. Exit code `0`, with `View build details at …` in stdout. `sort "$EVIDENCE/proxy/proxy.log" | uniq -c` shows `CONNECT index.chromatic.com:443 auth=ok` and `CONNECT chromatic-builds.s3.us-west-2.amazonaws.com:443 auth=ok` and no `auth=rejected`.
- **Wrong password.** `HTTPS_PROXY=http://fake-user:WRONGPW@127.0.0.1:18080 $S run proxy-wrong --cwd "$FIXTURE" -- --skip-update-check --storybook-build-dir "$SB_DIR"`. Exit code `201`, with `got 407/Proxy Authentication Required` in the output and `auth=rejected` in the proxy log.
- **Password in the raw log.** The helper masks proxy passwords in what it captures (stdout, stderr, files under `$EVIDENCE`), so read the CLI's own `chromatic.log` raw: copy it out right after a drive that passed `--debug`, before the next drive overwrites or deletes it, then count. `cp "$FIXTURE/chromatic.log" "$RAW/proxy-publish.log" && grep -ac PROXYPW123 "$RAW/proxy-publish.log"`. The `Using proxy agent` line reads `"proxy":"http://<redacted>@127.0.0.1:18080"` since #1803.
- **Dependency debug output.** `DEBUG=https-proxy-agent $S run proxy-debug --cwd "$FIXTURE" -- --debug --skip-update-check --storybook-build-dir /nonexistent`, then copy and count `$FIXTURE/chromatic.log` as above. With the fake token it exits `202`; with a real one it authenticates and stops at `/nonexistent` with exit `255`. Either way no build is published. The dependency's line prints the parsed URL, which percent-encodes the password (an `@` in it becomes `%40`), so grep for that form too. Expected since #1847: 0 in the raw `chromatic.log` and 0 in the direct console capture, with the line ending `instance: <redacted>`; any count above 0 is a leak. CLIs before #1847 show 1 in each. The helper masks both forms in its captured output, so a `REDACTED` in `stdout.txt` doesn't show what a user saw; only the raw log does. To see the console as a user does, run the bundle directly with output to a file you check yourself: `(cd "$FIXTURE" && : | DEBUG=https-proxy-agent node "$CLI" --debug --skip-update-check --storybook-build-dir /nonexistent > "$RAW/proxy-debug-console.txt" 2>&1); grep -c PROXYPW123 "$RAW/proxy-debug-console.txt"`.
- **Stalled upload.** Start the proxy with `STALL_HOST=<S3 host>` (find the host in the `CONNECT` lines of a publish through the proxy; staging uploads to `staging-chromatic-builds.s3.us-west-2.amazonaws.com`) and keep its log in `$EVIDENCE/proxy-upload-stall/proxy.log`. The first tunnel to that host stops passing anything back once the CLI has sent 4 kB, and the log gets one `stalled <host:port>` line. Publish through it with `CHROMATIC_UPLOAD_TIMEOUT=10000 $S run proxy-upload-stall --cwd "$FIXTURE" -- --debug --skip-update-check --storybook-build-dir "$SB_DIR" --exit-once-uploaded --log-file "$EVIDENCE/proxy-upload-stall/chromatic.log"`; add `--zip` to stall the zip upload instead of one file. Exit code `0` and `✔ Storybook published`. `chromatic.log` has one `Retrying upload for` line after the stalled file's `Uploading` line. The wait is the 10-second base plus 6 seconds per MB for the zip, or plus 6 seconds per MB times the files uploading at once (up to 10) for a file. CLIs before the upload timeout hang on that file until the OS drops the connection, which never happens while the proxy holds it open, so cap their drive with `timeout`.
- **Scheme-less value.** `export HTTPS_PROXY=fake-user:PROXYPW123@127.0.0.1:18080` and repeat the dependency debug drive. Exit code `201` and `✖ Failed to authenticate`; the raw log shows `Creating \`net.Socket\`: { ... host: '', port: 80 }` and `ECONNREFUSED`, and the proxy log gets no new line. Expected since #1847: the dependency's line ends `instance: <redacted>` and the password count is 0; CLIs before #1847 print the value as given, password included.
- **Compare with the merge base.** Build the base with `MAIN_CLI=$($S build-ref main "$(git merge-base HEAD origin/main)")` and repeat any drive with `--cli "$MAIN_CLI"` and a `-main` label, and `node "$MAIN_CLI"` for the direct console capture. Copy the raw log between drives, since both write the same `$FIXTURE/chromatic.log`.

## Gotchas

- The helper's redaction hides leaks: `stdout.txt`, `stderr.txt`, `pane.txt` and every file under `$EVIDENCE` get the proxy passwords of `HTTPS_PROXY`, `HTTP_PROXY`, `https_proxy` and `http_proxy` replaced with `REDACTED` after each drive and at cleanup. Count from raw copies in `$RAW`, never from the evidence files. Only the variables set in the shell that runs the drive or cleanup are masked.
- `$FIXTURE/chromatic.log` is rewritten on every drive in that fixture, and deleted at the end of a drive without `--debug` (or `--log-file`), so copy it right after a `--debug` drive.
- Port `18080` is shared by every run on the machine. Pick another port in both the proxy command and `HTTPS_PROXY` when it's taken.
- The proxy only tunnels `CONNECT`. Every Chromatic endpoint is HTTPS, so that covers the CLI; a plain-HTTP request gets `405`.
- `NO_PROXY` matching the index host skips the proxy altogether, and the proxy log stays empty. Unset it unless the journey is about it.
- `--skip-update-check` keeps the npm registry request out of the proxy log. Drop it to see that request go through the proxy too.
