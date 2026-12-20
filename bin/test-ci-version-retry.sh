#!/usr/bin/env bash
# exercise retry decisions and the identity carried in the cached marker.
set -u
cd "$(dirname "$0")/.." || exit 1
fails=0
expect() {
  local want=$1 out
  shift
  out=$(bash bin/ci-version-retry.sh "$@")
  if [ "$out" = "$want" ]; then echo "ok $*"; else echo "FAIL $*: $out"; fails=$((fails + 1)); fi
}
for n in 0 1 2 3 4 5 6; do
  expect "report=false record=false count=$((n+1))" 1.2.3 abc failure no-verdict 8 "1.2.3 abc $n"
done
expect 'report=true record=true count=8' 1.2.3 abc failure no-verdict 8 '1.2.3 abc 7'
expect 'report=true record=true count=9' 1.2.3 abc failure no-verdict 8 '1.2.3 abc 8'
expect 'report=false record=false count=1' 1.2.4 abc failure no-verdict 8 '1.2.3 abc 7'
expect 'report=false record=false count=1' 1.2.3 def failure no-verdict 8 '1.2.3 abc 7'
expect 'report=true record=true count=0' 1.2.3 abc failure setup 8 '1.2.3 abc 7'
expect 'report=false record=true count=0' 1.2.3 abc success none 8 '1.2.3 abc 7'
expect 'report=false record=false count=1' 1.2.3 abc failure no-verdict 8 '1.2.3 abc 0'
expect 'report=true record=true count=1' 1.2.3 abc failure no-verdict 1 ''
expect 'report=false record=false count=1' 1.2.3 abc failure no-verdict 8 ''
# a verdict job that left no outputs gives an empty result: no answer too.
for n in 0 1 2 3 4 5 6; do
  expect "report=false record=false count=$((n+1))" 1.2.3 abc '' no-verdict 8 "1.2.3 abc $n"
done
expect 'report=false record=false count=1' 1.2.3 abc '' no-verdict 8 ''
expect 'report=true record=true count=8' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 7'
expect 'report=true record=true count=1' 1.2.3 abc '' no-verdict 1 ''
expect 'report=false record=false count=1' 1.2.4 abc '' no-verdict 8 '1.2.3 abc 7'
for result in cancelled skipped unknown; do
  expect 'report=false record=false count=1' 1.2.3 abc "$result" no-verdict 8 ''
done
# with the job results beside it, an empty result is read from them: a
# failed job is a real failure that reports at once, whatever the count was.
expect 'report=true record=true count=0' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 5' failure unit-tests success '' success
expect 'report=true record=true count=0' 1.2.3 abc '' no-verdict 8 '' success '' failure '' success
expect 'report=true record=true count=0' 1.2.3 abc '' no-verdict 8 '' cancelled '' cancelled '' failure
expect 'report=false record=false count=6' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 5' success '' success '' success
expect 'report=false record=false count=6' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 5' cancelled '' success '' success
expect 'report=false record=false count=1' 1.2.3 abc '' no-verdict 8 '' skipped '' skipped '' skipped
# a result that the verdict gave is not read again from the job results.
expect 'report=false record=true count=0' 1.2.3 abc success none 8 '1.2.3 abc 7' failure unit-tests success '' success
expect 'report=false record=false count=2' 1.2.3 abc failure no-verdict 8 '1.2.3 abc 1' failure unit-tests success '' success
# the step that the issue names: the verdict's, else the one read from the
# job results, else no-verdict.
step_of() {
  local want=$1 got
  shift
  rm -f "$stepfile"
  CI_VERSION_STEP_FILE=$stepfile bash bin/ci-version-retry.sh "$@" >/dev/null
  got=$(cat "$stepfile" 2>/dev/null)
  if [ "$got" = "$want" ]; then echo "ok step $want"; else echo "FAIL step $want: $got"; fails=$((fails + 1)); fi
}
stepfile=$(mktemp "${TMPDIR:-/tmp}/ci-version-step.XXXXXX") || exit 1
trap 'rm -f "$stepfile"' EXIT
step_of 'shell-suites (suites/test-example.sh)' 1.2.3 abc failure 'shell-suites (suites/test-example.sh)' 8 ''
step_of 'no-verdict' 1.2.3 abc '' no-verdict 8 ''
step_of 'unit-tests' 1.2.3 abc '' no-verdict 8 '' success '' failure unit-tests success
step_of 'mutation-gate' 1.2.3 abc '' no-verdict 8 '' success '' success '' failure
step_of 'no-verdict' 1.2.3 abc '' no-verdict 8 '' success '' cancelled '' success
step_of 'setup' 1.2.3 abc '' no-verdict 8 '' failure '' success '' success
bash bin/ci-version-retry.sh >/dev/null 2>&1
if [ "$?" -ne 2 ]; then fails=$((fails + 1)); fi
for n in 1 5 7 8 10 12; do
  args=()
  for ((i=0; i<n; i++)); do args+=(x); done
  bash bin/ci-version-retry.sh "${args[@]}" >/dev/null 2>&1
  code=$?
  if [ "$code" -eq 2 ]; then echo "ok arity $n"; else echo "FAIL arity $n: $code"; fails=$((fails + 1)); fi
done
[ "$fails" -eq 0 ]
