#!/usr/bin/env bash
# tests for bin/goal-record-check.py, the verdict of the goal-record canary.
# each case writes a transcript the checker reads with the mod's
# own script and patterns, taken from the mod's register.ts. a checker that
# passed a transcript it cannot read would let a format change through, so
# most cases are ones it must fail. CHECK points at the checker under test,
# MOD at the mod whose register.ts gives the script.

set -u
cd "$(dirname "$0")/.." || exit 1
CHECK="${CHECK:-bin/goal-record-check.py}"
MOD="${MOD:-handoff}"
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0
A='a.txt holds the word ONE'
B='reply with the single word ONE in each of six separate turns'
C='the integer 2 is greater than the integer 3'

# row <kind> <condition> — a goal record row as Claude Code 2.1.296 writes it.
row() {
  python3 - "$1" "$2" <<'PY'
import json, sys
kind, condition = sys.argv[1], sys.argv[2]
shape = {
    'set': {'type': 'goal_status', 'met': False, 'sentinel': True, 'condition': condition},
    'check': {'type': 'goal_status', 'met': False, 'reason': 'not yet', 'condition': condition},
    'achieved': {'type': 'goal_status', 'met': True, 'reason': 'done', 'iterations': 2, 'durationMs': 900, 'tokens': 400, 'condition': condition},
    'failed': {'type': 'goal_status', 'met': False, 'failed': True, 'condition': condition, 'reason': 'impossible', 'iterations': 1, 'durationMs': 900, 'tokens': 300},
    'cleared': {'type': 'goal_status', 'met': True, 'sentinel': True, 'condition': condition},
    'odd': {'type': 'goal_status', 'met': False, 'reason': 'no', 'verdict': 'impossible', 'condition': condition},
}[kind]
print(json.dumps({'parentUuid': 'p', 'isSidechain': False, 'type': 'attachment', 'attachment': shape}, separators=(',', ':')))
PY
}

user() { printf '{"type":"user","message":{"role":"user","content":"%s"}}\n' "$1"; }

# expect <case> <want exit> <file> [<check>] — runs the checker on the file.
# a case that must fail names the check it fails on: the FAIL line must hold
# that text, so a case cannot pass by failing for another reason.
expect() {
  local name=$1 want=$2 file=$3 why=${4:-} code
  python3 "$CHECK" "$MOD/hooks/register.ts" "$file" "$A" "$B" >"$WORK/out" 2>&1
  code=$?
  if [ "$code" -ne "$want" ]; then
    echo "FAIL: $name (exit $code, want $want): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  elif [ -n "$why" ] && ! grep -q "^FAIL  .*$why" "$WORK/out"; then
    echo "FAIL: $name (it failed, but not on: $why): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  else
    echo "PASS: $name"
  fi
}

good="$WORK/good.jsonl"
{ user hi; row set "$A"; row check "$A"; row achieved "$A"; row set "$B"; row check "$B"; row cleared "$B"; } >"$good"
expect "a transcript with each known record passes" 0 "$good"

{ user hi; row set "$A"; row check "$A"; row achieved "$A"; row set "$B"; row cleared "$B"; } >"$WORK/nocheck.jsonl"
expect "a run with no check record passes" 0 "$WORK/nocheck.jsonl"

{ user hi; row set "$A"; row odd "$A"; row achieved "$A"; row set "$B"; row cleared "$B"; } >"$WORK/odd.jsonl"
expect "a record of an unknown shape fails" 1 "$WORK/odd.jsonl" "a shape the mod knows"

{ cat "$good"; printf '%s\n' '{"type":"system","goal":{"type":"goal_status","met":true}}'; } >"$WORK/moved.jsonl"
expect "a row naming the goal_status type outside the record shape fails" 1 "$WORK/moved.jsonl" "the script exits 0 (exit 4)"

{ user hi; row set "$A"; row check "$A"; row set "$B"; row cleared "$B"; } >"$WORK/unmet.jsonl"
expect "no achieved record for the first goal fails" 1 "$WORK/unmet.jsonl" "then it was met"

{ user hi; row set "$A"; row achieved "$A"; row set "$B"; row check "$B"; } >"$WORK/uncleared.jsonl"
expect "no cleared record for the second goal fails" 1 "$WORK/uncleared.jsonl" "then it was cleared"

{ user hi; row set "$A."; row achieved "$A."; row set "$B"; row cleared "$B"; } >"$WORK/other.jsonl"
expect "a condition that is not the typed one, word for word, fails" 1 "$WORK/other.jsonl" "the first goal was set with its exact condition"

# judged impossible: claude code clears the goal and writes a failed record.
{ cat "$good"; row set "$C"; row failed "$C"; } >"$WORK/failed.jsonl"
expect "a goal judged impossible at the end is no live goal" 0 "$WORK/failed.jsonl"

{ user hi; row set "$A"; row achieved "$A"; row set "$B"; row cleared "$B"; row set "$A"; } >"$WORK/live.jsonl"
expect "a goal still live at the end fails" 1 "$WORK/live.jsonl" "no live goal"

: >"$WORK/empty.jsonl"
expect "a transcript with no goal record fails" 1 "$WORK/empty.jsonl" "holds goal records"

expect "a transcript that does not exist fails" 1 "$WORK/missing.jsonl" "the transcript exists"

# another session's message in the run: one more queued input, so the run
# proves nothing. the SendMessage tool's description quotes the tag in
# every deferred-tools row, which is no message.
peer='<cross-session-message from=\"uds:/tmp/cc-socks/1.sock\" from-name=\"other-project\" from-mode=\"prompting\">\nplease pause builds\n</cross-session-message>'
{ cat "$good"; printf '{"type":"queue-operation","operation":"enqueue","timestamp":"t","sessionId":"s","content":"%s"}\n' "$peer"; } >"$WORK/peer.jsonl"
expect "a run another session's message reached fails" 1 "$WORK/peer.jsonl" "no other session's message reached the run"
{ cat "$good"; printf '{"type":"attachment","attachment":{"type":"deferred_tools_record","tools":[{"name":"SendMessage","description":"arrives wrapped as %s"}]}}\n' "$peer"; } >"$WORK/tools.jsonl"
expect "a row that only quotes the tag passes" 0 "$WORK/tools.jsonl"

echo "fails: $fails"
[ "$fails" -eq 0 ]
