#!/usr/bin/env bash
# tests for bin/goal-path-check.py, the verdict of the goal-path canary, in
# its --send-back mode: the goal sends claude back once, and a subagent runs
# in that turn, before the arm. each case writes a transcript from named
# rows, in the shapes Claude Code 2.1.30x writes them (a goal's send-back
# writes no turn_duration row: the turn goes on). most cases are ones the
# checker must fail, each on the check it names. CHECK points at the
# checker under test.

set -u
cd "$(dirname "$0")/.." || exit 1
CHECK="${CHECK:-bin/goal-path-check.py}"
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0
mkdir -p "$WORK/proj" && : >"$WORK/proj/b.txt"

# rows <file> <step>... — writes a transcript, one row per step.
rows() {
  python3 - "$@" <<'PY'
import json, sys
path, steps = sys.argv[1], sys.argv[2:]
cond = 'a.txt and b.txt exist in this folder'
def use(name, **given):
    return {'type': 'assistant', 'message': {'role': 'assistant', 'content': [{'type': 'tool_use', 'id': 't', 'name': name, 'input': given}]}}
def goal(**fields):
    return {'type': 'attachment', 'attachment': {'type': 'goal_status', 'condition': cond, **fields}}
def log(text):
    return {'type': 'system', 'subtype': 'informational', 'content': f'auto-handoff: {text}'}
shapes = {
    'prompt': {'type': 'user', 'message': {'role': 'user', 'content': 'This is a test of a handoff under /goal.'}},
    'set': goal(met=False, sentinel=True),
    'agent': use('Agent', subagent_type='general-purpose', prompt='Reply with the single word pong.'),
    'a': use('Write', file_path='/p/a.txt', content='one'),
    'block': goal(met=False, reason='b.txt is missing'),
    'feedback': {'type': 'user', 'message': {'role': 'user', 'content': f'Stop hook feedback:\n[{cond}]: b.txt is missing'}},
    'arm': use('mcp__auto-handoff__handoff', shape='compact', retention_hint='h', continuation_prompt='Create b.txt'),
    'aside': log("set the /goal's check aside at this turn end, so the armed handoff crosses; the goal checks again after it."),
    'dropped': log('dropped a stale handoff: it was armed in turn x, not in the turn that ended.'),
    'end': {'type': 'system', 'subtype': 'turn_duration'},
    'boundary': {'type': 'system', 'subtype': 'compact_boundary'},
    'b': use('Write', file_path='/p/b.txt', content='two'),
    'met': goal(met=True, reason='both exist'),
}
with open(path, 'w') as out:
    for step in steps:
        out.write(json.dumps(shapes[step]) + '\n')
PY
}

# expect <case> <want exit> <mode> <file> [<check>] — runs the checker on the
# file, with --send-back when <mode> is send-back. a case that must fail
# names the check it fails on: the FAIL line must hold that text, so a case
# cannot pass by failing for another reason.
expect() {
  local name=$1 want=$2 mode=$3 file=$4 why=${5:-} code
  if [ "$mode" = send-back ]; then
    python3 "$CHECK" --send-back "$file" "$WORK/proj" >"$WORK/out" 2>&1
  else
    python3 "$CHECK" "$file" "$WORK/proj" >"$WORK/out" 2>&1
  fi
  code=$?
  if [ "$code" -ne "$want" ]; then
    echo "FAIL: $name (exit $code, want $want): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  elif [ -n "$why" ] && ! grep -qF "FAIL  $why" "$WORK/out"; then
    echo "FAIL: $name (it failed, but not on: $why): $(tr '\n' '|' <"$WORK/out")"
    fails=$((fails + 1))
  else
    echo "PASS: $name"
  fi
}

good="$WORK/good.jsonl"
rows "$good" prompt end set agent a block feedback arm aside end boundary b met end
expect "a run the goal sent back once, with a subagent before the arm, passes" 0 send-back "$good"
expect "without --send-back, a run the goal sent back fails" 1 plain "$good" "claude saw no goal message before the crossing"

rows "$WORK/plain.jsonl" prompt end set a arm aside end boundary b met end
expect "without --send-back, a run with no send-back passes" 0 plain "$WORK/plain.jsonl"
expect "a run the goal never sent back fails" 1 send-back "$WORK/plain.jsonl" "the goal sent claude back once before the arm"

rows "$WORK/twice.jsonl" prompt end set agent a block feedback block feedback arm aside end boundary b met end
expect "two send-backs before the arm fail" 1 send-back "$WORK/twice.jsonl" "the goal sent claude back once before the arm"

# no turn ends before the arm, so only the missing Agent call can fail it.
rows "$WORK/no-agent.jsonl" set a block feedback arm aside end boundary b met end
expect "no subagent before the arm fails" 1 send-back "$WORK/no-agent.jsonl" "a subagent ran in the turn that armed, before the arm"

rows "$WORK/agent-earlier.jsonl" prompt agent end set a block feedback arm aside end boundary b met end
expect "a subagent in an earlier turn fails" 1 send-back "$WORK/agent-earlier.jsonl" "a subagent ran in the turn that armed, before the arm"

rows "$WORK/agent-after.jsonl" prompt end set a block feedback arm agent aside end boundary b met end
expect "a subagent after the arm fails" 1 send-back "$WORK/agent-after.jsonl" "a subagent ran in the turn that armed, before the arm"

rows "$WORK/back-after.jsonl" prompt end set agent a block feedback arm block feedback aside end boundary b met end
expect "a goal message after the arm fails" 1 send-back "$WORK/back-after.jsonl" "claude saw no goal message between the arm and the crossing"

# the shape of the failure this mode was made for: the mod set the goal's
# check aside, then dropped the handoff, and nothing ran after.
rows "$WORK/dropped.jsonl" prompt end set agent a block feedback arm aside dropped end
expect "a handoff dropped at its turn end fails on the crossing" 1 send-back "$WORK/dropped.jsonl" "the session compacted (the handoff crossed)"

# the mod tells claude of that drop, claude arms again, and that handoff
# crosses: every other check passes, so only the drop row can fail it.
rows "$WORK/dropped-again.jsonl" prompt end set agent a block feedback arm aside dropped end prompt arm aside end boundary b met end
expect "a handoff dropped, then armed again and crossed, fails" 1 send-back "$WORK/dropped-again.jsonl" "the mod dropped no handoff before the crossing"

# the canary reads the transcript while the session still writes it: a last
# row cut off part-way is skipped, in either mode.
cp "$good" "$WORK/half.jsonl" && printf '{"type": "assistant", "message": {"ro' >>"$WORK/half.jsonl"
expect "a half-written last row is skipped" 0 send-back "$WORK/half.jsonl"
cp "$WORK/plain.jsonl" "$WORK/half-plain.jsonl" && printf '{"type": "system", "content": "caf\303' >>"$WORK/half-plain.jsonl"
expect "  and without --send-back, cut inside a character" 0 plain "$WORK/half-plain.jsonl"
# a row cut off before the last is no write in progress, and skipping it
# could hide a failure: here it is the drop row of the run above that only
# that row fails.
python3 -I - "$WORK/dropped-again.jsonl" "$WORK/garbled.jsonl" <<'PY' || exit 1
import sys
rows = open(sys.argv[1]).read().splitlines(True)
at = next(i for i, r in enumerate(rows) if 'dropped a stale handoff' in r)
rows[at] = rows[at][:30] + '\n'
open(sys.argv[2], 'w').writelines(rows)
PY
expect "a cut-off row before the last fails the run" 1 send-back "$WORK/garbled.jsonl" "every row before the last is whole"
# the bounds of that read: the first row is a row before the last, and a
# whole last row (here the met row) is read.
{ printf '{"type": "user", "mess\n'; cat "$WORK/plain.jsonl"; } >"$WORK/first-cut.jsonl"
expect "  and so does a cut-off first row" 1 plain "$WORK/first-cut.jsonl" "every row before the last is whole JSON (rows 1)"
rows "$WORK/met-last.jsonl" prompt end set a arm aside end boundary b met
expect "a whole last row is read" 0 plain "$WORK/met-last.jsonl"
# a whole first row is read too: here it is a drop row, the only row of the
# run that fails it.
rows "$WORK/dropped-first.jsonl" dropped prompt end set a arm aside end boundary b met end
expect "a whole first row is read" 1 plain "$WORK/dropped-first.jsonl" "the mod dropped no handoff before the crossing"
# a blank line holds no row, and a row that is JSON but no object is no row.
{ head -n 3 "$WORK/plain.jsonl"; echo; tail -n +4 "$WORK/plain.jsonl"; } >"$WORK/blank.jsonl"
expect "a blank line between rows passes" 0 plain "$WORK/blank.jsonl"
# a broken row is named by its line in the file, blank lines counted.
{ head -n 3 "$WORK/plain.jsonl"; echo; printf '{"type": "user", "mess\n'; tail -n +4 "$WORK/plain.jsonl"; } >"$WORK/blank-cut.jsonl"
expect "a broken row is named by its line in the file" 1 plain "$WORK/blank-cut.jsonl" "every row before the last is whole JSON (rows 5)"
{ head -n 3 "$WORK/plain.jsonl"; echo '["not", "a", "row"]'; tail -n +4 "$WORK/plain.jsonl"; } >"$WORK/list.jsonl"
expect "a row that is no JSON object fails the run" 1 plain "$WORK/list.jsonl" "every row before the last is whole JSON (rows 4)"

if ! python3 "$CHECK" --send-back "$good" >"$WORK/out" 2>&1 && grep -q 'usage:' "$WORK/out"; then
  echo "PASS: --send-back with one path is a usage error"
else
  echo "FAIL: --send-back with one path is a usage error: $(tr '\n' '|' <"$WORK/out")"
  fails=$((fails + 1))
fi

echo "fails: $fails"
[ "$fails" -eq 0 ]
