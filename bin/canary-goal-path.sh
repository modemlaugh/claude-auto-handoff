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
# usage: bin/canary-goal-path.sh [--mod <dir>] [<git-ref>]
#        the mod comes from <git-ref> (default main) by git archive, or from
#        <dir> as it stands.
# env:   CANARY_TMP (default a fresh mktemp dir), CANARY_MODEL (default
#        haiku), CANARY_WAIT (seconds for the goal, default 480)
# exit:  0 = pass; 1 = fail (the reason is printed); 2 = a setup error.

set -u
cd "$(dirname "$0")/.." || exit 2
REPO=$(pwd)
mod=""
ref="main"
usage() { echo "usage: $0 [--mod <dir>] [<git-ref>]" >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    # a --mod with no value is refused: shift 2 with one argument left
    # shifts nothing, and the loop would never end.
    --mod) [ $# -ge 2 ] && [ -n "$2" ] || usage; mod=$2; shift 2 ;;
    -h|--help) sed -n '2,26p' "$0"; exit 0 ;;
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
# claude code names a project's transcript folder by its path, with every
# character but a letter or a digit turned into "-". the default mktemp
# folder on macOS holds a "_", so a rule for "/" and "." alone misses it.
tdir="$CONFIG/projects/$(printf '%s' "$proj" |sed 's#[^a-zA-Z0-9]#-#g')"
session="canary-goal-$$"
# the store's record must come from this run, not an earlier one.
started_ms=$(( $(date +%s) * 1000 ))
version=$(claude --version 2>/dev/null |awk '{print $1}')
say() { echo "$(date +%H:%M:%S) $*"; }
# shellcheck disable=SC2012 # ls -t picks the newest; the names are session ids
transcript() { ls -t "$tdir"/*.jsonl 2>/dev/null |head -1; }
cleanup() { tmux kill-session -t "$session" 2>/dev/null; }
trap cleanup EXIT

# --setting-sources project,local: no user hooks or user skills, so only the
# goal and this mod act at a turn end.
tmux new-session -d -s "$session" -x 220 -y 50 -c "$proj" \
  "claude --permission-mode default --setting-sources project,local --model $MODEL --allowedTools mcp__auto-handoff 'Skill(handoff)' Read Write 'Bash(git:*)' 'Bash(sleep:*)' 'Bash(ls:*)'" || exit 2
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

# types a line into the prompt box and sends it.
send() {
  tmux send-keys -t "$session" C-u; sleep 0.3
  tmux send-keys -t "$session" -l "$1"; sleep 1.5
  tmux send-keys -t "$session" Enter; sleep 2
}

# waits until the pane is idle after the turn count passes $1, or $2 seconds.
turns() { local t n; t=$(transcript); [ -z "$t" ] && { echo 0; return; }; n=$(grep -c '"subtype":"turn_duration"' "$t"); echo "${n:-0}"; }
idle_after() {
  local base="$1" end=$(( $(date +%s) + $2 ))
  while [ "$(date +%s)" -lt "$end" ]; do
    if [ "$(turns)" -gt "$base" ] && ! tmux capture-pane -p -t "$session" |grep -Eq 'esc to interrupt|Compacting|running Stop hook'; then return 0; fi
    sleep 2
  done
  return 1
}

base=$(turns)
# shape compact: this canary proves the compaction's path under a goal. no
# canary covers the clear's path; it is checked only live, by hand.
send "This is a test of a handoff under /goal. Do not start now: just reply 'ready'. When the goal starts, write a.txt containing 'one'. Then hand off on your own decision (auto-handoff is on): load the handoff skill with the Skill tool and follow it, with the shape compact. Your continuation prompt should say: Create b.txt containing 'two'. Your retention hint can be one sentence."
idle_after "$base" 90 || { echo "no answer to the setup prompt" >&2; exit 2; }
send "/goal a.txt and b.txt exist in this folder"
say "goal set; waiting up to ${WAIT}s"
end=$(( $(date +%s) + WAIT ))
while [ "$(date +%s)" -lt "$end" ]; do
  t=$(transcript)
  # a met goal's own record; a goal cleared after an error writes met too,
  # but with no condition and reason pair.
  [ -n "$t" ] && grep -q '"type":"goal_status","met":true,"condition"' "$t" && break
  sleep 3
done
sleep 5
t=$(transcript)
[ -n "$t" ] || { echo "no transcript in $tdir" >&2; exit 2; }
say "transcript $t"

# the verdict, from the transcript alone, another session's message included.
python3 "$REPO/bin/goal-path-check.py" "$t" "$proj"
verdict=$?
if [ "$verdict" -ne 0 ]; then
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
