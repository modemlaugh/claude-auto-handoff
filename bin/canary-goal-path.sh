#!/usr/bin/env bash
# canary-goal-path — does auto-handoff still set a /goal's check aside?
#
# the mod relies on a path claude code does not document: a /goal's check
# reaches a plugin's classic.Stop hook as a block, and a block the mod
# removes there ends the turn, so an armed handoff crosses. this runs one
# short session in tmux: a goal that needs two files, a handoff armed after
# the first. it passes when the handoff crossed at the goal's first check,
# claude never saw the goal's message before the crossing, the next context
# finished the goal, and no other session's message reached the run (the
# session refuses them; bin/goal-path-check.py is the verdict). on a
# pass the mod itself records the version in
# the plugin's store, which ends its version note; the script checks that
# the record landed.
#
# run it after a claude code update, or when the mod says the /goal support
# is not verified on this version, or that a turn went on after a handoff
# was armed. it costs one short haiku session (about three minutes).
#
# --send-back runs the case in which the goal sends claude back before the
# arm: in the goal's first turn claude runs one subagent and writes the
# first file, the goal sends it back, and only then does it arm. the
# subagent's run is a turn of its own inside the main one, and the mod must
# still know the main turn when claude arms. the checker's --send-back mode
# is the verdict.
#
# usage: bin/canary-goal-path.sh [--mod <dir>] [--send-back] [<git-ref>]
#        the mod comes from <git-ref> (default main) by git archive, or from
#        <dir> as it stands.
# env:   CANARY_TMP (default a fresh mktemp dir), CANARY_MODEL (default
#        haiku), CANARY_WAIT (seconds for the goal, default 480)
# exit:  0 = pass; 1 = fail (the reason is printed); 2 = a setup error or no verdict.

set -u
cd "$(dirname "$0")/.." || exit 2
REPO=$(pwd)
# shellcheck source=bin/canary-lib.sh
. "$REPO/bin/canary-lib.sh" || exit 2
mod=""
ref="main"
sendback=0
usage() { echo "usage: $0 [--mod <dir>] [--send-back] [<git-ref>]" >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    # a --mod with no value is refused: shift 2 with one argument left
    # shifts nothing, and the loop would never end.
    --mod) [ $# -ge 2 ] && [ -n "$2" ] || usage; mod=$2; shift 2 ;;
    --send-back) sendback=1; shift ;;
    -h|--help) sed -n '2,33p' "$0"; exit 0 ;;
    *) ref="$1"; shift ;;
  esac
done
WORK="${CANARY_TMP:-$(mktemp -d)}"
MODEL="${CANARY_MODEL:-haiku}"
WAIT="${CANARY_WAIT:-480}"
CONFIG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
mkdir -p "$WORK" || exit 2

if [ -z "$mod" ]; then
  mkdir -p "$WORK/src" || exit 2
  git -C "$REPO" archive "$ref" handoff | tar -x -C "$WORK/src" || { echo "could not export $ref" >&2; exit 2; }
  mod="$WORK/src/handoff"
fi
[ -f "$mod/hooks/register.ts" ] || { echo "no mod at $mod" >&2; exit 2; }

# the project: a scratch git repository holding the mod as a project skill.
proj="$WORK/proj"
[ -e "$proj" ] && { echo "exists: $proj" >&2; exit 2; }
mkdir -p "$proj/.claude/skills" || exit 2
cp -R "$mod" "$proj/.claude/skills/handoff" || exit 2
# the session drops other sessions' messages: it is listed as a peer, and a
# message sent to every listed session would be one more queued input.
# from project settings, refuse applies over every other source.
printf '{"crossSessionInbound":"refuse"}\n' >"$proj/.claude/settings.json"
printf '# scratch\n\nA scratch folder for the goal-path canary.\n' >"$proj/README.md"
(cd "$proj" && git init -q && git add README.md .claude && git commit -q -m "canary: start") || exit 2
proj=$(cd "$proj" && pwd -P)
tdir=$(transcript_folder "$proj")
session="canary-goal-$$"
# the store's record must come from this run, not an earlier one.
started_ms=$(( $(date +%s) * 1000 ))
version=$(claude --version 2>/dev/null |awk '{print $1}')
cleanup() { tmux kill-session -t "$session" 2>/dev/null; }
trap cleanup EXIT

# --setting-sources project,local: no user hooks or user skills, so only the
# goal and this mod act at a turn end. the send-back case adds the Agent tool.
agent=""
[ "$sendback" -eq 1 ] && agent=" Agent"
tmux new-session -d -s "$session" -x 220 -y 50 -c "$proj" \
  "claude --permission-mode default --setting-sources project,local --model $MODEL --allowedTools mcp__auto-handoff 'Skill(handoff)' Read Write 'Bash(git:*)' 'Bash(sleep:*)' 'Bash(ls:*)'$agent" || exit 2
reach_prompt
kind="the plain case"
[ "$sendback" -eq 1 ] && kind="the send-back case"
say "session $session on Claude Code $version, model $MODEL, project $proj, $kind"

# types a line into the prompt box and sends it. a permission prompt would
# take the typed line and the Enter, so look for one first.
send() {
  tmux send-keys -t "$session" C-u; sleep 0.3; stop_if_prompted
  tmux send-keys -t "$session" -l "$1"; sleep 1.5
  stop_if_prompted; tmux send-keys -t "$session" Enter; sleep 2
}

# waits until the pane is idle after the turn count passes $1, or $2 seconds.
turns() { local t n; t=$(transcript); [ -z "$t" ] && { echo 0; return; }; n=$(grep -c '"subtype":"turn_duration"' "$t"); echo "${n:-0}"; }
idle_after() {
  local base="$1" end=$(( $(date +%s) + $2 ))
  while :; do
    stop_if_prompted; if [ "$(turns)" -gt "$base" ] && ! echo "$pane" |grep -Eq 'esc to interrupt|Compacting|running Stop hook'; then return 0; fi
    [ "$(date +%s)" -lt "$end" ] || return 1
    sleep 2
  done
}

base=$(turns)
# shape compact: this canary proves the compaction's path under a goal. no
# canary covers the clear's path; it is checked only live, by hand. both
# files name the Write tool: the check requires a Write of b.txt, and a shell
# write of either would wait at a permission prompt (no verdict). in the
# send-back case the subagent runs in the foreground: it starts and ends
# inside the main turn, and no notice of its end comes as queued input.
handoff="hand off on your own decision (auto-handoff is on): load the handoff skill with the Skill tool and follow it, with the shape compact. Your continuation prompt should say: Create b.txt containing 'two' with the Write tool. Your retention hint can be one sentence."
if [ "$sendback" -eq 1 ]; then
  send "This is a test of a handoff under /goal. Do not start now: just reply 'ready'. When the goal starts, do exactly this on your first turn: call the Agent tool once, not in the background, with subagent_type general-purpose and the prompt 'Reply with the single word pong. Use no tools.'; then write a.txt containing 'one' with the Write tool; then end your turn with one short sentence. On that first turn, do not hand off and do not write b.txt. When the goal sends you back to work, $handoff"
else
  send "This is a test of a handoff under /goal. Do not start now: just reply 'ready'. When the goal starts, write a.txt containing 'one' with the Write tool. Then $handoff"
fi
idle_after "$base" 90 || { echo "no answer to the setup prompt" >&2; exit 2; }
send "/goal a.txt and b.txt exist in this folder"
say "goal set; waiting up to ${WAIT}s"
end=$(( $(date +%s) + WAIT ))
while :; do
  stop_if_prompted; t=$(transcript)
  # a met goal's own record; a goal cleared after an error writes met too,
  # but with no condition and reason pair.
  [ -n "$t" ] && grep -q '"type":"goal_status","met":true,"condition"' "$t" && break
  [ "$(date +%s)" -lt "$end" ] || break
  sleep 3
done
sleep 5
t=$(transcript)
[ -n "$t" ] || { echo "no transcript in $tdir" >&2; exit 2; }
say "transcript $t"

# the verdict, from the transcript alone, another session's message included.
if [ "$sendback" -eq 1 ]; then
  python3 "$REPO/bin/goal-path-check.py" --send-back "$t" "$proj"
else
  python3 "$REPO/bin/goal-path-check.py" "$t" "$proj"
fi
verdict=$?
if [ "$verdict" -ne 0 ]; then
  stop_if_prompted  # a prompt that showed after the last wait: no verdict, not a fail
  say "FAIL on Claude Code $version (work dir: $WORK)"
  exit 1
fi

# the mod's own record of the verified version, in the plugin's store.
store_says=$(python3 - "$CONFIG/plugins/store" "$version" "$started_ms" <<'PY'
import glob, json, os, sys
folder, version, started = sys.argv[1], sys.argv[2], int(sys.argv[3])
for path in glob.glob(os.path.join(folder, 'auto-handoff_*.json')):
    try:
        record = json.load(open(path)).get('goal-path') or {}
    except Exception:
        continue
    # recorded during this run: an earlier run's record proves nothing now.
    if record.get('verifiedOn') == version and isinstance(record.get('verifiedAt'), (int, float)) and record['verifiedAt'] >= started:
        print(path)
        break
PY
)
if [ -z "$store_says" ]; then
  say "the path works on Claude Code $version, but no auto-handoff store in $CONFIG/plugins/store recorded it during this run (work dir: $WORK)"
  exit 1
fi
say "PASS on Claude Code $version; the store records it ($store_says; work dir: $WORK)"
