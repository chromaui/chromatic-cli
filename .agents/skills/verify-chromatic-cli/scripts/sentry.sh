# sentry.sh: sourced by control-chromatic. Points `build-ref --sentry` bundles at a local sink, runs the
# sink around their drives, and sets the environment of every drive (Sentry off for other bundles) and of
# `run --action` drives.

# The DSN in node-src/errorMonitoring.ts, as it appears in the built bundles.
SENTRY_DSN_PERL='https://([0-9a-f]+)\@[A-Za-z0-9.-]*ingest[A-Za-z0-9.-]*\.sentry\.io/([0-9]+)'
SENTRY_INGEST_RE='[A-Za-z0-9.-]*ingest[A-Za-z0-9.-]*\.sentry\.io'

# point_dsn_at_sink <build dir>: rewrite the bundles' DSN to this run's local sink, so they can't reach
# Sentry, and mark the build so run and tty start the sink around its drives.
point_dsn_at_sink() {
  local dir="$1" port bundles=() sub
  # Without dist/, grep -r below would get no paths and rewrite DSNs in the current directory instead.
  [[ -f "$dir/dist/bin.cjs" ]] || die "the build of $dir made no dist/bin.cjs; refusing to rewrite its DSN"
  for sub in dist action; do [[ -d "$dir/$sub" ]] && bundles+=("$dir/$sub"); done
  if [[ ! -s "$WORK/sentry-port" ]]; then
    node -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })' > "$WORK/sentry-port"
  fi
  port="$(cat "$WORK/sentry-port")"
  grep -rqE --include='*.cjs' --include='*.js' "$SENTRY_INGEST_RE" "${bundles[@]}" \
    || die "no Sentry DSN found in $dir/dist or $dir/action; if errorMonitoring.ts changed how it sets the DSN, update control-chromatic"
  grep -rlE --null --include='*.cjs' --include='*.js' "$SENTRY_INGEST_RE" "${bundles[@]}" \
    | xargs -0 perl -pi -e "s#$SENTRY_DSN_PERL#http://\$1\\@127.0.0.1:$port/\$2#g"
  if grep -rlE --include='*.cjs' --include='*.js' "$SENTRY_INGEST_RE" "${bundles[@]}" >&2; then
    die "the files above still name Sentry's ingest host after the DSN rewrite; refusing to use this build"
  fi
  echo "$port" > "$dir/.sentry-sink-port"
  echo "==> Sentry DSN points at the sink on 127.0.0.1:$port" >&2
}

# drive_env <cli bundle>: set DRIVE_ENV to the `env` arguments every drive gets, and SINK_PORT to the
# sink port of a `build-ref --sentry` or `--sentry-dev` bundle (empty otherwise). Bundles that still have the
# real DSN, such as published releases, run with Sentry off, so a drive never reports to the real Sentry
# project; Sentry builds run opted in, even if the shell turned it off, unless SENTRY_DEFAULT is set.
drive_env() {
  local marker; marker="$(dirname "$1")/../.sentry-sink-port"
  SINK_PORT=""; [[ -f "$marker" ]] && SINK_PORT="$(cat "$marker")"
  DRIVE_ENV=()
  if [[ -n "$SINK_PORT" ]]; then
    # A rebuild in place, such as CI=1 yarn build in the build dir, restores the real DSN but keeps the marker.
    if grep -rlE --include='*.cjs' --include='*.js' "$SENTRY_INGEST_RE" "$(dirname "$1")" >&2; then
      die "the files above name Sentry's ingest host again, so this bundle was rebuilt after build-ref --sentry; run build-ref --sentry again"
    fi
    # Sentry's transport honors http_proxy unless no_proxy lists the host.
    DRIVE_ENV+=("no_proxy=127.0.0.1${no_proxy:+,$no_proxy}")
    # The CLI reports by default only from a release build that talks to production Chromatic, so sink
    # drives opt in. --sentry-default leaves the choice to the bundle, as for a customer's run.
    if [[ -n "${SENTRY_DEFAULT:-}" ]]; then
      DRIVE_ENV=(-u DISABLE_ERROR_MONITORING "${DRIVE_ENV[@]}") # env takes options before assignments
    else
      DRIVE_ENV+=(DISABLE_ERROR_MONITORING=false)
    fi
  else
    DRIVE_ENV+=(DISABLE_ERROR_MONITORING=true)
  fi
}

# start_sink <out dir>: start the Sentry sink on $SINK_PORT for one drive, recording to <out dir>/sentry.jsonl.
start_sink() {
  local out="$1" ready="$1/.sentry-sink-ready" i
  : > "$out/sentry.jsonl"; rm -f "$ready"
  node "$SKILL_DIR/scripts/sentry-sink.mjs" "$SINK_PORT" "$out/sentry.jsonl" "$ready" > "$out/sentry-sink.log" 2>&1 &
  SINK_PID=$!
  trap stop_sink EXIT
  for i in $(seq 100); do
    [[ -f "$ready" ]] && { rm -f "$ready"; return 0; }
    kill -0 "$SINK_PID" 2> /dev/null || break
    sleep 0.1
  done
  cat "$out/sentry-sink.log" >&2
  die "the Sentry sink could not listen on 127.0.0.1:$SINK_PORT, which another drive of this RUN_ID or another process holds; drive Sentry builds of one RUN_ID one at a time, or run cleanup and build again for a new port"
}

stop_sink() {
  [[ -n "${SINK_PID:-}" ]] || return 0
  sleep 0.3 # an envelope sent without waiting for the reply can still be in flight when the CLI exits
  kill "$SINK_PID" 2> /dev/null || true
  wait "$SINK_PID" 2> /dev/null || true
  SINK_PID=""
}

# report_sink <out dir>: print what reached the sink during the drive.
report_sink() {
  local f="$1/sentry.jsonl" items
  items="$(jq -r .type "$f" | sort | uniq -c | awk '{printf "%s%s %s", sep, $1, $2; sep=", "}')"
  echo "-- sentry: $(jq -s '[.[] | select(.type == "event")] | length' "$f") events (items: ${items:-none})  (payloads: $f)"
  jq -r 'select(.type == "event") | "   \(.payload.exception.values[-1].value // .payload.message)"' "$f"
  if [[ -s "$1/sentry-sink.log" ]]; then echo "-- the sink failed, so the count may be short:"; cat "$1/sentry-sink.log"; fi
}

# action_env <out dir> <cwd> <inputs...>: add the GitHub Actions environment for a push of <cwd>'s HEAD
# to DRIVE_ENV, for a merge queue run of it with MERGE_QUEUE set, or for an EVENT_NAME event with the
# payload in EVENT_JSON. Each input is name=value and becomes INPUT_<NAME>, as action.yml inputs do on a runner.
action_env() {
  local out="$1" cwd="$2" sha branch input event_name=push; shift 2
  # Check the inputs before writing anything, so a refused drive leaves no event or output file behind.
  for input in "$@"; do [[ "$input" == ?*=* ]] || die "run --action takes inputs as name=value (got '$input')"; done
  sha="$(git -C "$cwd" rev-parse HEAD 2> /dev/null)" || die "--action needs --cwd in a git repo with a commit (try: control-chromatic fixture)"
  branch="$(git -C "$cwd" rev-parse --abbrev-ref HEAD)"
  jq -n --arg sha "$sha" --arg ref "refs/heads/$branch" \
    '{after: $sha, ref: $ref, repository: {full_name: "my-org/my-app"}}' > "$out/github-event.json"
  # act guesses master for a commit no branch points to, so the Action must not read its branch from GITHUB_REF.
  [[ -n "${EMPTY_PUSH:-}" ]] && { echo '{}' > "$out/github-event.json"; branch=master; }
  # A merge queue checks HEAD out on a gh-readonly-queue branch, and the Action reads the build's branch from head_ref.
  if [[ -n "${MERGE_QUEUE:-}" ]]; then
    event_name=merge_group branch="gh-readonly-queue/$branch/pr-1-$sha"
    jq -n --arg sha "$sha" --arg ref "refs/heads/$branch" \
      '{merge_group: {head_sha: $sha, head_ref: $ref}, repository: {full_name: "my-org/my-app"}}' > "$out/github-event.json"
  fi
  if [[ -n "${EVENT_NAME:-}" ]]; then event_name="$EVENT_NAME"; jq . <<< "$EVENT_JSON" > "$out/github-event.json"; fi
  : > "$out/github_output"
  # Clear the shell's inputs, and the variables that would replace HEAD or turn the push into a pull request.
  for input in $(compgen -e | grep -E '^(INPUT_|CHROMATIC_SHA$|CHROMATIC_PULL_REQUEST_SHA$|GITHUB_(HEAD|BASE)_REF$)' || true); do DRIVE_ENV=(-u "$input" "${DRIVE_ENV[@]}"); done
  # A runner always sets CI and GITHUB_ACTIONS, and the CLI reads both.
  DRIVE_ENV+=(CI=true GITHUB_ACTIONS=true "GITHUB_EVENT_NAME=$event_name" "GITHUB_EVENT_PATH=$out/github-event.json" "GITHUB_SHA=$sha"
    "GITHUB_REF=refs/heads/$branch" GITHUB_REPOSITORY=my-org/my-app "GITHUB_OUTPUT=$out/github_output")
  for input in "$@"; do
    DRIVE_ENV+=("INPUT_$(tr '[:lower:]' '[:upper:]' <<< "${input%%=*}")=${input#*=}")
  done
}

# action_outputs <out dir>: write the outputs the Action set, as a workflow's steps.<id>.outputs sees them,
# to <out dir>/outputs.json. @actions/core wraps each value in GITHUB_OUTPUT between random
# ghadelimiter_<uuid> lines, which jq can't read.
action_outputs() {
  node -e '
    const fs = require("fs");
    const outputs = {};
    for (const [, name, , value] of fs.readFileSync(process.argv[1], "utf8").matchAll(/^([^\n<]+)<<(\S+)\n([\s\S]*?)\n\2$/gm)) outputs[name] = value;
    fs.writeFileSync(process.argv[2], JSON.stringify(outputs, null, 2) + "\n");
  ' "$1/github_output" "$1/outputs.json"
  echo "-- outputs ($1/outputs.json): $(jq -c . "$1/outputs.json")"
}
