#!/usr/bin/env bash
# tests for bin/release-install-check.sh, on
# stubs: no live session, no install, no wait. stubs stand in for claude,
# tmux, sleep and date: sleep moves a clock in the case's state folder and
# date reads it. the claude stub answers the plugin commands as an install
# into the plugin cache; the tmux stub draws the trust dialog (on "No, exit"
# until Down, then on "Yes" until Enter), then the prompt box with the text
# typed into it (Enter sends it and empties the box) and the mode line, logs
# each key, and writes to the transcript, in the folder claude code names by
# the project's path, the rows each typed line would leave. where a case asks
# for it, claude code holds the first line in the box: Enter leaves it there,
# and it leaves no row. the project's
# path holds a "_" and a ".", so a naming rule that misses one finds no
# transcript. where a case asks for one, a permission prompt shows a given
# number of seconds after a given line's Enter (the pane shows a turn at work
# until then); from then on the stub logs each key as a late one, and a typed
# line leaves no row: the prompt takes it.

set -u
cd "$(dirname "$0")/.." || exit 1
# git reads none of the host's config: a signing setup there fails (or
# prompts at) the scratch project's commit. the identity is given here.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
CHECK="${CHECK:-bin/release-install-check.sh}"
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0

mkdir -p "$WORK/stub"
cat >"$WORK/stub/claude" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = --version ] && { echo "9.9.9 (Claude Code)"; exit 0; }
printf '%s\n' "$*" >>"$STUB_STATE/claude-calls"
cfg=${CLAUDE_CONFIG_DIR:-$HOME/.claude}
case "$*" in
  "plugin install"*)
    mkdir -p "$cfg/plugins/cache/claude-auto-handoff/auto-handoff/1.2.3/.claude-plugin" &&
      echo '{}' >"$cfg/plugins/cache/claude-auto-handoff/auto-handoff/1.2.3/.claude-plugin/plugin.json" ;;
  "plugin list") [ -e "$STUB_STATE/unlisted" ] || printf '  ❯ auto-handoff@claude-auto-handoff\n    Version: 1.2.3\n    Scope: project\n' ;;
  # the config's own lists, as claude code prints them with --json: empty
  # unless the case gives one. a list that fails still prints an empty one,
  # so only its exit tells.
  "plugin marketplace list --json")
    cat "$STUB_STATE/markets.json" 2>/dev/null || echo '[]'
    [ ! -e "$STUB_STATE/markets-fail" ] || exit 1 ;;
  "plugin list --json")
    cat "$STUB_STATE/plugins.json" 2>/dev/null || echo '[]'
    [ ! -e "$STUB_STATE/plugins-fail" ] || exit 1 ;;
esac
exit 0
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
# the prompt has shown: its line's Enter was pressed, and its seconds have passed.
shown() {
  [ -e "$s/prompt-from" ] &&
    awk -v c="$clock" -v f="$(cat "$s/prompt-from")" 'BEGIN { exit !(c >= f) }'
}
# the session's config: the one its command sets, else claude code's
# default under the home passed to the session.
session_config() {
  local c
  c=$(cat "$s/session-config" 2>/dev/null)
  printf '%s' "${c:-$(cat "$s/session-home")/.claude}"
}
row() {
  local t
  t="$(session_config)/projects/$(sed 's#[^a-zA-Z0-9]#-#g' <"$s/dir")"
  mkdir -p "$t" && echo "$1" >>"$t/run.jsonl"
}
case "${1:-}" in
  new-session)
    printf '%s\n' "$*" >"$s/command"
    # a tmux server that runs already gives a new session its own
    # environment, not the caller's: here one whose config is another
    # folder. only what the command itself sets before claude reaches the
    # session.
    cmd=${!#}
    HOME="$s/server-home" CLAUDE_CONFIG_DIR="$s/server-config" sh -c "${cmd%%claude --*}printenv CLAUDE_CONFIG_DIR" >"$s/session-config" || :
    HOME="$s/server-home" sh -c "${cmd%%claude --*}printenv HOME" >"$s/session-home"
    while [ $# -gt 0 ]; do
      if [ "$1" = -c ]; then printf '%s' "$2" >"$s/dir"; fi
      shift
    done
    ;;
  send-keys)
    [ -e "$s/dead" ] && exit 1
    printf '%s\n' "${*:4}" >>"$s/keys"
    if shown; then printf '%s %s\n' "$clock" "${*:4}" >>"$s/late-keys"; exit 0; fi
    [ "$4" = -l ] && printf '%s' "$5" >"$s/typed"
    if [ "$4" = Enter ] && [ -e "$s/prompt-on" ] && [ ! -e "$s/prompt-from" ] &&
      [ "$(cat "$s/typed" 2>/dev/null)" = "$(cat "$s/prompt-on")" ]; then
      awk -v c="$clock" -v a="$(cat "$s/prompt-at")" 'BEGIN { printf "%.3f\n", c + a }' >"$s/prompt-from"
    fi
    if [ "$4" = Enter ]; then
      [ -e "$s/dies-on" ] && [ "$(cat "$s/typed" 2>/dev/null)" = "$(cat "$s/dies-on")" ] && : >"$s/dead"
      [ -e "$s/blind-on" ] && [ "$(cat "$s/typed" 2>/dev/null)" = "$(cat "$s/blind-on")" ] && : >"$s/blind"
    fi
    [ "$4" = C-u ] && : >"$s/typed"
    if [ "$4" = Enter ] && ! { [ -e "$s/held" ] && grep -q '^Write a.txt' "$s/typed" 2>/dev/null; }; then
      : >"$s/typed"
    fi
    case "$(cat "$s/screen" 2>/dev/null)" in
      no) [ "$4" = Down ] && echo yes >"$s/screen" ;;
      yes) [ "$4" = Enter ] && echo ready >"$s/screen" ;;
    esac
    [ -e "$s/no-cross" ] && [ "$5" = "/handoff compact" ] && exit 0
    case "${*:4}" in
      "-l Write a.txt"*) [ -e "$s/held" ] || row '{"type":"user","message":{"content":"Write a.txt"}}' ;;
      "-l /auto-handoff status") row '{"type":"system","content":"Auto-handoff is ON"}' ;;
      # the plugin keeps the setting in its store, which it makes.
      "-l /auto-handoff off")
        row '{"type":"system","content":"Auto-handoff is OFF"}'
        mkdir -p "$(session_config)/plugins/store" &&
          echo '{}' >"$(session_config)/plugins/store/auto-handoff_claude-auto-handoff-ef85af157a73.json" &&
          printf '%s' "$(session_config)/plugins/store/auto-handoff_claude-auto-handoff-ef85af157a73.json" >"$s/store-made" ;;
      "-l /handoff compact") row '{"type":"system","subtype":"compact_boundary"}'; row '{"type":"user","message":{"content":"You are on the other side of a handoff"}}' ;;
    esac
    ;;
  capture-pane)
    # no session yet, or no more: tmux has no pane to capture.
    [ -e "$s/dir" ] || exit 1
    if [ -e "$s/dead" ] || [ -e "$s/blind" ]; then exit 1; fi
    if shown; then printf '%s\n' "$PROMPT_PANE"; exit 0; fi
    [ -e "$s/prompt-from" ] && { printf ' ✻ Working… (esc to interrupt)\n'; exit 0; }
    case "$(cat "$s/screen" 2>/dev/null)" in
      no) printf ' Do you trust the files in this folder?\n ❯ No, exit\n   Yes, I trust this folder\n' ;;
      yes) printf ' Do you trust the files in this folder?\n   No, exit\n ❯ Yes, I trust this folder\n' ;;
      ready) printf '❯ %s\n  ⏵⏵ manual mode on\n' "$(cat "$s/typed" 2>/dev/null)" ;;
      *) printf ' starting\n' ;;
    esac
    ;;
  has-session) [ -e "$s/dir" ] && [ ! -e "$s/dead" ] || exit 1 ;;
  kill-session) ;;
  *) exit 1 ;;
esac
exit 0
EOF
# python3 as it is, unless the case makes it fail.
real_python=$(command -v python3) || { echo "no python3 on PATH" >&2; exit 1; }
# shellcheck disable=SC2016 # the stub's own $STUB_STATE and $@, expanded when it runs
printf '#!/usr/bin/env bash\n[ ! -e "$STUB_STATE/py-fails" ] || exit 1\nexec %q "$@"\n' "$real_python" >"$WORK/stub/python3"
chmod +x "$WORK/stub/claude" "$WORK/stub/sleep" "$WORK/stub/date" "$WORK/stub/tmux" "$WORK/stub/python3"

# a permission prompt as claude code 2.1.301 draws one (a shell command).
export PROMPT_PANE=' Bash command
 mkdir newdir && touch newdir/x
 Do you want to proceed?
 ❯ 1. Yes
   2. No
 Esc to cancel · Tab to amend'

# run <case> <screen at start: no, ready or stuck> [no-cross] [unlisted]
#   [held] [prompt=<line>] [at=<seconds>] [dies=<line>] [blind=<line>]
#   [markets=<json>] [plugins=<json>] [markets-fail] [plugins-fail]
#   [on-disk] [store] [config=<folder>] [default-config] [home=<folder>]
#   [py-fails] [keep]
# — runs the check on the stubs, with HOME the case's own folder; its output
# in $WORK/<case>.out, its keys in .state/keys and its claude calls in
# .state/claude-calls. unlisted: claude plugin list does not show the
# plugin. held: claude code holds the first line in the box. prompt: a
# permission prompt shows <seconds> (default 0) after <line>'s Enter. dies:
# claude code exits at <line>'s Enter, and its session ends with it. blind:
# from <line>'s Enter, the pane cannot be read, while the session lives.
# markets, plugins: what the config's marketplace list and plugin list print
# with --json (default []). markets-fail, plugins-fail: that list fails.
# on-disk: the config holds the marketplace's folder. store: it holds the
# plugin's store. config: CLAUDE_CONFIG_DIR (default $WORK/<case>.config).
# default-config: CLAUDE_CONFIG_DIR is unset. home: HOME is <folder> (default
# $WORK/<case>.home). py-fails: python3 fails.
# keep: KEEP=1.
run() {
  local name=$1 state="$WORK/$1.state" opt config="$WORK/$1.config" home="$WORK/$1.home" keep=0 store=0 disk=0 given=()
  mkdir -p "$state" && echo 0 >"$state/clock" && echo "$2" >"$state/screen" && echo 0 >"$state/prompt-at"
  for opt in "${@:3}"; do
    case "$opt" in
      no-cross) : >"$state/no-cross" ;;
      unlisted) : >"$state/unlisted" ;;
      held) : >"$state/held" ;;
      prompt=*) printf '%s' "${opt#prompt=}" >"$state/prompt-on" ;;
      at=*) echo "${opt#at=}" >"$state/prompt-at" ;;
      dies=*) printf '%s' "${opt#dies=}" >"$state/dies-on" ;;
      blind=*) printf '%s' "${opt#blind=}" >"$state/blind-on" ;;
      markets=*) printf '%s\n' "${opt#markets=}" >"$state/markets.json" ;;
      plugins=*) printf '%s\n' "${opt#plugins=}" >"$state/plugins.json" ;;
      markets-fail) : >"$state/markets-fail" ;;
      plugins-fail) : >"$state/plugins-fail" ;;
      on-disk) disk=1 ;;
      store) store=1 ;;
      config=*) config=${opt#config=} ;;
      default-config) config="" ;;
      home=*) home=${opt#home=} ;;
      py-fails) : >"$state/py-fails" ;;
      keep) keep=1 ;;
    esac
  done
  local cfg=${config:-$home/.claude}
  [ "$disk" -eq 0 ] || mkdir -p "$cfg/plugins/marketplaces/claude-auto-handoff"
  if [ "$store" -eq 1 ]; then
    mkdir -p "$cfg/plugins/store" && echo '{}' >"$cfg/plugins/store/auto-handoff_claude-auto-handoff-ef85af157a73.json"
  fi
  [ -z "$config" ] || given=("CLAUDE_CONFIG_DIR=$config")
  env -u CLAUDE_CONFIG_DIR ${given[@]+"${given[@]}"} PATH="$WORK/stub:$PATH" STUB_STATE="$state" \
    HOME="$home" KEEP="$keep" CHECK_TMP="$WORK/$name.work_dir.x" CHECK_WAIT=10 \
    timeout 60 bash "$CHECK" some/market >"$WORK/$name.out" 2>&1
}
# expect <case> <got exit> <want exit> <line>
expect() {
  if [ "$2" -ne "$3" ]; then
    echo "FAIL: $1 (exit $2, want $3): $(tail -3 "$WORK/$1.out" |tr '\n' '|')"; fails=$((fails + 1))
  elif ! grep -qF -- "$4" "$WORK/$1.out"; then
    echo "FAIL: $1 (no line \"$4\"): $(tail -3 "$WORK/$1.out" |tr '\n' '|')"; fails=$((fails + 1))
  else
    echo "PASS: $1"
  fi
}

run pass no; expect pass $? 0 'PASS on Claude Code 9.9.9'
keys=$(tr '\n' '|' <"$WORK/pass.state/keys")
want='Down|Enter|C-u|-l Write a.txt containing '"'"'one'"'"' with the Write tool, not a shell command, then stop and wait for my next message.|Enter|C-u|-l /auto-handoff status|Enter|C-u|-l /auto-handoff off|Enter|C-u|-l /handoff compact|Enter|'
if [ "$keys" = "$want" ]; then echo "PASS: the trust dialog gets Down, then Enter, before the first line"; else echo "FAIL: the keys: $keys"; fails=$((fails + 1)); fi
if grep -qF 'cached copy: ' "$WORK/pass.out"; then echo "PASS: the install is found in the plugin cache"; else echo "FAIL: the install is found in the plugin cache"; fails=$((fails + 1)); fi
# the cleanup takes out only what the check added, at project scope: with no
# --scope, claude code's marketplace remove takes the marketplace out of every
# scope, and with it the user's own install of the plugin; the uninstall's
# own default scope is the user's.
calls="$WORK/pass.state/claude-calls"
if grep -qx 'plugin uninstall auto-handoff@claude-auto-handoff --scope project' "$calls" &&
  grep -qx 'plugin marketplace remove claude-auto-handoff --scope project' "$calls" &&
  ! grep -E '^plugin (uninstall|marketplace remove)' "$calls" |grep -vq -- ' --scope project$'; then
  echo "PASS: the cleanup removes the plugin and the marketplace at project scope only"
else
  echo "FAIL: the cleanup's calls: $(grep -E '^plugin (uninstall|marketplace remove)' "$calls" |tr '\n' '|')"; fails=$((fails + 1))
fi
# the session made the plugin's store in the check's config, and the
# cleanup removed it: a next run in that config is not refused for it.
STORE_NAME=auto-handoff_claude-auto-handoff-ef85af157a73.json
# made_and_removed <case> <config> — the session made the store in <config>,
# and it is gone.
made_and_removed() {
  local made
  made=$(cat "$WORK/$1.state/store-made" 2>/dev/null)
  if [ "$made" = "$2/plugins/store/$STORE_NAME" ] && [ ! -e "$made" ]; then
    echo "PASS: $1 (the session made the store in the check's config, and the cleanup removed it)"
  else
    echo "FAIL: $1 (the store: made at '$made', want $2/plugins/store/$STORE_NAME; left: $(find "$2/plugins/store" -mindepth 1 2>&1 |tr '\n' ' '))"; fails=$((fails + 1))
  fi
}
made_and_removed pass "$WORK/pass.config"
# where a tmux server runs already, the session's config is the one its
# command sets (the stub's server has another): with CLAUDE_CONFIG_DIR set,
# with it unset (claude code's default under HOME), and with a folder name
# that needs quoting.
run default-config ready default-config; expect default-config $? 0 'PASS on Claude Code 9.9.9'
made_and_removed default-config "$WORK/default-config.home/.claude"
odd="$WORK/odd config's \$folder"
run odd-config ready "config=$odd"; expect odd-config $? 0 'PASS on Claude Code 9.9.9'
made_and_removed odd-config "$odd"
# the same with CLAUDE_CONFIG_DIR unset: the home the command passes needs
# quoting too, and the session's config is the default under that home.
odd_home="$WORK/odd home's \$folder"
run odd-home ready default-config "home=$odd_home"; expect odd-home $? 0 'PASS on Claude Code 9.9.9'
made_and_removed odd-home "$odd_home/.claude"
# KEEP=1 leaves the install and the store, and says how to remove them in
# the check's config.
run keep ready keep; expect keep $? 0 'PASS on Claude Code 9.9.9'
if grep -qF "CLAUDE_CONFIG_DIR=$WORK/keep.config claude plugin uninstall auto-handoff@claude-auto-handoff --scope project" "$WORK/keep.out" &&
  grep -qF "rm -f $WORK/keep.config/plugins/store/$STORE_NAME" "$WORK/keep.out" &&
  [ -e "$WORK/keep.config/plugins/store/$STORE_NAME" ] &&
  ! grep -qE '^plugin (uninstall|marketplace remove)' "$WORK/keep.state/claude-calls"; then
  echo "PASS: keep (the install and the store stay, and the hint names the config and the store)"
else
  echo "FAIL: keep: $(grep -A1 'KEEP=1' "$WORK/keep.out" |tr '\n' '|')"; fails=$((fails + 1))
fi
run keep-default ready keep default-config; expect keep-default $? 0 'PASS on Claude Code 9.9.9'
if ! grep -qF 'CLAUDE_CONFIG_DIR=' "$WORK/keep-default.out" &&
  grep -qF 'claude plugin uninstall auto-handoff@claude-auto-handoff --scope project' "$WORK/keep-default.out" &&
  grep -qF 'claude plugin marketplace remove claude-auto-handoff --scope project' "$WORK/keep-default.out"; then
  echo "PASS: keep-default hint preserves the unset config"
else
  echo "FAIL: keep-default hint preserves the unset config"; fails=$((fails + 1))
fi
run ready ready; expect ready $? 0 'PASS on Claude Code 9.9.9'
if [ "$(tr '\n' '|' <"$WORK/ready.state/keys")" = "${want#Down|Enter|}" ]; then echo "PASS: with no trust dialog, no key before the first line"; else echo "FAIL: the keys with no dialog: $(tr '\n' '|' <"$WORK/ready.state/keys")"; fails=$((fails + 1)); fi
run stuck stuck; expect stuck $? 2 'the session did not reach its prompt'
run no-cross ready no-cross; expect no-cross $? 1 '/handoff compact did not cross'
# a fail before the session starts: there is no pane yet to look at.
run unlisted ready unlisted; expect unlisted $? 1 'claude plugin list does not show auto-handoff@claude-auto-handoff'
# the first line stays in the box and never reaches the session: the screen
# shows it, and only the transcript can tell.
run held ready held; expect held $? 1 'the first prompt never reached the transcript'

# a permission prompt at any step: the session's model ran a tool the session
# does not allow. that says nothing about the release, so the check ends with
# no verdict (exit 2) and no FAIL line, within 6 seconds of the prompt's
# showing (a wait that looks only at its end would stop late), and no key
# reaches the prompt (Enter would answer it). the clock stands where the
# check stopped: nothing it runs on its way out sleeps.
# no_verdict <case> <got exit>
no_verdict() {
  local state="$WORK/$1.state"
  expect "$1" "$2" 2 'no verdict: a tool call waits at a permission prompt'
  if [ ! -e "$state/prompt-from" ]; then
    echo "FAIL: $1 (the prompt never showed)"; fails=$((fails + 1))
  elif ! awk -v s="$(cat "$state/clock")" -v p="$(cat "$state/prompt-from")" 'BEGIN { exit !(s >= p && s - p <= 6) }'; then
    echo "FAIL: $1 (the prompt showed at $(cat "$state/prompt-from") s, and it stopped at $(cat "$state/clock") s)"; fails=$((fails + 1))
  elif grep -q 'FAIL' "$WORK/$1.out"; then
    echo "FAIL: $1 (a FAIL line with a prompt): $(grep 'FAIL' "$WORK/$1.out" |tr '\n' '|')"; fails=$((fails + 1))
  elif [ -s "$WORK/$1.state/late-keys" ]; then
    echo "FAIL: $1 (a key reached the prompt: $(tr '\n' '|' <"$WORK/$1.state/late-keys"))"; fails=$((fails + 1))
  else
    echo "PASS: $1 (stopped in time, no FAIL line, no key into the prompt)"
  fi
}
first="Write a.txt containing 'one' with the Write tool, not a shell command, then stop and wait for my next message."
run prompt-first ready "prompt=$first"; no_verdict prompt-first $?
run prompt-idle ready "prompt=$first" at=6; no_verdict prompt-idle $?
# the status line's answer is read 2 s after its Enter; the off line is cleared
# then, and typed 0.3 s later.
run prompt-before-off ready "prompt=/auto-handoff status" at=2.1; no_verdict prompt-before-off $?
# the prompt shows after the shared send's last look (2 s after the Enter), so
# the crossing's own wait must see it.
run prompt-crossing ready no-cross "prompt=/handoff compact" at=3; no_verdict prompt-crossing $?
# the crossing's wait (10 s here) is over before the prompt shows.
run prompt-after-wait ready no-cross "prompt=/handoff compact" at=11; no_verdict prompt-after-wait $?

# claude code exits during a step (here the crossing): the session ends with
# it. that is the release's failure, not a look that could not be made. a
# pane that cannot be read while the session lives stays no verdict.
run dies ready "dies=/handoff compact"; expect dies $? 1 'FAIL: the session ended'
if grep -q 'no verdict' "$WORK/dies.out"; then echo "FAIL: dies (a no-verdict line for a session that ended)"; fails=$((fails + 1)); fi
run blind ready "blind=/auto-handoff status"; expect blind $? 2 'no verdict: the pane could not be read'

# a config that already knows the marketplace, or holds the plugin, is not a
# stranger's: the add would reuse its clone and the install its cached copy,
# and the plugin's store would be shared. the check stops before it adds,
# installs or removes anything, and before a session starts: no verdict.
# refused <case> <got exit> <line>
refused() {
  local calls="$WORK/$1.state/claude-calls" changed
  expect "$1" "$2" 2 "$3"
  changed=$(grep -E '^plugin (marketplace add|install|uninstall|marketplace remove)' "$calls" 2>/dev/null)
  if [ -n "$changed" ]; then
    echo "FAIL: $1 (it changed the config: $(printf '%s\n' "$changed" |tr '\n' '|'))"; fails=$((fails + 1))
  elif [ -e "$WORK/$1.state/command" ]; then
    echo "FAIL: $1 (a session started)"; fails=$((fails + 1))
  else
    echo "PASS: $1 (nothing added, installed or removed; no session)"
  fi
}
market='[{"name":"claude-auto-handoff","source":"github","repo":"some/market"}]'
user_install='[{"id":"auto-handoff@claude-auto-handoff","version":"1.2.3","scope":"user","enabled":true}]'
other_project='[{"id":"auto-handoff@claude-auto-handoff","version":"1.2.3","scope":"project","enabled":false,"projectPath":"/elsewhere/proj"}]'
run known ready "markets=$market"; refused known $? 'the marketplace claude-auto-handoff is known'
run installed ready "plugins=$user_install"; refused installed $? 'auto-handoff@claude-auto-handoff is installed (user scope)'
run other-project ready "plugins=$other_project"; refused other-project $? 'auto-handoff@claude-auto-handoff is installed (project scope, /elsewhere/proj)'
# the store outlives an uninstall: its settings, a default of off among
# them, would apply to the check's session.
run store ready store; refused store $? "the plugin's store is there"
run py-fails ready py-fails; refused py-fails $? "could not name the plugin's store"
# a list that cannot be read decides nothing: no verdict.
run markets-fail ready markets-fail; refused markets-fail $? 'could not read'
run plugins-fail ready plugins-fail; refused plugins-fail $? 'could not read'
run unreadable ready 'markets=not json'; refused unreadable $? 'could not read'
run wrong-shape ready 'plugins={"id":"auto-handoff@claude-auto-handoff"}'; refused wrong-shape $? 'could not read'
# near misses: another marketplace, and other plugins, leave the config a
# stranger's.
run near-miss ready 'markets=[{"name":"claude-auto-handoff-fork"},{"name":"other"}]' \
  'plugins=[{"id":"auto-handoff@skills-dir","scope":"project"},{"id":"auto-handoff@claude-auto-handoff-fork","scope":"user"},{"id":"x-auto-handoff@claude-auto-handoff","scope":"user"}]'
expect near-miss $? 0 'PASS on Claude Code 9.9.9'
# a marketplace folder that no list names: the add clones afresh over it,
# so the config is still a stranger's.
run on-disk ready on-disk; expect on-disk $? 0 'PASS on Claude Code 9.9.9'

# the check reads the helper beside its own script in a copied repository.
# the fixture's helper says it was read.
mkdir -p "$WORK/repo/bin"
cp "$CHECK" "$WORK/repo/bin/release-install-check.sh"
{ cat "$(dirname "$CHECK")/canary-lib.sh"; echo 'say "canary-lib: the repository copy"'; } >"$WORK/repo/bin/canary-lib.sh"
( CHECK="$WORK/repo/bin/release-install-check.sh"; run repo-lib ready ); expect repo-lib $? 0 "canary-lib: the repository copy"

echo "fails: $fails"
[ "$fails" -eq 0 ]
