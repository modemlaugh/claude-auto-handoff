#!/usr/bin/env bash
# canary-goal-record — can auto-handoff still read a /goal from a transcript?
#
# at a clear, the mod sets a live /goal again from the session transcript's
# latest goal record: a format claude code does not document. this
# runs one short session in tmux with no plugin: a goal that is met, then a
# goal that is cleared. bin/goal-record-check.py then reads the transcript
# with the mod's own host script and patterns, from the mod's register.ts,
# and passes when every record has a shape the mod knows, the script finds
# the latest record at each one, each goal reads as set and then met or
# cleared with its exact condition, no goal is live at the end, and no other
# session's message reached the run (the session refuses them).
#
# run it after a claude code update, before a clear crosses under a goal on
# that version. a fail means the mod compacts instead of clearing under a
# goal (it cannot read the goal), or worse, reads the goal wrong: fix the
# mod's reading first. it costs one short haiku session (about two minutes).
#
# usage: bin/canary-goal-record.sh [--mod <dir>] [<git-ref>]
#        the mod comes from <git-ref> (default main) by git archive, or from
#        <dir> as it stands.
# env:   CANARY_TMP (default a fresh mktemp dir), CANARY_MODEL (default
#        haiku), CANARY_WAIT (seconds for the first goal, default 240)
# exit:  0 = pass; 1 = fail (the reason is printed); 2 = a setup error.

set -u
cd "$(dirname "$0")/.." || exit 2
REPO=$(pwd)
mod=""
ref="main"
usage() { echo "usage: $0 [--mod <dir>] [<git-ref>]" >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --mod) [ $# -ge 2 ] && [ -n "$2" ] || usage; mod=$2; shift 2 ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) ref="$1"; shift ;;
  esac
done
WORK="${CANARY_TMP:-$(mktemp -d)}"
MODEL="${CANARY_MODEL:-haiku}"
WAIT="${CANARY_WAIT:-240}"
CONFIG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
mkdir -p "$WORK" || exit 2

if [ -z "$mod" ]; then
  mkdir -p "$WORK/src" || exit 2
  git -C "$REPO" archive "$ref" handoff | tar -x -C "$WORK/src" || { echo "could not export $ref" >&2; exit 2; }
  mod="$WORK/src/handoff"
fi
[ -f "$mod/hooks/register.ts" ] || { echo "no mod at $mod" >&2; exit 2; }

# the project: a scratch git repository. no plugin: the records are claude
# code's own.
proj="$WORK/proj"
[ -e "$proj" ] && { echo "exists: $proj" >&2; exit 2; }
mkdir -p "$proj/.claude" || exit 2
# the session drops other sessions' messages: it is listed as a peer, and a
# message sent to every listed session would be one more queued input.
# from project settings, refuse applies over every other source.
printf '{"crossSessionInbound":"refuse"}\n' >"$proj/.claude/settings.json"
printf '# scratch\n\nA scratch folder for the goal-record canary.\n' >"$proj/README.md"
(cd "$proj" && git init -q && git add README.md .claude && git commit -q -m "canary: start") || exit 2
proj=$(cd "$proj" && pwd -P)
# a project's transcript folder: its path with every character but a letter
# or a digit turned into "-".
tdir="$CONFIG/projects/$(printf '%s' "$proj" |sed 's#[^a-zA-Z0-9]#-#g')"
session="canary-record-$$"
version=$(claude --version 2>/dev/null |awk '{print $1}')
say() { echo "$(date +%H:%M:%S) $*"; }
# shellcheck disable=SC2012 # ls -t picks the newest; the names are session ids
transcript() { ls -t "$tdir"/*.jsonl 2>/dev/null |head -1; }
# shellcheck disable=SC2329 # the EXIT trap runs it
cleanup() { tmux kill-session -t "$session" 2>/dev/null; }
trap cleanup EXIT

tmux new-session -d -s "$session" -x 220 -y 50 -c "$proj" \
  "claude --permission-mode default --setting-sources project,local --model $MODEL --allowedTools Read Write" || exit 2
end=$(( $(date +%s) + 60 ))
pane=""
while [ "$(date +%s)" -lt "$end" ]; do
  pane=$(tmux capture-pane -p -t "$session")
  # the trust dialog starts on "No, exit": move to "Yes" before Enter.
  if echo "$pane" |grep -q '❯ Yes, I trust this folder'; then tmux send-keys -t "$session" Enter; sleep 3; continue; fi
  if echo "$pane" |grep -q 'Yes, I trust this folder'; then tmux send-keys -t "$session" Down; sleep 1; continue; fi
  if echo "$pane" |grep -Eq '(manual|auto) mode on'; then break; fi
  sleep 1
done
echo "$pane" |grep -Eq '(manual|auto) mode on' || { echo "the session did not reach its prompt" >&2; exit 2; }
say "session $session on Claude Code $version, model $MODEL, project $proj"

# types a line and presses Enter. claude code can hold a typed text for review
# ("review and press Enter to send"): while the box still shows it, press
# Enter again, at most twice more.
send() {
  tmux send-keys -t "$session" C-u; sleep 0.3
  tmux send-keys -t "$session" -l "$1"; sleep 1.5
  tmux send-keys -t "$session" Enter; sleep 2
  for _ in 1 2; do
    tmux capture-pane -p -t "$session" |grep -E '^❯' |tail -1 |grep -qF "${1:0:20}" || return 0
    tmux send-keys -t "$session" Enter; sleep 2
  done
}

# waits until the pane shows no turn at work for 6 seconds, or $1 seconds.
idle() {
  local end=$(( $(date +%s) + $1 )) calm=0
  while [ "$(date +%s)" -lt "$end" ]; do
    if tmux capture-pane -p -t "$session" |grep -Eq 'esc to interrupt|running Stop hook|Compacting'; then calm=0; else calm=$((calm + 1)); fi
    [ "$calm" -ge 3 ] && return 0
    sleep 2
  done
  return 1
}

# the number of goal records that say met.
met() { local t; t=$(transcript); [ -n "$t" ] || { echo 0; return; }; grep -F '"attachment":{"type":"goal_status"' "$t" |grep -c '"met":true'; }

# the first goal: met in a turn or two. it names the Write tool: the session
# allows Read and Write only, and a shell write would wait at a permission
# prompt, where the next send would answer it.
achieved='a.txt in this folder holds the word ONE, written with the Write tool'
send "/goal $achieved"
say "first goal set; waiting up to ${WAIT}s for it to be met"
end=$(( $(date +%s) + WAIT ))
until [ "$(met)" -ge 1 ] || [ "$(date +%s)" -ge "$end" ]; do sleep 3; done
if [ "$(met)" -lt 1 ]; then
  say "FAIL: the first goal was not met in ${WAIT}s, so the rest cannot run; the pane:"
  tmux capture-pane -p -t "$session" |grep -v '^\s*$' |tail -12
  exit 1
fi
idle 60 || say "the session did not go idle after the first goal"

# the second goal: interrupted, then cleared.
cleared='reply with the single word ONE in each of six separate turns'
send "/goal $cleared"
sleep 6
tmux send-keys -t "$session" Escape; sleep 1; tmux send-keys -t "$session" Escape
idle 60 || say "the session did not go idle after the interrupt"
send "/goal clear"
end=$(( $(date +%s) + 60 ))
until [ "$(met)" -ge 2 ] || [ "$(date +%s)" -ge "$end" ]; do sleep 2; done
sleep 3
t=$(transcript)
[ -n "$t" ] || { echo "no transcript in $tdir" >&2; exit 2; }
say "transcript $t"
if python3 "$REPO/bin/goal-record-check.py" "$mod/hooks/register.ts" "$t" "$achieved" "$cleared"; then
  say "PASS on Claude Code $version (work dir: $WORK)"
  exit 0
fi
say "FAIL on Claude Code $version (work dir: $WORK)"
exit 1
