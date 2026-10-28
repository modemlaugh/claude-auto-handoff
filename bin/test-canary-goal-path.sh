#!/usr/bin/env bash
# tests for how bin/canary-goal-path.sh reads its arguments, and for its
# store check (below). only
# arguments it refuses are given, and a timeout catches a loop that never
# ends. a canary that wrongly takes an argument goes on to start a live
# session, so stubs for `claude` and `tmux` come first on PATH: each fails
# and leaves a mark, and no case can start a session (a baseline run of an
# older canary did, before these stubs). CANARY points at the script under
# test (a baseline run against an older copy).

set -u
cd "$(dirname "$0")/.." || exit 1
# git reads none of the host's config: a signing setup there fails (or
# prompts at) the scratch project's commit. the identity is given here.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
CANARY="${CANARY:-bin/canary-goal-path.sh}"
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0

mkdir -p "$WORK/stub"
for tool in claude tmux; do
  # shellcheck disable=SC2016 # the stub's own $0 and $*, expanded when it runs
  printf '#!/usr/bin/env bash\necho "$0 $*" >>"%s/started"\nexit 1\n' "$WORK" >"$WORK/stub/$tool"
  chmod +x "$WORK/stub/$tool"
done

# refused <case> <argument>... — the canary stops at once with the usage line
# and exit 2, before it makes or starts anything.
refused() {
  local name=$1
  shift
  rm -f "$WORK/started"
  PATH="$WORK/stub:$PATH" CANARY_TMP="$WORK/$name.work" timeout 10 bash "$CANARY" "$@" >"$WORK/$name.out" 2>&1
  local code=$?
  if [ -e "$WORK/started" ]; then
    echo "FAIL: $name (it went on to start: $(tr '\n' '|' <"$WORK/started"))"
    fails=$((fails + 1))
  elif [ "$code" -ne 2 ]; then
    echo "FAIL: $name (exit $code, want 2; 124 is the timeout)"
    fails=$((fails + 1))
  elif ! grep -q '^usage:' "$WORK/$name.out"; then
    echo "FAIL: $name (no usage line): $(tr '\n' '|' <"$WORK/$name.out")"
    fails=$((fails + 1))
  elif [ -e "$WORK/$name.work" ]; then
    echo "FAIL: $name (it made its work dir)"
    fails=$((fails + 1))
  else
    echo "PASS: $name"
  fi
}

refused "--mod with no value is refused" --mod
refused "--mod with an empty value is refused" --mod ""
refused "--mod with no value after a ref is refused" main --mod

# the store check, the canary's last: a whole run on stubs. the canary runs
# from a copy of its folder whose transcript checker passes every run, so
# the store check alone decides. tmux draws a pane at its prompt, writes the
# setup prompt's finished turn to a transcript and, as the goal is typed,
# the goal met and the store record the case gives; sleep returns at once.
mkdir -p "$WORK/repo/bin" "$WORK/run-stub"
cp "$CANARY" "$WORK/repo/bin/canary-goal-path.sh"
cp "$(dirname "$CANARY")/canary-lib.sh" "$WORK/repo/bin/canary-lib.sh"
printf 'import sys\nsys.exit(0)\n' >"$WORK/repo/bin/goal-path-check.py"
cat >"$WORK/run-stub/claude" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = --version ] && { echo "9.9.9 (Claude Code)"; exit 0; }
exit 1
EOF
printf '#!/usr/bin/env bash\nexit 0\n' >"$WORK/run-stub/sleep"
cat >"$WORK/run-stub/tmux" <<'EOF'
#!/usr/bin/env bash
s=$STUB_STATE
row() {
  local t
  t="$CLAUDE_CONFIG_DIR/projects/$(sed 's#[^a-zA-Z0-9]#-#g' <"$s/dir")"
  mkdir -p "$t" && echo "$1" >>"$t/$(cat "$s/sid").jsonl"
}
case "${1:-}" in
  new-session)
    while [ $# -gt 0 ]; do
      if [ "$1" = -c ]; then printf '%s' "$2" >"$s/dir"; fi
      shift
    done
    ;;
  send-keys)
    case "$*" in
      *"-l This is a test of a handoff"*) row '{"type":"system","subtype":"turn_duration"}' ;;
      *"-l /goal "*)
        mkdir -p "$CLAUDE_CONFIG_DIR/plugins/store"
        python3 - "$CLAUDE_CONFIG_DIR/plugins/store/auto-handoff_skills-dir-x.json" "$(cat "$s/record")" <<'PY'
import json, sys, time
record = json.loads(sys.argv[2])
if record.get('verifiedAt') == 'now':
    record['verifiedAt'] = int(time.time() * 1000)
json.dump({'goal-path': record}, open(sys.argv[1], 'w'))
PY
        row '{"type":"attachment","attachment":{"type":"goal_status","met":true,"condition":"a.txt and b.txt exist in this folder"}}'
        ;;
    esac
    ;;
  capture-pane) echo '  ⏵⏵ manual mode on' ;;
  has-session|kill-session) ;;
  *) exit 1 ;;
esac
exit 0
EOF
chmod +x "$WORK/run-stub/claude" "$WORK/run-stub/sleep" "$WORK/run-stub/tmux"

# stored <case> <want exit> <line> <record> — runs the canary on the stubs,
# its session's id run-session, with <record> (JSON) as the goal-path record
# the store holds once the goal is typed ("now" for verifiedAt is the time
# it is written); passes when it exits <want exit> and its output holds
# <line>.
stored() {
  local name=$1 want=$2 line=$3 state="$WORK/stored-$1" code
  mkdir -p "$state"
  echo run-session >"$state/sid"
  printf '%s' "$4" >"$state/record"
  PATH="$WORK/run-stub:$PATH" STUB_STATE="$state" CLAUDE_CONFIG_DIR="$state/config" CANARY_TMP="$state/work" CANARY_WAIT=6 \
    timeout 60 bash "$WORK/repo/bin/canary-goal-path.sh" --mod "$PWD/handoff" >"$state/out" 2>&1
  code=$?
  if [ "$code" -ne "$want" ]; then
    echo "FAIL: $name (exit $code, want $want; 124 is the timeout): $(tail -3 "$state/out" |tr '\n' '|')"
    fails=$((fails + 1))
  elif ! grep -qF "$line" "$state/out"; then
    echo "FAIL: $name (no line \"$line\"): $(tail -3 "$state/out" |tr '\n' '|')"
    fails=$((fails + 1))
  else
    echo "PASS: $name"
  fi
}

NOT_STORED='no auto-handoff store'
stored "the record this run's session wrote passes" 0 'PASS on Claude Code 9.9.9' \
  '{"verifiedOn":"9.9.9","verifiedAt":"now","verifiedIn":"run-session"}'
# the store is shared: a live session on the same version that crosses a
# goal handoff during the run writes the same record.
stored "a record another session wrote during the run does not pass" 1 "$NOT_STORED" \
  '{"verifiedOn":"9.9.9","verifiedAt":"now","verifiedIn":"another-session"}'
stored "a record that names no session does not pass" 1 "$NOT_STORED" \
  '{"verifiedOn":"9.9.9","verifiedAt":"now"}'
stored "an earlier run's record does not pass" 1 "$NOT_STORED" \
  '{"verifiedOn":"9.9.9","verifiedAt":1,"verifiedIn":"run-session"}'

echo "fails: $fails"
[ "$fails" -eq 0 ]
