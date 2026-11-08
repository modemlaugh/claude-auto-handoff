#!/usr/bin/env bash
# tests for bin/canary-goal-record.sh on stubs: the session it opens may write
# in its project and nowhere else, and a file the session leaves in a
# checkout of the repository fails the run. a whole run goes on stubs: the
# canary runs from a copy of its folder whose transcript checker passes every
# run; tmux draws a pane at its prompt and, as each goal is typed, writes the
# goal's record to a transcript; sleep returns at once. no case can start a
# live session. CANARY points at the script under test (a baseline run
# against an older copy).

set -u
cd "$(dirname "$0")/.." || exit 1
# git reads none of the host's config: a signing setup there fails (or
# prompts at) the scratch project's commit. the identity is given here.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
CANARY="${CANARY:-bin/canary-goal-record.sh}"
WORK=$(mktemp -d) || exit 1
trap 'rm -rf "$WORK"' EXIT
fails=0

mkdir -p "$WORK/repo/bin" "$WORK/run-stub"
cp "$CANARY" "$WORK/repo/bin/canary-goal-record.sh"
cp "$(dirname "$CANARY")/canary-lib.sh" "$WORK/repo/bin/canary-lib.sh"
printf 'import sys\nsys.exit(0)\n' >"$WORK/repo/bin/goal-record-check.py"
# the copy is a repository with a linked checkout, as the real one is: a run
# from the linked checkout must also see a file left in the main one.
(cd "$WORK/repo" && git init -q && git add -A && git commit -q -m copy &&
  git worktree add -q "$WORK/linked") || exit 1
cat >"$WORK/run-stub/claude" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = --version ] && { echo "9.9.9 (Claude Code)"; exit 0; }
exit 1
EOF
printf '#!/usr/bin/env bash\nexit 0\n' >"$WORK/run-stub/sleep"
cat >"$WORK/run-stub/tmux" <<'EOF'
#!/usr/bin/env bash
s=$STUB_STATE
row() {
  local t
  t="$CLAUDE_CONFIG_DIR/projects/$(sed 's#[^a-zA-Z0-9]#-#g' <"$s/dir")"
  mkdir -p "$t" && echo "$1" >>"$t/run-session.jsonl"
}
case "${1:-}" in
  new-session)
    # the session's command, the last argument, read before the loop below
    # shifts the arguments away.
    printf '%s' "${!#}" >"$s/command"
    while [ $# -gt 0 ]; do
      if [ "$1" = -c ]; then printf '%s' "$2" >"$s/dir"; fi
      shift
    done
    ;;
  send-keys)
    case "$*" in
      *"-l /goal a.txt"*)
        # a write of the session's: in its project, and the stray one a case
        # names.
        echo ONE >"$(cat "$s/dir")/a.txt"
        [ -z "${STUB_STRAY:-}" ] || echo stray >"$STUB_STRAY"
        row '{"type":"attachment","attachment":{"type":"goal_status","met":true,"condition":"a.txt"}}'
        ;;
      *"-l /goal clear"*)
        row '{"type":"attachment","attachment":{"type":"goal_status","met":true}}'
        ;;
    esac
    ;;
  capture-pane) echo '  ⏵⏵ manual mode on' ;;
  has-session|kill-session) ;;
  *) exit 1 ;;
esac
exit 0
EOF
chmod +x "$WORK/run-stub/claude" "$WORK/run-stub/sleep" "$WORK/run-stub/tmux"

# run <case> <want exit> <line> — runs the canary on the stubs; passes when
# it exits <want exit> and its output holds <line>. STUB_STRAY names a file
# the session leaves; STUB_CANARY the copy to run; STUB_WORK its work folder.
run() {
  local name=$1 want=$2 line=$3 state="$WORK/run-$1" code
  mkdir -p "$state"
  PATH="$WORK/run-stub:$PATH" STUB_STATE="$state" CLAUDE_CONFIG_DIR="$state/config" \
    CANARY_TMP="${STUB_WORK:-$state/work}" CANARY_WAIT=6 \
    timeout 60 bash "${STUB_CANARY:-$WORK/repo/bin/canary-goal-record.sh}" --mod "$PWD/handoff" >"$state/out" 2>&1
  code=$?
  if [ "$code" -ne "$want" ]; then
    echo "FAIL: $name (exit $code, want $want; 124 is the timeout): $(tail -3 "$state/out" |tr '\n' '|')"
    fails=$((fails + 1))
  elif ! grep -qF "$line" "$state/out"; then
    echo "FAIL: $name (no line \"$line\"): $(tail -3 "$state/out" |tr '\n' '|')"
    fails=$((fails + 1))
  else
    echo "PASS: $name"
  fi
}

PASSED='PASS on Claude Code 9.9.9'
run "a run on the stubs passes" 0 "$PASSED"

# the session may write in its project and nowhere else: its allowed tools
# carry an Edit rule (it covers Write) for the project's path, and no Write
# or Edit with no path.
command=$(cat "$WORK/run-a run on the stubs passes/command" 2>/dev/null)
dir=$(cat "$WORK/run-a run on the stubs passes/dir" 2>/dev/null)
if [ -n "$dir" ] && [[ "$command" == *"'Edit(/$dir/**)'"* ]]; then
  echo "PASS: scope: the session may write in its project"
else
  echo "FAIL: scope: no Edit rule for the project ($dir) in: $command"
  fails=$((fails + 1))
fi
if [[ " $command " =~ [[:space:]](Write|Edit)[[:space:]] ]]; then
  echo "FAIL: scope: the session may write anywhere (a Write or Edit with no path) in: $command"
  fails=$((fails + 1))
else
  echo "PASS: scope: no write rule with no path"
fi

# a file the session leaves in a checkout of the repository fails the run:
# in the checkout the canary runs from, and in the main checkout when it
# runs from a linked one. a file in its own work folder does not count.
STRAY_LINE='wrote outside its project'
STUB_STRAY="$WORK/repo/stray-main.txt" \
  run "stray: a file left in the checkout fails the run" 1 "$STRAY_LINE"
rm -f "$WORK/repo/stray-main.txt"
STUB_STRAY="$WORK/repo/stray-main.txt" STUB_CANARY="$WORK/linked/bin/canary-goal-record.sh" \
  run "stray: from a linked checkout, a file left in the main one fails the run" 1 "$STRAY_LINE"
rm -f "$WORK/repo/stray-main.txt"
STUB_STRAY="$WORK/linked/stray-linked.txt" STUB_CANARY="$WORK/linked/bin/canary-goal-record.sh" \
  run "stray: a file left in the linked checkout it runs from fails the run" 1 "$STRAY_LINE"
rm -f "$WORK/linked/stray-linked.txt"
STUB_WORK="$WORK/repo/canary-work" \
  run "stray: a work folder inside the checkout is the run's own" 0 "$PASSED"

echo "fails: $fails"
[ "$fails" -eq 0 ]
