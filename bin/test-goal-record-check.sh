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
# that text, so a case cannot pass by failing for another reason. a crash
# also exits 1, so no case passes with a traceback.
expect() {
  local name=$1 want=$2 file=$3 why=${4:-} code
  python3 "$CHECK" "$MOD/hooks/register.ts" "$file" "$A" "$B" >"$WORK/out" 2>&1
  code=$?
  if grep -q '^Traceback' "$WORK/out"; then
    echo "FAIL: $name (a traceback): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  elif [ "$code" -ne "$want" ]; then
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
expect "a row naming the goal_status type outside the record shape fails" 1 "$WORK/moved.jsonl" "every row naming the goal_status type is a goal record (rows 8)"
{ cat "$good"; printf '%s\n' '{"type":"attachment","attachment":{"type":"goal_progress","goal":{"type":"goal_status","met":true}}}'; } >"$WORK/moved-top.jsonl"
expect "an attachment of another type that names the goal_status type fails" 1 "$WORK/moved-top.jsonl" "every row naming the goal_status type is a goal record (rows 8)"
# the mod's own script: a nested row after the latest record does not hide it.
{ cat "$good"; printf '%s\n' '{"type":"user","toolUseResult":{"attachment":{"type":"goal_status","met":false,"condition":"x"}}}'; } >"$WORK/nested.jsonl"
expect "a nested record is no record: the latest record still reads, and the row fails the format check alone" 1 "$WORK/nested.jsonl" "every row naming the goal_status type is a goal record (rows 8)"
# alone: a nested row read as the latest record would fail the record checks too.
if [ "$(grep -c '^FAIL  ' "$WORK/out")" -ne 1 ]; then
  echo "FAIL: a nested record fails no check but the format check: $(tr '\n' '|' <"$WORK/out")"
  fails=$((fails + 1))
else
  echo "PASS: a nested record fails no check but the format check"
fi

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

# the canary reads the transcript while the session may still be writing
# its last row: a last row cut off part-way is skipped, a goal record among
# them, and so is one cut inside a character. a row before the last that is
# cut off is no write in progress: it fails the run.
r=$(row check "$B")
{ cat "$good"; printf '%s' "${r:0:120}"; } >"$WORK/half.jsonl"
expect "a half-written goal record as the last row is skipped" 0 "$WORK/half.jsonl"
{ cat "$good"; printf '{"type":"user","message":{"role":"user","content":"caf\303'; } >"$WORK/half-char.jsonl"
expect "a last row cut inside a character is skipped" 0 "$WORK/half-char.jsonl"
r=$(row check "$A")
{ user hi; row set "$A"; printf '%s\n' "${r:0:120}"; row achieved "$A"; row set "$B"; row cleared "$B"; } >"$WORK/cut.jsonl"
expect "a cut-off row before the last fails the run" 1 "$WORK/cut.jsonl" "every row before the last is whole JSON (rows 3)"
# a blank line holds no row.
{ head -n 3 "$good"; echo; tail -n +4 "$good"; } >"$WORK/blank.jsonl"
expect "a blank line between rows passes" 0 "$WORK/blank.jsonl"
# a row that is JSON but no object is no row, even one that holds a goal
# record's text: before the last it fails the run as a cut-off row does, and
# as the last row it is skipped.
r=$(row check "$A")
{ user hi; row set "$A"; printf '[%s]\n' "$r"; row achieved "$A"; row set "$B"; row cleared "$B"; } >"$WORK/list.jsonl"
expect "a row before the last that is no JSON object fails the run" 1 "$WORK/list.jsonl" "every row before the last is whole JSON (rows 3)"
r=$(row check "$B")
{ cat "$good"; printf '[%s]\n' "$r"; } >"$WORK/list-last.jsonl"
expect "a last row that is no JSON object is skipped" 0 "$WORK/list-last.jsonl"

echo "fails: $fails"
[ "$fails" -eq 0 ]
