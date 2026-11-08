#!/usr/bin/env bash
# exercise the wrapper's tool lookup with fake installed commands, and show
# that the plain command, without the wrapper, still reaches an installed gh.
set -eu
cd "$(dirname "$0")/.."
PLUGIN_EVAL="${PLUGIN_EVAL:-$PWD/bin/plugin-eval.sh}"
# the wrapper takes CLAUDE_BIN before PATH, and these calls must reach the
# stand-in claude on PATH: a caller's CLAUDE_BIN is cleared. the two calls
# that need CLAUDE_BIN set it themselves.
unset CLAUDE_BIN
export GIT_CONFIG_GLOBAL="${GIT_CONFIG_GLOBAL:-/dev/null}" GIT_CONFIG_NOSYSTEM="${GIT_CONFIG_NOSYSTEM:-1}"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
export WORK
mkdir -p "$WORK/repo/bin" "$WORK/installed" "$WORK/launcher" "$WORK/kept" "$WORK/xcode/usr/bin" "$WORK/xcode-with-gh/usr/bin"
cp "$PLUGIN_EVAL" "$WORK/repo/bin/plugin-eval.sh"
fixture="$PWD/handoff/evals/fixture"
(cd "$WORK/repo" && bash "$fixture/make-repo.sh" sam_operator sam_operator ADMIN)
bash_bin=$(command -v bash)
for tool in bash git jq python3 dirname; do
  ln -s "$(command -v "$tool")" "$WORK/kept/$tool"
done
cat >"$WORK/installed/gh" <<'GH'
#!/bin/sh
printf 'called\n' >>"$WORK/calls"
echo INSTALLED
GH
cat >"$WORK/launcher/xcode-select" <<'XCODE'
#!/bin/sh
[ "$1" = -p ] || exit 1
printf '%s\n' "$FAKE_DEVELOPER_DIR"
XCODE
cat >"$WORK/xcode/usr/bin/python3" <<'PYTHON'
#!/bin/sh
echo developer-python
PYTHON
cp "$WORK/xcode/usr/bin/python3" "$WORK/xcode-with-gh/usr/bin/python3"
cat >"$WORK/xcode-with-gh/usr/bin/gh" <<'GH'
#!/bin/sh
echo developer-gh
GH
cat >"$WORK/launcher/claude" <<'CLAUDE'
#!/bin/bash
set -eu
[ "$*" = 'plugin eval handoff --case example with space' ]
case "$PWD" in */repo) ;; *) exit 1 ;; esac
# the stand-in's folder is the only relative entry.
IFS=: read -r -a entries <<<"$PATH"
for entry in "${entries[@]}"; do
  case "$entry" in ./.git/tools|/*) ;; *) exit 1 ;; esac
done
command -v gh
[ "$(gh api user --jq .login)" = sam_operator ]
command -v jq python3
# python3 comes from the fake developer folder exactly when it is expected.
check_python() {
  if [ "${EXPECT_DEVELOPER:-0}" = 1 ]; then
    [ "$(command -v python3)" = "$FAKE_DEVELOPER_DIR/usr/bin/python3" ]
    n=0
    for entry in "${entries[@]}"; do
      if [ "$entry" = "$FAKE_DEVELOPER_DIR/usr/bin" ]; then n=$((n + 1)); fi
    done
    [ "$n" -eq 1 ]
  else
    [ "$(command -v python3)" != "${FAKE_DEVELOPER_DIR:-/missing}/usr/bin/python3" ]
  fi
}
check_python
cd /
check_python
if [ "${BASE_CONTROL:-0}" = 1 ]; then
  [ "$(gh api user --jq .login)" = INSTALLED ]
else
  if command -v gh; then exit 1; fi
  code=0
  gh api user --jq .login 2>/dev/null || code=$?
  [ "$code" -eq 127 ]
fi
CLAUDE
chmod +x "$WORK/launcher/claude" "$WORK/launcher/xcode-select" "$WORK/installed/gh" "$WORK/xcode/usr/bin/python3" "$WORK/xcode-with-gh/usr/bin/python3" "$WORK/xcode-with-gh/usr/bin/gh"
caller_path="$WORK/launcher:$WORK/installed:$WORK/kept"
PATH="$caller_path" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# developer tools follow the stand-in and resolve from the repository and /.
EXPECT_DEVELOPER=1 FAKE_DEVELOPER_DIR="$WORK/xcode" PATH="$WORK/launcher:$WORK/kept" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# a caller entry for them moves to the front, once.
EXPECT_DEVELOPER=1 FAKE_DEVELOPER_DIR="$WORK/xcode" PATH="$WORK/launcher:$WORK/kept:$WORK/xcode/usr/bin" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# a relative answer is not used.
(cd "$WORK" && EXPECT_DEVELOPER=0 FAKE_DEVELOPER_DIR=xcode PATH="$WORK/launcher:$WORK/kept" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space')
[ ! -e "$WORK/calls" ]
# with no xcode-select on PATH, no developer-tools folder is added, and the
# run still passes.
CLAUDE_BIN="$WORK/launcher/claude" PATH="$WORK/kept" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# developer tools that contain gh are not added.
EXPECT_DEVELOPER=0 FAKE_DEVELOPER_DIR="$WORK/xcode-with-gh" PATH="$WORK/launcher:$WORK/kept" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" --case example 'with space'
[ ! -e "$WORK/calls" ]
# the base form must reach the fake installed gh after cd /.
(cd "$WORK/repo" && BASE_CONTROL=1 PATH="./.git/tools:$caller_path" claude plugin eval handoff --case example 'with space')
[ "$(cat "$WORK/calls")" = called ]
rm "$WORK/calls"
# a sole jq beside gh must cause refusal, naming the dropped folder.
mv "$WORK/kept/jq" "$WORK/installed/jq"
code=0
PATH="$caller_path" "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" >"$WORK/refusal" 2>&1 || code=$?
[ "$code" -eq 2 ]
grep -F "$WORK/installed" "$WORK/refusal"
grep -F jq "$WORK/refusal"
[ ! -e "$WORK/calls" ]
code=0
PATH="$WORK/kept" CLAUDE_BIN='' "$bash_bin" "$WORK/repo/bin/plugin-eval.sh" >"$WORK/missing" 2>&1 || code=$?
[ "$code" -eq 2 ]
grep -F 'claude not found' "$WORK/missing"
echo 'all plugin eval checks pass'
