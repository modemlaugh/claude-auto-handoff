#!/usr/bin/env bash
# tests for bin/ci-version-gate.sh, the gate that decides whether the new
# Claude Code version workflow runs its check jobs. the script prints one line,
# "check <reason>" or "skip <reason>", and exits 0; it exits 2 on a bad
# version, a missing argument or an unknown flag. the script runs as
# "$BASH" <script>, so a /bin/bash run of this suite tests it under bash 3.2
# too.
#
# what is checked: a recorded pass skips; a recorded fail on this commit
# skips; both records missing (as false, and as empty) check; --force checks
# whatever is recorded; an empty fourth argument counts as none; only the
# word true is a hit; a version that is not three dot-separated numbers
# (too short, a word, a suffix, a leading or trailing text, a line break),
# a missing argument, an unknown flag and a fifth argument exit 2, and print
# nothing on stdout.

set -u
cd "$(dirname "$0")/.." || exit 1
SCRIPT=$PWD/bin/ci-version-gate.sh
fails=0

pass() { echo "ok    $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }

# run <arguments...>: sets rc and out (stdout) and err (stderr).
run() {
  local tmp
  tmp=$(mktemp -d) || exit 1
  "$BASH" "$SCRIPT" "$@" >"$tmp/out" 2>"$tmp/err"
  rc=$?
  out=$(cat "$tmp/out")
  err=$(cat "$tmp/err")
  rm -r "${tmp:?}"
}
# decides <case> <word> <arguments...>: exit 0 and a first word of <word>,
# the line holding a reason after it.
decides() {
  local name=$1 want=$2
  shift 2
  run "$@"
  if [ "$rc" -eq 0 ] && [ "${out%% *}" = "$want" ] && [ "$out" != "$want" ] && [ "$(printf '%s\n' "$out" | wc -l | tr -d ' ')" = 1 ]; then
    pass "$name"
  else
    fail "$name (rc=$rc, stdout: $out)"
  fi
}
# usage_error <case> <arguments...>: exit 2, nothing on stdout, a message.
usage_error() {
  local name=$1
  shift
  run "$@"
  if [ "$rc" -eq 2 ] && [ -z "$out" ] && [ -n "$err" ]; then
    pass "$name"
  else
    fail "$name (rc=$rc, stdout: $out, stderr: $err)"
  fi
}

decides 'a pass recorded: skip' skip 2.1.3 true false
decides 'a fail recorded on this commit: skip' skip 2.1.3 false true
decides 'both hits true: skip' skip 2.1.3 true true
decides 'both misses (false): check' check 2.1.3 false false
decides 'both misses (empty): check' check 2.1.3 '' ''
decides 'a pass miss and a fail miss, one empty and one false: check' check 2.1.3 '' false
decides 'only the word true is a hit (True): check' check 2.1.3 True False
decides 'only the word true is a hit (1): check' check 2.1.3 1 1
decides 'a pass recorded, with --force: check' check 2.1.3 true false --force
decides 'a fail recorded, with --force: check' check 2.1.3 false true --force
decides 'both hits, with --force: check' check 2.1.3 true true --force
decides 'both misses, with --force: check' check 2.1.3 false false --force
decides 'a pass recorded, with an empty fourth argument: skip' skip 2.1.3 true false ''
decides 'both misses, with an empty fourth argument: check' check 2.1.3 false false ''
decides 'a version of several digits: check' check 10.20.300 false false

run 2.1.3 true false --force
case "$out" in
  'check '*force*) pass 'the --force line says why' ;;
  *) fail "the --force line says why (stdout: $out)" ;;
esac
run 2.1.3 true false
case "$out" in
  'skip '*2.1.3*) pass 'a pass skip line names the version' ;;
  *) fail "a pass skip line names the version (stdout: $out)" ;;
esac

usage_error 'a version with two parts: exit 2' 2.1 false false
usage_error 'a version that is a word: exit 2' latest false false
usage_error 'a version with a suffix: exit 2' 2.1.3-beta false false
usage_error 'a version with four parts: exit 2' 2.1.3.4 false false
usage_error 'a version with text before it: exit 2' v2.1.3 false false
usage_error 'an empty version: exit 2' '' false false
usage_error 'a version with a letter in a part: exit 2' 2.x.3 false false
usage_error 'a version with a space after it: exit 2' '2.1.3 ' false false
usage_error 'a version with a line break and more text: exit 2' "$(printf '2.1.3\nx')" false false
usage_error 'a bad version is refused even with --force' latest false false --force
usage_error 'no argument: exit 2'
usage_error 'one argument: exit 2' 2.1.3
usage_error 'two arguments: exit 2' 2.1.3 false
usage_error 'an unknown flag: exit 2' 2.1.3 false false --unknown
usage_error 'a flag that is --force with more text: exit 2' 2.1.3 false false --force=1
usage_error 'a fifth argument: exit 2' 2.1.3 false false --force extra

echo
if [ "$fails" -eq 0 ]; then echo "all ci-version-gate cases pass"; else echo "$fails ci-version-gate case(s) failed"; fi
[ "$fails" -eq 0 ]
