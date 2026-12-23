#!/usr/bin/env bash
# tests for how the canaries end when the session's model waits at a
# permission prompt: it ran a tool the session does not allow. that says
# nothing about the mod, so the canary must stop with no verdict (exit 2),
# not time out into a fail (exit 1), at its first look after the prompt
# shows, and no key it sends may reach the prompt: Enter would answer it,
# Escape would dismiss it. with no prompt, or with a sentence that only names
# one, the fail stands.
#
# stubs stand in for claude, tmux, sleep and date, so no case starts a live
# session or waits: sleep moves a clock in the case's state folder, and date
# reads it. so each case runs the same on any load. the tmux stub draws the
# pane from that folder: ready at first, then, from the case's moment on (its
# seconds after the trigger text is typed), the pane the case gives. it logs
# each key with the clock, and each look that draws the case's pane (or
# fails) with the clock. it also writes what the canaries wait for to a
# transcript: one finished turn when the goal-path canary's setup prompt is
# typed, and, where a case asks for it, the goal-record canary's first goal
# met, so that canary reaches its later waits. where a case asks for it, the
# pane shows a turn at work from the trigger until the case's pane shows.
# the stub acts as a tmux server that runs already with another config: the
# transcript lands in the run's config only when the session's command sets
# it, as a real server gives a new session its own environment.

set -u
cd "$(dirname "$0")/.." || exit 1
# git reads none of the host's config: a signing setup there fails (or
# prompts at) the scratch project's commit. the identity is given here.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT

mkdir -p "$WORK/stub"
cat >"$WORK/stub/claude" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = --version ] && { echo "9.9.9 (Claude Code)"; exit 0; }
exit 1
EOF
cat >"$WORK/stub/sleep" <<'EOF'
#!/usr/bin/env bash
c=$(cat "$STUB_STATE/clock")
awk -v c="$c" -v a="${1:-0}" 'BEGIN { printf "%.3f\n", c + a }' >"$STUB_STATE/clock"
EOF
cat >"$WORK/stub/date" <<'EOF'
#!/usr/bin/env bash
c=$(cat "$STUB_STATE/clock")
case "${1:-}" in
  +%s) awk -v c="$c" 'BEGIN { printf "%d\n", 1700000000 + c }' ;;
  +%H:%M:%S) echo "t+$c" ;;
  *) exec /bin/date "$@" ;;
esac
EOF
cat >"$WORK/stub/tmux" <<'EOF'
#!/usr/bin/env bash
s=$STUB_STATE
clock=$(cat "$s/clock")
# the session writes its transcript in its own config: the one its command
# sets, else claude code's default under HOME (the case's own folder).
transcript() {
  local t c
  c=$(cat "$s/session-config" 2>/dev/null)
  t="${c:-$HOME/.claude}/projects/$(sed 's#[^a-zA-Z0-9]#-#g' <"$s/dir")"
  mkdir -p "$t" && echo "$1" >>"$t/run.jsonl"
}
shown() {
  [ -e "$s/trigger-at" ] &&
    awk -v c="$clock" -v t="$(cat "$s/trigger-at")" -v a="$(cat "$s/at")" 'BEGIN { exit !(c >= t + a) }'
}
case "${1:-}" in
  new-session)
    printf '%s\n' "$*" >"$s/command"
    # a tmux server that runs already gives a new session its own
    # environment, not the caller's: here one whose config is another
    # folder. only what the command itself sets before claude reaches the
    # session.
    cmd=${!#}
    CLAUDE_CONFIG_DIR="$s/server-config" sh -c "${cmd%%claude --*}printenv CLAUDE_CONFIG_DIR" >"$s/session-config" || :
    while [ $# -gt 0 ]; do
      if [ "$1" = -c ]; then printf '%s' "$2" >"$s/dir"; fi
      shift
    done
    ;;
  send-keys)
    printf '%s %s\n' "$clock" "$*" >>"$s/keys"
    if [ ! -e "$s/trigger-at" ]; then
      case "$*" in *"$(cat "$s/trigger")"*) echo "$clock" >"$s/trigger-at" ;; esac
    fi
    case "$*" in
      *"-l This is a test of a handoff"*) transcript '{"type":"system","subtype":"turn_duration"}' ;;
      *"-l /goal a.txt in this folder holds"*)
        [ -e "$s/met-first" ] && transcript '{"attachment":{"type":"goal_status","met":true}}' ;;
    esac
    ;;
  capture-pane)
    if [ -e "$s/capture-fails" ] && [ -e "$s/trigger-at" ]; then echo "$clock" >>"$s/looks"; exit 1; fi
    if shown; then
      echo "$clock" >>"$s/looks"
      cat "$s/pane"
    elif [ -e "$s/busy" ] && [ -e "$s/trigger-at" ]; then
      echo ' ✻ Working… (esc to interrupt)'
    else
      echo '  ⏵⏵ manual mode on'
    fi
    ;;
  has-session) [ -e "$s/gone" ] && [ -e "$s/trigger-at" ] && exit 1 ;;
  kill-session) ;;
  *) exit 1 ;;
esac
exit 0
EOF
chmod +x "$WORK/stub/claude" "$WORK/stub/sleep" "$WORK/stub/date" "$WORK/stub/tmux"

# two permission prompts captured from claude code 2.1.301 on 2026-10-16 (a
# shell command, and a read outside the project), with their dashed rules
# and the session's folder cut.
BASH_PROMPT=' Bash command
 Tip: auto mode handles these prompts for you — choose "switch to auto mode" below
 Create newdir and touch file x inside it
 mkdir newdir && touch newdir/x
 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don'"'"'t ask again for mkdir newdir and touch newdir/x commands in /tmp/proj
   3. Yes, and switch to auto mode · auto mode handles these prompts for you
   4. No
 Esc to cancel · Tab to amend'
READ_PROMPT=' Read file
 Read(/etc/hosts)
 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, allow reading from /etc and /private/etc during this session
   3. No
 Esc to cancel · Tab to amend'
# a Write outside the project, the one prompt the canaries' write rule can
# open: captured from claude code 2.1.319 on 2026-11-06, with its dashed
# rules cut and its paths shortened. the binary asks "create", "overwrite"
# or "write to" for a Write, and "make this edit to" for an Edit; the Edit
# form's layout is assumed to be the Write form's.
WRITE_PROMPT=' Create file
 ../outside/x.txt
  1 ONE
 Do you want to create x.txt?
 ❯ 1. Yes
   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session; Yes, and always allow access to
      /tmp/outside for this session (shift+tab)
   3. No
 Esc to cancel · Tab to amend'
EDIT_PROMPT=' Edit file
 ../outside/x.txt
  1 -ONE
  1 +TWO
 Do you want to make this edit to x.txt?
 ❯ 1. Yes
   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session
   3. No
 Esc to cancel · Tab to amend'
# the same two dialogs as claude code 2.1.354 to 2.1.356 draw them: the last
# line in lower case, its two parts the other way round. captured from
# 2.1.356 on 2026-12-22, with the dashed rules cut and the paths shortened.
BASH_PROMPT_NEW=' Bash command
 mkdir newdir && touch newdir/x
 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don'"'"'t ask again for mkdir newdir * and touch newdir/x commands in /tmp/proj
   3. Yes, and switch to auto mode · auto mode handles these prompts for you
   4. No
 tab to amend · esc to cancel'
WRITE_PROMPT_NEW=' Create file
 ../outside/b.txt
  1 ONE
 Do you want to create b.txt?
 ❯ 1. Yes
   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session; Yes, and always allow access to
      /tmp/outside for this session (shift+tab)
   3. No
 tab to amend · esc to cancel'
# the prompt under the typed goal's own line: claude code draws a sent
# prompt with a leading "❯" (seen in the same capture), so a box check that
# finds the goal on its last "❯" line would press Enter again, into it.
ECHOED="❯ /goal a.txt in this folder holds the word ONE, written with the Write tool
$READ_PROMPT"
AT_WORK=' ✻ Working… (esc to interrupt)'
# a shell prompt with a note between its question and its options: the
# 2.1.301 binary can draw a dim line there (its text key:
# card.standing_unavailable). the note's words are made up; its place is the
# binary's.
NOTE_PROMPT=' Bash command
 mkdir newdir && touch newdir/x
 Do you want to proceed?
 No standing rule can be offered for this command.
 ❯ 1. Yes
   2. No
 Esc to cancel · Tab to amend'
# the prompt box and the mode line under it: how a pane with no dialog
# ends (a dialog takes the box's place).
BOX=$'\n────────────────\n❯ \n────────────────\n  ⏵⏵ manual mode on'
# dialogs that are not a permission prompt: a Yes/No question of another
# kind (made up); and the thinking-mode confirmation, the permission
# question with no options under it (its words are the 2.1.301 binary's,
# its layout assumed).
OTHER_DIALOG=' Clear conversation
 Start over with an empty context?
 ❯ 1. Yes
   2. No
 Esc to cancel'
THINKING_CONFIRM=' Toggle thinking mode
 Enable or disable thinking for this session.
 Changing thinking mode mid-conversation will increase latency and may reduce quality. For best results, set this at the start of a session.
 Do you want to proceed?
 Enter to confirm · Esc to cancel'
# the same confirmation with its last line the other way round (made up), so
# that it starts as a permission prompt's does: only the missing Yes option
# tells the two apart.
CONFIRM_ESC_FIRST="${THINKING_CONFIRM%$'\n'*}
 Esc to cancel · Enter to confirm"
# sentences of the model's that name a prompt's words: no prompt. each case
# draws them above the prompt box.
PROSE_ASKS='⏺ I can write a.txt with the Write tool.
  Do you want to proceed?'
PROSE_YES='⏺ The Bash tool requires approval here, so I will use the Write tool instead.
  Yes, a.txt holds the word ONE.'
# the two in one pane, either way round; and the question, then a question
# of the model's own with a bare Yes under it.
PROSE_BOTH="$PROSE_ASKS
$PROSE_YES"
PROSE_BOTH_REVERSED="$PROSE_YES
$PROSE_ASKS"
PROSE_OWN_QUESTION='⏺ Does a.txt hold the word ONE?
  Yes'
PROSE_ASKS_OWN="$PROSE_ASKS
$PROSE_OWN_QUESTION"
# the model's sentences that name the question and a Yes, in a pane with no
# dialog whose text says "esc to cancel" too: once above the prompt box, and
# once on the pane's last line, the mode line (made up).
PROSE_ESC_ABOVE="$PROSE_BOTH
⏺ In that dialog, press tab to amend · esc to cancel$BOX"
PROSE_ESC_LAST="$PROSE_BOTH$BOX · esc to cancel"
# that bare Yes above that confirmation: the Yes is not under its question.
YES_THEN_CONFIRM="$PROSE_OWN_QUESTION
$CONFIRM_ESC_FIRST"
# the typed /goal command; the goal-path setup prompt names /goal in its text.
GOAL='-l /goal '

# check <case> <canary> <pane> <exit> <line> <trigger> [met-first]
#   [at=<seconds>] [capture-fails] [gone] [busy] — runs the canary on the stubs, with <pane>
# drawn from <seconds> (default 0) after <trigger> is typed; passes when it
# exits <exit> and its output holds <line>, the no-verdict line only on exit
# 2, and on exit 2 the trigger was typed, the canary stopped at the one look
# that drew the prompt, within 6 seconds of its showing (its longest step
# without a look), and it sent no key from the moment it showed.
# met-first: the goal-record canary's first goal is met. capture-fails: every
# pane capture after the trigger fails (it stops at the first), while the
# session lives. gone: so does the session (claude code exited). busy: a turn
# is at work from the trigger until <pane> shows.
n=0
pids=()
check() {
  n=$((n + 1))
  verdict "$@" >"$WORK/$(printf '%02d' "$n").result" &
  pids+=("$!")
}
verdict() {
  local name=$1 canary=$2 pane=$3 want=$4 line=$5 trigger=$6 code opt at=0 appear
  local state="$WORK/$name.state"
  mkdir -p "$state"
  printf '%s\n' "$pane" >"$state/pane"
  printf '%s' "$trigger" >"$state/trigger"
  echo 0 >"$state/clock"
  for opt in "${@:7}"; do
    case "$opt" in
      met-first) : >"$state/met-first" ;;
      capture-fails) : >"$state/capture-fails" ;;
      gone) : >"$state/capture-fails"; : >"$state/gone" ;;
      busy) : >"$state/busy" ;;
      at=*) at=${opt#at=} ;;
    esac
  done
  echo "$at" >"$state/at"
  PATH="$WORK/stub:$PATH" STUB_STATE="$state" CLAUDE_CONFIG_DIR="$WORK/$name.config" \
    HOME="$WORK/$name.home" CANARY_TMP="$WORK/$name.work" CANARY_WAIT=6 \
    timeout 120 bash "$canary" --mod "$PWD/handoff" >"$WORK/$name.out" 2>&1
  code=$?
  if [ "$code" -ne "$want" ]; then
    echo "FAIL: $name (exit $code, want $want; 124 is the timeout): $(tail -3 "$WORK/$name.out" |tr '\n' '|')"
    return
  elif ! grep -qF "$line" "$WORK/$name.out"; then
    echo "FAIL: $name (no line \"$line\"): $(tail -3 "$WORK/$name.out" |tr '\n' '|')"
    return
  elif [ "$want" -ne 2 ]; then
    if grep -qF 'no verdict' "$WORK/$name.out"; then echo "FAIL: $name (a no-verdict line with no prompt)"; else echo "PASS: $name"; fi
    return
  fi
  # a stop before the trigger would pass every later-stage case unseen.
  if [ ! -e "$state/trigger-at" ]; then
    echo "FAIL: $name (it stopped before its trigger was typed)"
    return
  fi
  # the clock stands where the canary stopped: nothing it runs on its way
  # out sleeps. with capture-fails, the trigger's moment stands for the
  # prompt's, and the look that fails stands for the look that draws it.
  appear=$(awk -v t="$(cat "$state/trigger-at")" -v a="$at" 'BEGIN { printf "%.3f", t + a }')
  stop=$(cat "$state/clock")
  if [ ! -s "$state/looks" ]; then
    echo "FAIL: $name (it stopped, but never drew the prompt)"
    return
  elif [ "$(grep -c '' "$state/looks")" -ne 1 ]; then
    echo "FAIL: $name (it looked again after the look that drew the prompt: looks at $(tr '\n' ' ' <"$state/looks")s)"
    return
  elif ! awk -v s="$stop" -v l="$(cat "$state/looks")" -v p="$appear" 'BEGIN { exit !(s - l < 0.001 && l - s < 0.001 && s - p <= 6) }'; then
    echo "FAIL: $name (the prompt showed at $appear s, the look that drew it was at $(cat "$state/looks") s, and it stopped at $stop s)"
    return
  fi
  # no key from the moment the prompt showed. awk exits 3 on one, 4 when the
  # log lacks the trigger, 0 on none; anything else (an unreadable log) is
  # no proof either way.
  [ -f "$state/keys" ] && [ -r "$state/keys" ] || { echo "FAIL: $name (no key log to check)"; return; }
  awk -v t="$trigger" -v p="$appear" 'f && $1 + 0 >= p + 0 { printf "%s|", $0; bad = 1 } !f && index($0, t) { f = 1 } END { if (!f) exit 4; exit bad ? 3 : 0 }' "$state/keys" >"$state/late-keys"
  case $? in
    0) echo "PASS: $name" ;;
    3) echo "FAIL: $name (a key reached the prompt: $(cat "$state/late-keys"))" ;;
    4) echo "FAIL: $name (the key log holds no trigger)" ;;
    *) echo "FAIL: $name (the key log could not be read)" ;;
  esac
}

NO_VERDICT='no verdict: a tool call waits at a permission prompt'
REC=bin/canary-goal-record.sh
PATHC=bin/canary-goal-path.sh
# the goal-record canary's moments: the first goal is typed at 0.3 s; it
# looks at +1.5 (then Enter), +3.5 (the box check), then every 3 s to the
# first goal's deadline (its last look at +9.5); idle looks every 2 s. the
# second goal is typed at 8.1 s with met-first: looks at +1.5, +3.5, +9.5
# (then Escape), +10.5 (then Escape). the clear is typed at 22.9 s: looks at
# +1.5, +3.5, then every 2 s to +63.5, and one at +66.5 after the checker.
check "goal-record: a prompt as the first goal is typed gets no Enter" $REC "$READ_PROMPT" 2 "$NO_VERDICT" "$GOAL"
check "goal-record: a prompt under the typed goal gets no second Enter" $REC "$ECHOED" 2 "$NO_VERDICT" "$GOAL" at=2
check "goal-record: a prompt in the first goal's wait is no verdict" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-record: a prompt at the first goal's deadline is no verdict" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=8
check "goal-record: a prompt while it waits for idle is no verdict" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l /goal a.txt' met-first at=4.5
check "goal-record: a prompt as the second goal is typed gets no Enter" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l /goal reply' met-first
check "goal-record: a prompt before the interrupt gets no Escape" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l /goal reply' met-first at=5
check "goal-record: a prompt between the two Escapes gets no second Escape" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l /goal reply' met-first at=10
check "goal-record: a prompt in the clear's wait is no verdict" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l /goal clear' met-first at=5
check "goal-record: a prompt after the clear's wait is no verdict, not a fail" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l /goal clear' met-first at=65
check "goal-record: a pane it cannot read is no verdict" $REC "$AT_WORK" 2 'no verdict: the pane could not be read' "$GOAL" capture-fails
check "goal-record: a session that ends is a fail" $REC "$AT_WORK" 1 'FAIL: the session ended' "$GOAL" gone
check "goal-record: with no prompt, the timeout is a fail" $REC "$AT_WORK" 1 'the first goal was not met' "$GOAL"
check "goal-record: a sentence that asks the question is no prompt" $REC "$PROSE_ASKS$BOX" 1 'the first goal was not met' "$GOAL"
check "goal-record: a sentence that names an approval and says yes is no prompt" $REC "$PROSE_YES$BOX" 1 'the first goal was not met' "$GOAL"
# the box is cleared for the second goal at 7.8 s, and the goal typed at 8.1.
check "goal-record: a prompt as the box is cleared gets no typed goal" $REC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l /goal a.txt' met-first at=7.6
check "goal-record: a note between the question and the options is still a prompt" $REC "$NOTE_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-record: the question and a sentence that says yes are no prompt" $REC "$PROSE_BOTH$BOX" 1 'the first goal was not met' "$GOAL"
check "goal-record: the sentence that says yes, then the question, is no prompt" $REC "$PROSE_BOTH_REVERSED$BOX" 1 'the first goal was not met' "$GOAL"
check "goal-record: the question, then the model's own question and a bare yes, is no prompt" $REC "$PROSE_ASKS_OWN$BOX" 1 'the first goal was not met' "$GOAL"
check "goal-record: a dialog that asks another question is no prompt" $REC "$OTHER_DIALOG" 1 'the first goal was not met' "$GOAL"
check "goal-record: the question with no Yes option under it is no prompt" $REC "$THINKING_CONFIRM" 1 'the first goal was not met' "$GOAL"
check "goal-record: the question with no Yes option under it, over a prompt's last line, is no prompt" $REC "$CONFIRM_ESC_FIRST" 1 'the first goal was not met' "$GOAL"
check "goal-record: a Yes above the question is no prompt" $REC "$YES_THEN_CONFIRM" 1 'the first goal was not met' "$GOAL"
check "goal-record: a Write outside the project in the first goal's wait is no verdict" $REC "$WRITE_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-record: an Edit outside the project in the first goal's wait is no verdict" $REC "$EDIT_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-record: a shell prompt in the later form is no verdict" $REC "$BASH_PROMPT_NEW" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-record: a Write outside the project in the later form is no verdict" $REC "$WRITE_PROMPT_NEW" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-record: esc to cancel in a sentence above the box is no prompt" $REC "$PROSE_ESC_ABOVE" 1 'the first goal was not met' "$GOAL"
check "goal-record: esc to cancel on the mode line is no prompt" $REC "$PROSE_ESC_LAST" 1 'the first goal was not met' "$GOAL"
# the goal-path canary's moments: the setup prompt is typed at 0.3 s; it
# looks at +1.5 (then Enter) and +3.5 (the send's look for a held line, then
# the answer's), and every 2 s while a turn works. the goal is typed at
# 4.1 s: looks at +1.5 (then Enter), +3.5, +6.5, +9.5 (past its deadline),
# and +14.5, after the checker.
check "goal-path: a prompt as the setup prompt is typed gets no Enter" $PATHC "$READ_PROMPT" 2 "$NO_VERDICT" '-l This is a test'
check "goal-path: a prompt at the setup prompt's answer is no verdict" $PATHC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l This is a test' at=2
# the send's last look is at +3.5, with the turn at work: the wait for the
# answer looks at +5.5.
check "goal-path: a prompt while the setup prompt's turn works is no verdict" $PATHC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l This is a test' busy at=4
check "goal-path: a prompt in the goal's wait is no verdict" $PATHC "$READ_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-path: a prompt at the goal's deadline is no verdict" $PATHC "$BASH_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=8
check "goal-path: a prompt after the goal's wait is no verdict, not a fail" $PATHC "$BASH_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=11
check "goal-path: a pane it cannot read is no verdict" $PATHC "$AT_WORK" 2 'no verdict: the pane could not be read' "$GOAL" capture-fails
check "goal-path: a session that ends is a fail" $PATHC "$AT_WORK" 1 'FAIL: the session ended' "$GOAL" gone
check "goal-path: with no prompt, the check fails" $PATHC "$AT_WORK" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: a sentence that asks the question is no prompt" $PATHC "$PROSE_ASKS$BOX" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: a sentence that names an approval and says yes is no prompt" $PATHC "$PROSE_YES$BOX" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
# the box is cleared for the goal at 3.8 s, and the goal typed at 4.1.
check "goal-path: a prompt as the box is cleared gets no typed goal" $PATHC "$BASH_PROMPT" 2 "$NO_VERDICT" '-l This is a test' at=3.6
check "goal-path: a note between the question and the options is still a prompt" $PATHC "$NOTE_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-path: the question and a sentence that says yes are no prompt" $PATHC "$PROSE_BOTH$BOX" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: the sentence that says yes, then the question, is no prompt" $PATHC "$PROSE_BOTH_REVERSED$BOX" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: the question, then the model's own question and a bare yes, is no prompt" $PATHC "$PROSE_ASKS_OWN$BOX" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: a dialog that asks another question is no prompt" $PATHC "$OTHER_DIALOG" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: the question with no Yes option under it is no prompt" $PATHC "$THINKING_CONFIRM" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: the question with no Yes option under it, over a prompt's last line, is no prompt" $PATHC "$CONFIRM_ESC_FIRST" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: a Yes above the question is no prompt" $PATHC "$YES_THEN_CONFIRM" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: a Write outside the project in the goal's wait is no verdict" $PATHC "$WRITE_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-path: an Edit outside the project in the goal's wait is no verdict" $PATHC "$EDIT_PROMPT" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-path: a shell prompt in the later form is no verdict" $PATHC "$BASH_PROMPT_NEW" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-path: a Write outside the project in the later form is no verdict" $PATHC "$WRITE_PROMPT_NEW" 2 "$NO_VERDICT" "$GOAL" at=5
check "goal-path: esc to cancel in a sentence above the box is no prompt" $PATHC "$PROSE_ESC_ABOVE" 1 'FAIL on Claude Code 9.9.9' "$GOAL"
check "goal-path: esc to cancel on the mode line is no prompt" $PATHC "$PROSE_ESC_LAST" 1 'FAIL on Claude Code 9.9.9' "$GOAL"

# every case must end in its verdict: a worker that dies leaves no line.
fails=0
for pid in "${pids[@]}"; do
  wait "$pid" || { echo "FAIL: a case's worker exited nonzero"; fails=$((fails + 1)); }
done

# the goal-record canary's session has neither the shell nor the search
# tools: its goal needs only Write.
cmd="$WORK/goal-record: a prompt as the first goal is typed gets no Enter.state/command"
if grep -q -- '--disallowedTools Bash Glob Grep' "$cmd"; then
  echo "PASS: goal-record: the session denies the shell and the search tools" >"$WORK/99.result"
else
  echo "FAIL: goal-record: the session denies the shell and the search tools (command: $(cat "$cmd"))" >"$WORK/99.result"
fi

seen=0
for result in "$WORK"/*.result; do
  seen=$((seen + 1))
  cat "$result"
  if [ "$(grep -c '' "$result")" -ne 1 ] || ! grep -qE '^(PASS|FAIL): ' "$result"; then
    echo "FAIL: $(basename "$result") holds no single verdict"
    fails=$((fails + 1))
  elif grep -q '^FAIL' "$result"; then
    fails=$((fails + 1))
  fi
done
[ "$seen" -eq $((n + 1)) ] || { echo "FAIL: $seen verdicts for $((n + 1)) checks"; fails=$((fails + 1)); }
echo "fails: $fails"
[ "$fails" -eq 0 ]
