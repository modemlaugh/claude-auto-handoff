# shellcheck shell=bash
# shellcheck disable=SC2154 # REPO, session and the settings may be the caller's, as below
# canary-lib — what the live checks share, sourced by the canaries
# (bin/canary-goal-path.sh, bin/canary-goal-record.sh) and by any other live
# check: each runs one claude code session in tmux and reads its transcript.
# not run on its own.
#
# a canary sets REPO (the repository's root) and defines usage (prints its
# usage line, exit 2), then calls canary_args, canary_setup, scratch_project
# and canary_session in turn. another live check sets CONFIG (claude code's
# config folder), WORK (its work folder) and session (the tmux session's
# name) itself, with a cleanup of its own, and makes its project with
# scratch_project. all hold the last pane read in pane.

say() { echo "$(date +%H:%M:%S) $*"; }

# own_arg <argument> — a canary's own argument: it takes it and returns 0, or
# returns 1. a canary with arguments of its own defines it after this file.
own_arg() { return 1; }

# canary_args <last header line> "$@" — a canary's arguments: --mod <dir> (the
# mod as it stands), -h or --help (the script's header, from its second line
# to <last header line>), the canary's own (own_arg), and a git ref (default
# main), into mod and ref.
canary_args() {
  local help=$1
  shift
  mod=""
  ref="main"
  while [ $# -gt 0 ]; do
    case "$1" in
      # a --mod with no value is refused: shift 2 with one argument left
      # shifts nothing, and the loop would never end.
      --mod) [ $# -ge 2 ] && [ -n "$2" ] || usage; mod=$2; shift 2 ;;
      -h|--help) sed -n "2,${help}p" "$0"; exit 0 ;;
      *) own_arg "$1" || ref="$1"; shift ;;
    esac
  done
}

# canary_setup <default seconds for the goal> — the run's settings from the
# environment (CANARY_TMP, CANARY_MODEL, CANARY_WAIT, CLAUDE_CONFIG_DIR), its
# work folder, and the mod: the folder --mod named, or the ref's handoff
# folder exported into the work folder. a mod with no hooks module is a
# setup error (exit 2).
canary_setup() {
  WORK="${CANARY_TMP:-$(mktemp -d)}"
  # shellcheck disable=SC2034 # the canary's to read
  MODEL="${CANARY_MODEL:-haiku}"
  # shellcheck disable=SC2034 # the canary's to read
  WAIT="${CANARY_WAIT:-$1}"
  CONFIG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
  mkdir -p "$WORK" || exit 2
  if [ -z "$mod" ]; then
    mkdir -p "$WORK/src" || exit 2
    git -C "$REPO" archive "$ref" handoff | tar -x -C "$WORK/src" || { echo "could not export $ref" >&2; exit 2; }
    mod="$WORK/src/handoff"
  fi
  [ -f "$mod/hooks/register.ts" ] || { echo "no mod at $mod" >&2; exit 2; }
  repo_before=$(repo_state) || { echo "could not read the checkouts of $REPO" >&2; exit 2; }
}

# the checkouts a stray write of the session could land in: the one the
# canary runs from, and the repository's main checkout (a wrongly joined path
# once put a file there while the canary ran elsewhere).
repo_checkouts() {
  {
    printf '%s\n' "$REPO"
    git -C "$REPO" worktree list --porcelain |awk '/^worktree /{ print substr($0, 10); exit }'
  } |while IFS= read -r c; do (cd "$c" && pwd -P); done |sort -u
}

# repo_state — each changed, untracked or ignored file of those checkouts,
# one per line with its content's hash, leaving out the run's own work
# folder (a CANARY_TMP inside a checkout). git's -z form gives each name as
# it is, where the line form quotes a name with a space or another special
# character in it; a rename or a copy gives its source name as the next
# entry, which is read past.
repo_state() {
  local c entry path abs work
  work=$(cd "$WORK" && pwd -P) || return 1
  repo_checkouts |while IFS= read -r c; do
    git -C "$c" status --porcelain -z --untracked-files=all --ignored=matching |while IFS= read -r -d '' entry; do
      case "${entry:0:2}" in R? | C? | ?R | ?C) IFS= read -r -d '' _ ;; esac
      path=${entry:3}
      abs="$c/$path"
      case "$abs" in "$work" | "$work"/*) continue ;; esac
      printf '%s %q %s\n' "$c" "$entry" "$(git hash-object -- "$abs" 2>/dev/null || echo -)"
    done
  done
}

# repo_unchanged — returns 1, with the paths, when a checkout of the
# repository changed during the run: the session wrote outside its project.
repo_unchanged() {
  local now
  now=$(repo_state)
  [ "$now" = "$repo_before" ] && return 0
  say "FAIL: the session wrote outside its project: a checkout of this repository changed during the run:"
  diff <(printf '%s\n' "$repo_before") <(printf '%s\n' "$now") |grep '^[<>]'
  return 1
}

# write_rules — the --allowedTools rules that let the session write in its
# project and nowhere else: an Edit rule by the project's absolute path
# (claude code matches the Write tool by Edit rules), and by its spelling
# without /private on macOS, where /var and /tmp are links into /private.
write_rules() {
  local rules="'Edit(/$proj/**)'"
  case "$proj" in /private/var/* | /private/tmp/*) rules="$rules 'Edit(/${proj#/private}/**)'" ;; esac
  printf '%s' "$rules"
}

# scratch_project <what it is for> [<a mod>] — the project: a scratch git
# repository in $WORK/proj, holding the mod as a project skill when one is
# given. it sets proj (its path, links resolved) and tdir (its transcript
# folder). a project there already is a setup error (exit 2).
scratch_project() {
  proj="$WORK/proj"
  [ -e "$proj" ] && { echo "exists: $proj" >&2; exit 2; }
  mkdir -p "$proj/.claude" || exit 2
  if [ $# -ge 2 ]; then
    mkdir -p "$proj/.claude/skills" || exit 2
    cp -R "$2" "$proj/.claude/skills/handoff" || exit 2
  fi
  # the session drops other sessions' messages: it is listed as a peer, and a
  # message sent to every listed session would be one more queued input.
  # from project settings, refuse applies over every other source.
  printf '{"crossSessionInbound":"refuse"}\n' >"$proj/.claude/settings.json"
  printf '# scratch\n\nA scratch folder for the %s.\n' "$1" >"$proj/README.md"
  (cd "$proj" && git init -q && git add README.md .claude && git commit -q -m "canary: start") || exit 2
  proj=$(cd "$proj" && pwd -P)
  tdir=$(transcript_folder "$proj")
}

# canary_session <name> — names the tmux session <name>-<pid>, and kills it
# when the run ends.
canary_session() {
  session="$1-$$"
  trap cleanup EXIT
}
cleanup() { tmux kill-session -t "$session" 2>/dev/null; }

# open_session <command> — starts the session in tmux in the project, and
# waits for its prompt (reach_prompt). where a tmux server runs already, a
# new session takes the server's environment, not this script's (measured
# on tmux 3.8), so the command sets CLAUDE_CONFIG_DIR as this run has it, or
# unsets it and passes HOME: the session uses the config the run reads.
open_session() {
  local env
  env="env -u CLAUDE_CONFIG_DIR HOME=$(quoted "$HOME")"
  [ -z "${CLAUDE_CONFIG_DIR:-}" ] || env="env CLAUDE_CONFIG_DIR=$(quoted "$CLAUDE_CONFIG_DIR")"
  tmux new-session -d -s "$session" -x 220 -y 50 -c "$proj" "$env $1" || exit 2
  reach_prompt
}

# quoted <text> — the text in single quotes, for a shell command line.
quoted() { printf "'%s'" "$(printf '%s' "$1" |sed "s/'/'\\\\''/g")"; }

# claude code names a project's transcript folder by its path, with every
# character but a letter or a digit turned into "-". the default mktemp
# folder on macOS holds a "_", so a rule for "/" and "." alone misses it.
transcript_folder() { printf '%s/projects/%s' "$CONFIG" "$(printf '%s' "$1" |sed 's#[^a-zA-Z0-9]#-#g')"; }
# shellcheck disable=SC2012 # ls -t picks the newest; the names are session ids
transcript() { ls -t "$tdir"/*.jsonl 2>/dev/null |head -1; }

# waits up to 60 seconds for the session's prompt (its mode line), past the
# trust dialog; with no prompt by then, a setup error (exit 2).
reach_prompt() {
  local end=$(( $(date +%s) + 60 ))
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
}

# a permission prompt, as claude code 2.1.301 draws one, and as 2.1.354 to
# 2.1.356 do. the dialog takes the prompt box's place at the foot of the pane,
# so the pane's last line is the dialog's own: it starts with "Esc to cancel",
# or, in the later form, with "tab to amend · esc to cancel" (the start, since
# a mode line could name the key further on). above it, its question on a line
# of its own ("Do you want to proceed?", or "Do you want to allow ...?"; for a file
# tool, "Do you want to create <file>?", or overwrite, write to, or make this
# edit to, the Write form as 2.1.319 draws it), and under the question a Yes
# option (after the "❯" that marks the chosen option, and its number, when
# the dialog shows them). a pane with no dialog ends with the
# prompt box and its mode line, so the model's sentences that name those
# words are no prompt, in any order; nor is a dialog of another kind that
# asks another question or offers no Yes. the question and the Yes need not
# sit in the dialog at the foot, so such a dialog under the model's
# sentences that name both would read as one; the canaries send nothing
# that opens one.
prompted() {
  echo "$1" |awk '
    NF { last = $0 }
    /^ *Do you want to (proceed|(allow|create|overwrite|write to|make this edit to) [^?]*)\? *$/ { asked = 1; next }
    asked && /^ *(❯ *)?([0-9]+\. *)?Yes([ ,]|$)/ { yes = 1 }
    END { exit !(yes && last ~ /^ *(Esc|tab to amend · esc) to cancel/) }'
}

# a tool call that waits at a permission prompt: the model chose a tool, or a
# path, the session does not allow. that says nothing about the mod, so the run ends
# with no verdict (exit 2), not a fail when the wait runs out. the pane it
# read stays in $pane, so a caller judges the same look. each wait looks
# before it tests completion and its deadline, and each key that a prompt
# would take (a typed line, Enter, Escape) follows a look with no wait between.
# a pane that cannot be read is no verdict too, but not when the session has
# ended: tmux ends it when claude code exits, so the run failed (exit 1).
stop_if_prompted() {
  if ! pane=$(tmux capture-pane -p -t "$session"); then
    tmux has-session -t "$session" 2>/dev/null || { say "FAIL: the session ended during the run (claude code exited, or its tmux session was killed)"; exit 1; }
    say "no verdict: the pane could not be read"; exit 2
  fi
  prompted "$pane" || return 0
  say "no verdict: a tool call waits at a permission prompt; the pane:"
  echo "$pane" |grep -v '^[[:space:]]*$' |tail -20
  exit 2
}

# send <line> — types a line into the prompt box and presses Enter. claude
# code can hold a typed text for review ("review and press Enter to send"):
# while the box still shows it, press Enter again, at most twice more. a
# permission prompt would take the typed line and each Enter, so look for one
# first.
send() {
  tmux send-keys -t "$session" C-u; sleep 0.3; stop_if_prompted
  tmux send-keys -t "$session" -l "$1"; sleep 1.5
  stop_if_prompted; tmux send-keys -t "$session" Enter; sleep 2
  for _ in 1 2; do
    stop_if_prompted; echo "$pane" |grep -E '^❯' |tail -1 |grep -qF "${1:0:20}" || return 0
    tmux send-keys -t "$session" Enter; sleep 2
  done
}

# wait_idle <seconds> — waits until the pane shows no turn at work, or the
# seconds run out (returns 1); a permission prompt ends the run with no
# verdict.
wait_idle() {
  local end=$(( $(date +%s) + $1 ))
  while :; do
    stop_if_prompted; echo "$pane" |grep -Eq 'esc to interrupt|Compacting' || return 0
    [ "$(date +%s)" -lt "$end" ] || return 1
    sleep 2
  done
}
