#!/usr/bin/env bash
# the example status line (examples/statusline.sh) draws what the README says
# a status line may draw: the switch's dot, only when this session's context
# file exists and names this session, and the context size from that file.
# every case builds fixture folders under a temporary configuration folder
# (never the real ~/.claude), runs the example with a status line's JSON on
# stdin, and compares what it prints.
#
# env: EXAMPLE names another file to run (the suite's own negative case uses
# a broken copy); TMPDIR places the temporary folders.

set -u
cd "$(dirname "$0")/.." || exit 1
fails=0
EXAMPLE="${EXAMPLE:-examples/statusline.sh}"

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; fails=$((fails + 1)); }

work=$(mktemp -d "${TMPDIR:-/tmp}/statusline-example.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
# the canonical spelling, so the folder git reports and the folder the
# fixtures use are the same string.
work=$(cd "$work" && pwd -P) || exit 1

# the example's own environment: a configuration folder and a home that are
# the suite's, whatever the caller exported.
export CLAUDE_CONFIG_DIR="$work/config"
export HOME="$work/home"
mkdir -p "$CLAUDE_CONFIG_DIR" "$HOME"

GREEN=$'\e[32m●\e[0m'
RED=$'\e[31m●\e[0m'
SID=11111111-aaaa-bbbb-cccc-000000000001
OTHER=22222222-aaaa-bbbb-cccc-000000000002

# fixture <config folder> <project root> -> the project's folder in it.
fixture() { local d="$1/auto-handoff$2"; mkdir -p "$d"; printf '%s' "$d"; }
setting() { printf '%s\n' "$2" >"$1/setting.json"; }
context() { # context <folder> <file's session> <named session> <tokens json>
  printf '{"sessionId":"%s","tokens":%s,"window":1000000,"percent":12,"at":"2026-11-02T00:00:00.000Z"}\n' "$3" "$4" >"$1/context-$2.json"
}
input() { printf '{"session_id":"%s","workspace":{"project_dir":"%s","current_dir":"%s"}}' "$1" "$2" "$2"; }

# expect <name> <wanted> <input json>: run the example, compare its stdout.
expect() {
  local name="$1" want="$2" got rc
  got=$(bash "$EXAMPLE" <<<"$3" 2>/dev/null); rc=$?
  if [ "$rc" -ne 0 ]; then fail "$name: exit status $rc"
  elif [ "$got" = "$want" ]; then pass "$name"
  else fail "$name: wanted $(printf '%q' "$want"), got $(printf '%q' "$got")"; fi
}

# a plain folder, no git.
plain="$work/plain"; mkdir -p "$plain"
f=$(fixture "$CLAUDE_CONFIG_DIR" "$plain")

setting "$f" '{"enabled":true}'; context "$f" "$SID" "$SID" 123456
expect "on: green dot and the size" "$GREEN 123K" "$(input "$SID" "$plain")"

setting "$f" '{"enabled":false,"target":300000,"idle":false}'
expect "off: red dot and the size" "$RED 123K" "$(input "$SID" "$plain")"

setting "$f" '{"enabled":true}'; context "$f" "$SID" "$SID" null
expect "on, no reading yet: the dot alone" "$GREEN" "$(input "$SID" "$plain")"

rm -f "$f/context-$SID.json"
expect "no context file: nothing" "" "$(input "$SID" "$plain")"

context "$f" "$SID" "$OTHER" 123456
expect "a context file that names another session: nothing" "" "$(input "$SID" "$plain")"

context "$f" "$OTHER" "$OTHER" 123456
expect "only another session's context file: nothing" "" "$(input "$SID" "$plain")"

context "$f" "$SID" "$SID" 123456
printf 'not json at all\n' >"$f/setting.json"
expect "a setting.json that does not read: the size, no dot" "123K" "$(input "$SID" "$plain")"

setting "$f" '{"enabled":"yes"}'
expect "an enabled that is not true or false: no dot" "123K" "$(input "$SID" "$plain")"

rm -f "$f/setting.json"
expect "no setting.json: the size, no dot" "123K" "$(input "$SID" "$plain")"

printf 'not json\n' >"$f/context-$SID.json"; setting "$f" '{"enabled":true}'
expect "a context file that does not read: nothing" "" "$(input "$SID" "$plain")"

context "$f" "$SID" "$SID" 123456
expect "no session id in the input: nothing" "" "{\"workspace\":{\"project_dir\":\"$plain\"}}"
expect "input that is not JSON: nothing" "" "not json"

# jq prints a file's first value before it fails on what follows, so a file
# that holds a good object and then text that is not JSON must not be trusted.
ctxgood=$(cat "$f/context-$SID.json")
printf 'not json\n' >>"$f/context-$SID.json"
expect "a context file with a good object, then text that is not JSON: nothing" "" "$(input "$SID" "$plain")"
printf '%s\n' "$ctxgood" >"$f/context-$SID.json"
printf '{"enabled":true}\nnot json\n' >"$f/setting.json"
expect "a setting.json with a good object, then text that is not JSON: the size, no dot" "123K" "$(input "$SID" "$plain")"
setting "$f" '{"enabled":true}'
expect "a session id that is not a plain name: nothing" "" "$(input "../$SID" "$plain")"
# a session id that climbs out of the file's name would reach a file that is
# not a context file: here ctx.json, which names that id.
mkdir -p "$f/context-x"; printf '{"sessionId":"x/../ctx","tokens":1000}\n' >"$f/ctx.json"
expect "a session id that climbs out of the file name: nothing" "" "$(input "x/../ctx" "$plain")"
rm -rf "$f/context-x" "$f/ctx.json"

# a folder with a space and a quote in its name: kept as it is.
odd="$work/my app's dir"; mkdir -p "$odd"
fo=$(fixture "$CLAUDE_CONFIG_DIR" "$odd"); setting "$fo" '{"enabled":true}'; context "$fo" "$SID" "$SID" 5000
expect "a folder whose name has a space and a quote" "$GREEN 5K" "$(input "$SID" "$odd")"

# the working folder alone, when project_dir is absent.
expect "current_dir alone" "$GREEN 123K" "{\"session_id\":\"$SID\",\"workspace\":{\"current_dir\":\"$plain\"}}"
expect "cwd alone" "$GREEN 123K" "{\"session_id\":\"$SID\",\"cwd\":\"$plain\"}"

# no CLAUDE_CONFIG_DIR: the configuration folder is ~/.claude.
mkdir -p "$HOME/.claude"
fh=$(fixture "$HOME/.claude" "$plain"); setting "$fh" '{"enabled":false}'; context "$fh" "$SID" "$SID" 9000
got=$(env -u CLAUDE_CONFIG_DIR bash "$EXAMPLE" <<<"$(input "$SID" "$plain")" 2>/dev/null)
if [ "$got" = "$RED 9K" ]; then pass "no CLAUDE_CONFIG_DIR: reads ~/.claude"; else fail "no CLAUDE_CONFIG_DIR: wanted the red dot and 9K, got $(printf '%q' "$got")"; fi

# a real repository and a real worktree: the dot follows the main checkout's
# folder, from the checkout, from the worktree, and from a subfolder.
repo="$work/repo"; wt="$work/repo-wt"
if ! { git init -q "$repo" &&
  git -C "$repo" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m init &&
  git -C "$repo" worktree add -q -b side "$wt"; } >/dev/null 2>&1; then
  echo "FAIL: could not build the fixture repository"; exit 1
fi
mkdir -p "$wt/sub"
fr=$(fixture "$CLAUDE_CONFIG_DIR" "$repo"); setting "$fr" '{"enabled":false}'; context "$fr" "$SID" "$SID" 77000
fw=$(fixture "$CLAUDE_CONFIG_DIR" "$wt"); setting "$fw" '{"enabled":true}'
expect "git checkout: its own folder" "$RED 77K" "$(input "$SID" "$repo")"
expect "git worktree: the main checkout's folder, not its own" "$RED 77K" "$(input "$SID" "$wt")"
expect "a subfolder of a worktree: the main checkout's folder" "$RED 77K" "$(input "$SID" "$wt/sub")"

# a check that cannot fail proves nothing: a copy of the example that does
# not compare the context file's session must draw for another session's file.
broken="$work/broken.sh"
# shellcheck disable=SC2016  # the pattern is the example's literal text
sed 's/select(\.sessionId == \$id) | //' "$EXAMPLE" >"$broken" 2>/dev/null
if [ -s "$broken" ] && ! cmp -s "$broken" "$EXAMPLE"; then
  context "$f" "$SID" "$OTHER" 123456; setting "$f" '{"enabled":true}'
  got=$(bash "$broken" <<<"$(input "$SID" "$plain")" 2>/dev/null)
  if [ -n "$got" ]; then pass "negative: a copy that skips the session comparison draws for another session's file"; else fail "negative: a copy that skips the session comparison still drew nothing"; fi
else
  fail "negative: could not break a copy of the example"
fi

echo "-----"
if [ "$fails" -eq 0 ]; then echo "test-statusline-example: all passed"; else echo "test-statusline-example: $fails failed"; fi
exit "$fails"
