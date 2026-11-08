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
# exit:  0 = pass; 1 = fail (the reason is printed); 2 = a setup error or no verdict.

set -u
cd "$(dirname "$0")/.." || exit 2
REPO=$(pwd)
# shellcheck source=bin/canary-lib.sh
. "$REPO/bin/canary-lib.sh" || exit 2
usage() { echo "usage: $0 [--mod <dir>] [<git-ref>]" >&2; exit 2; }
canary_args 24 "$@"
canary_setup 240
# no plugin in the project: the records are claude code's own.
scratch_project "goal-record canary"
canary_session canary-record
version=$(claude --version 2>/dev/null |awk '{print $1}')

# the session writes in its project only: a write anywhere else waits at a
# permission prompt, so the run ends with no verdict instead of a stray file.
open_session "claude --permission-mode default --setting-sources project,local --model $MODEL --allowedTools Read $(write_rules) --disallowedTools Bash Glob Grep"
say "session $session on Claude Code $version, model $MODEL, project $proj"

# waits until the pane shows no turn at work for 6 seconds, or $1 seconds.
idle() {
  local end=$(( $(date +%s) + $1 )) calm=0
  while :; do
    stop_if_prompted; if echo "$pane" |grep -Eq 'esc to interrupt|running Stop hook|Compacting'; then calm=0; else calm=$((calm + 1)); fi
    [ "$calm" -ge 3 ] && return 0
    [ "$(date +%s)" -lt "$end" ] || return 1
    sleep 2
  done
}

# the number of goal records that say met.
met() { local t; t=$(transcript); [ -n "$t" ] || { echo 0; return; }; grep -F '"attachment":{"type":"goal_status"' "$t" |grep -c '"met":true'; }

# the first goal: met in a turn or two. it names the Write tool: the session
# allows Read, and writes in its project only, and denies the shell and the
# search tools (a search outside the folder asks to read there). any other
# tool, or a write outside the project, would wait at a permission prompt,
# and the run would end with no verdict.
achieved='a.txt in this folder holds the word ONE, written with the Write tool'
send "/goal $achieved"
say "first goal set; waiting up to ${WAIT}s for it to be met"
end=$(( $(date +%s) + WAIT ))
while :; do stop_if_prompted; [ "$(met)" -ge 1 ] && break; [ "$(date +%s)" -lt "$end" ] || break; sleep 3; done
if [ "$(met)" -lt 1 ]; then
  say "FAIL: the first goal was not met in ${WAIT}s, so the rest cannot run; the pane:"
  tmux capture-pane -p -t "$session" |grep -v '^\s*$' |tail -12
  exit 1
fi
idle 60 || say "the session did not go idle after the first goal"

# the second goal: interrupted, then cleared.
cleared='reply with the single word ONE in each of six separate turns'
send "/goal $cleared"
# Escape would dismiss a permission prompt: look for one first.
sleep 6; stop_if_prompted
tmux send-keys -t "$session" Escape; sleep 1; stop_if_prompted; tmux send-keys -t "$session" Escape
idle 60 || say "the session did not go idle after the interrupt"
send "/goal clear"
end=$(( $(date +%s) + 60 ))
while :; do stop_if_prompted; [ "$(met)" -ge 2 ] && break; [ "$(date +%s)" -lt "$end" ] || break; sleep 2; done
sleep 3
t=$(transcript)
[ -n "$t" ] || { echo "no transcript in $tdir" >&2; exit 2; }
say "transcript $t"
repo_unchanged || { say "FAIL on Claude Code $version (work dir: $WORK)"; exit 1; }
if python3 "$REPO/bin/goal-record-check.py" "$mod/hooks/register.ts" "$t" "$achieved" "$cleared"; then
  say "PASS on Claude Code $version (work dir: $WORK)"
  exit 0
fi
stop_if_prompted  # a prompt that showed after the last wait: no verdict, not a fail
say "FAIL on Claude Code $version (work dir: $WORK)"
exit 1
