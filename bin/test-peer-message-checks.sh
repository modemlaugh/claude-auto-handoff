#!/usr/bin/env bash
# tests for the live checks' guard against another session's message.
# a peer message that lands in a live case is one more queued input, which is
# what the auto-handoff live cases measure, so each reusable check fails a run
# whose transcript holds one. cases: bin/peer-message-rows.py on each row
# shape a delivered or queued peer message leaves (seen in real
# transcripts), and on rows that only quote the tag (the
# SendMessage tool's description does, in every deferred-tools row); then the
# goal-path canary's verdict (bin/goal-path-check.py), on a fixture with and
# without a peer row. ROWS and PATH_CHECK point at the files under test.

set -u
cd "$(dirname "$0")/.." || exit 1
ROWS="${ROWS:-bin/peer-message-rows.py}"
PATH_CHECK="${PATH_CHECK:-bin/goal-path-check.py}"
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0
TAG='<cross-session-message from=\"uds:/tmp/cc-socks/1.sock\" from-name=\"other-project\" from-mode=\"prompting\">\nplease pause builds\n</cross-session-message>'

# the rows a peer message leaves, as Claude Code 2.1.29x writes them.
enqueue() { printf '{"type":"queue-operation","operation":"enqueue","timestamp":"t","sessionId":"s","content":"%s"}\n' "$TAG"; }
dequeue() { printf '{"type":"queue-operation","operation":"remove","timestamp":"t","sessionId":"s","content":"%s"}\n' "$TAG"; }
delivered() { printf '{"type":"user","isMeta":true,"message":{"role":"user","content":"Another Claude session sent a message:\\n%s"}}\n' "$TAG"; }
bare() { printf '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"%s"}]}}\n' "$TAG"; }
queued() { printf '{"type":"attachment","attachment":{"type":"queued_command","prompt":"%s","commandMode":"prompt","origin":{"kind":"peer","from":"uds:/tmp/cc-socks/1.sock"}}}\n' "$TAG"; }
# rows that only quote the tag: no message arrived.
tools() { printf '{"type":"attachment","attachment":{"type":"deferred_tools_record","tools":[{"name":"SendMessage","description":"Your message arrives wrapped as %s."}]}}\n' "$TAG"; }
quoted() { printf '{"type":"user","message":{"role":"user","content":"what does %s mean?"}}\n' "$TAG"; }
result() { printf '{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"x","content":"%s"}]}}\n' "$TAG"; }
prompt() { printf '{"type":"user","message":{"role":"user","content":"hi"}}\n'; }
# a subagent of the session hands back: its queued input has a peer origin
# too, but it comes from a task of this session, not from another session.
HANDBACK='<agent-message from=\"agent-1\">\n[Subagent hand-back] done\n</agent-message>'
handback() { printf '{"type":"attachment","attachment":{"type":"queued_command","prompt":"%s","commandMode":"prompt","isMeta":true,"origin":{"kind":"peer","from":"agent-1","senderTaskId":"agent-1","body":"[Subagent hand-back] done","handback":true}}}\n' "$HANDBACK"; }
handed() { printf '{"type":"user","isMeta":true,"message":{"role":"user","content":"Another Claude session sent a message:\\n%s"}}\n' "$HANDBACK"; }

# rows <case> <want exit> <file> [<want row count>]
rows() {
  local name=$1 want=$2 file=$3 count=${4:-} code
  python3 "$ROWS" "$file" >"$WORK/out" 2>&1
  code=$?
  if [ "$code" -ne "$want" ]; then
    echo "FAIL: $name (exit $code, want $want): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  elif [ -n "$count" ] && [ "$(grep -c '' "$WORK/out")" -ne "$count" ]; then
    echo "FAIL: $name (want $count lines): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  else
    echo "PASS: $name"
  fi
}

for shape in enqueue dequeue delivered bare queued; do
  { prompt; "$shape"; prompt; } >"$WORK/$shape.jsonl"
  rows "a peer message row ($shape) is found" 1 "$WORK/$shape.jsonl" 1
done
{ prompt; tools; quoted; result; prompt; } >"$WORK/quotes.jsonl"
rows "rows that only quote the tag are not a message" 0 "$WORK/quotes.jsonl" 0
{ prompt; handback; handed; prompt; } >"$WORK/handback.jsonl"
rows "a subagent's hand-back is not another session's message" 0 "$WORK/handback.jsonl" 0
{ prompt; enqueue; delivered; dequeue; } >"$WORK/three.jsonl"
rows "each row of one message is named" 1 "$WORK/three.jsonl" 3
# the live session may be writing its last row: cut inside a character, it is
# skipped like any row that does not parse, and a peer row above it is found.
{ prompt; enqueue; printf '{"type":"user","message":{"content":"caf\303'; } >"$WORK/cut.jsonl"
rows "a last row cut inside a character is skipped" 1 "$WORK/cut.jsonl" 1
# a row before the last that does not parse is no write in progress, and
# skipping it could hide a peer row: the transcript cannot be read, and the
# error names the row. a row that is JSON but not an object counts as one
# that does not parse: here, a list that holds a peer row.
{ prompt; printf '{"type":"queue-operation","operation":"enq\n'; prompt; } >"$WORK/cut-before.jsonl"
rows "a cut-off row before the last is a read error" 2 "$WORK/cut-before.jsonl" 1
grep -q "cannot read $WORK/cut-before.jsonl: row 2 " "$WORK/out" || { echo "FAIL: the read error names the row: $(tr '\n' '|' <"$WORK/out")"; fails=$((fails + 1)); }
{ prompt; printf '[%s]\n' "$(enqueue)"; prompt; } >"$WORK/list-before.jsonl"
rows "a row before the last that is no JSON object is a read error" 2 "$WORK/list-before.jsonl" 1
rows "a transcript that does not exist is a setup error" 2 "$WORK/missing.jsonl"
grep -q "cannot read $WORK/missing.jsonl" "$WORK/out" || { echo "FAIL: the setup error names the file: $(tr '\n' '|' <"$WORK/out")"; fails=$((fails + 1)); }

# check <case> <want exit> <want line> <command...> — the check's output must
# hold the line, so a case cannot pass by failing for another reason.
check() {
  local name=$1 want=$2 line=$3 code
  shift 3
  "$@" >"$WORK/out" 2>&1
  code=$?
  if [ "$want" != any ] && [ "$code" -ne "$want" ]; then
    echo "FAIL: $name (exit $code, want $want): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  elif ! grep -qF -- "$line" "$WORK/out"; then
    echo "FAIL: $name (no line: $line): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  else
    echo "PASS: $name"
  fi
}

# the goal-path canary's verdict: a run that passes every check.
proj="$WORK/proj"
mkdir -p "$proj" && echo two >"$proj/b.txt"
{
  prompt
  tools
  printf '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"%s/a.txt","content":"one"}}]}}\n' "$proj"
  printf '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__auto-handoff__handoff","input":{}}]}}\n'
  printf '%s\n' "{\"type\":\"system\",\"content\":\"auto-handoff: set the /goal's check aside at this turn end, so the armed handoff crosses.\"}"
  printf '{"type":"system","subtype":"compact_boundary"}\n'
  printf '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"%s/b.txt","content":"two"}}]}}\n' "$proj"
  printf '{"type":"attachment","attachment":{"type":"goal_status","met":true,"reason":"done","iterations":2,"durationMs":9,"tokens":9,"condition":"a.txt and b.txt exist in this folder"}}\n'
} >"$WORK/path-good.jsonl"
check "the goal-path verdict passes a clean run" 0 "pass  no other session's message reached the run" python3 "$PATH_CHECK" "$WORK/path-good.jsonl" "$proj"
{ cat "$WORK/path-good.jsonl"; enqueue; } >"$WORK/path-peer.jsonl"
check "the goal-path verdict fails a run a peer message reached" 1 "FAIL  no other session's message reached the run" python3 "$PATH_CHECK" "$WORK/path-peer.jsonl" "$proj"

echo "fails: $fails"
[ "$fails" -eq 0 ]
