#!/usr/bin/env bash
# tests for how bin/canary-goal-path.sh reads its arguments. only
# arguments it refuses are given, and a timeout catches a loop that never
# ends. a canary that wrongly takes an argument goes on to start a live
# session, so stubs for `claude` and `tmux` come first on PATH: each fails
# and leaves a mark, and no case can start a session (a baseline run of an
# older canary did, before these stubs). CANARY points at the script under
# test (a baseline run against an older copy).

set -u
cd "$(dirname "$0")/.." || exit 1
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

echo "fails: $fails"
[ "$fails" -eq 0 ]
