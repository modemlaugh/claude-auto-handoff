# shellcheck shell=bash
# shellcheck disable=SC2154 # tdir and session are the caller's, as below
# canary-lib — what the live checks share, sourced by the canaries
# (bin/canary-goal-path.sh, bin/canary-goal-record.sh) and the other live
# checks: each runs one claude code session in tmux and reads its
# transcript. not run on its own.
#
# the caller sets CONFIG (claude code's config folder) and session (the tmux
# session's name), names tdir with transcript_folder once its project exists,
# and holds the last pane it read in pane.

say() { echo "$(date +%H:%M:%S) $*"; }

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

# a permission prompt, as claude code 2.1.301 draws one. the dialog takes the
# prompt box's place at the foot of the pane, so the pane's last line is the
# dialog's own ("Esc to cancel"); above it, its question on a line of its own
# ("Do you want to proceed?", or "Do you want to allow ...?"), and under the
# question a Yes option (after the "❯" that marks the chosen option, and its
# number, when the dialog shows them). a pane with no dialog ends with the
# prompt box and its mode line, so the model's sentences that name those
# words are no prompt, in any order; nor is a dialog of another kind that
# asks another question or offers no Yes. the question and the Yes need not
# sit in the dialog at the foot, so such a dialog under the model's
# sentences that name both would read as one; the canaries send nothing
# that opens one.
prompted() {
  echo "$1" |awk '
    NF { last = $0 }
    /^ *Do you want to (proceed|allow [^?]*)\? *$/ { asked = 1; next }
    asked && /^ *(❯ *)?([0-9]+\. *)?Yes([ ,]|$)/ { yes = 1 }
    END { exit !(yes && last ~ /Esc to cancel/) }'
}

# a tool call that waits at a permission prompt: the model chose a tool, or a
# path, the session does not allow. that says nothing about the mod, so the run ends
# with no verdict (exit 2), not a fail when the wait runs out. the pane it
# read stays in $pane, so a caller judges the same look. each wait looks
# before it tests completion and its deadline, and each key that a prompt
# would take (a typed line, Enter, Escape) follows a look with no wait between.
stop_if_prompted() {
  pane=$(tmux capture-pane -p -t "$session") || { say "no verdict: the pane could not be read"; exit 2; }
  prompted "$pane" || return 0
  say "no verdict: a tool call waits at a permission prompt; the pane:"
  echo "$pane" |grep -v '^[[:space:]]*$' |tail -20
  exit 2
}
