#!/usr/bin/env bash
# exercise retry decisions and the identity carried in the cached marker.
# each line of the decision is report=, record=, save= (whether the report
# job saves the row) and count=.
# shellcheck disable=SC2016 # payloads must remain literal cache data.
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
  expect "report=false record=false save=true count=$((n+1))" 1.2.3 abc failure no-verdict 8 "1.2.3 abc $n"
done
expect 'report=true record=true save=true count=8' 1.2.3 abc failure no-verdict 8 '1.2.3 abc 7'
expect 'report=true record=true save=true count=9' 1.2.3 abc failure no-verdict 8 '1.2.3 abc 8'
expect 'report=false record=false save=true count=1' 1.2.4 abc failure no-verdict 8 '1.2.3 abc 7'
expect 'report=false record=false save=true count=1' 1.2.3 def failure no-verdict 8 '1.2.3 abc 7'
expect 'report=true record=true save=true count=0' 1.2.3 abc failure setup 8 '1.2.3 abc 7'
expect 'report=false record=true save=true count=0' 1.2.3 abc success none 8 '1.2.3 abc 7'
expect 'report=false record=false save=true count=1' 1.2.3 abc failure no-verdict 8 '1.2.3 abc 0'
expect 'report=true record=true save=true count=1' 1.2.3 abc failure no-verdict 1 ''
expect 'report=false record=false save=true count=1' 1.2.3 abc failure no-verdict 8 ''
# a verdict job that left no outputs gives an empty result: no answer too.
for n in 0 1 2 3 4 5 6; do
  expect "report=false record=false save=true count=$((n+1))" 1.2.3 abc '' no-verdict 8 "1.2.3 abc $n"
done
expect 'report=false record=false save=true count=1' 1.2.3 abc '' no-verdict 8 ''
expect 'report=true record=true save=true count=8' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 7'
expect 'report=true record=true save=true count=1' 1.2.3 abc '' no-verdict 1 ''
expect 'report=false record=false save=true count=1' 1.2.4 abc '' no-verdict 8 '1.2.3 abc 7'
for result in cancelled skipped unknown; do
  expect 'report=false record=false save=true count=1' 1.2.3 abc "$result" no-verdict 8 ''
done
# with the job results beside it, an empty result is read from them: a
# failed job is a real failure that reports at once, whatever the count was.
expect 'report=true record=true save=true count=0' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 5' failure unit-tests success '' success
expect 'report=true record=true save=true count=0' 1.2.3 abc '' no-verdict 8 '' success '' failure '' success
expect 'report=true record=true save=true count=0' 1.2.3 abc '' no-verdict 8 '' cancelled '' cancelled '' failure
expect 'report=false record=false save=true count=6' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 5' success '' success '' success
expect 'report=false record=false save=true count=6' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 5' cancelled '' success '' success
expect 'report=false record=false save=true count=1' 1.2.3 abc '' no-verdict 8 '' skipped '' skipped '' skipped
# direct job results preserve every failed step beside a missing answer.
for status in cancelled skipped '' unknown; do
  for failed in 0 2 4; do
    for missing in 0 2 4; do
      [ "$failed" != "$missing" ] || continue
      args=(success linux-step success macos-step success)
      args[failed]=failure
      args[missing]=$status
      expect 'report=true record=true save=true count=0' 1.2.3 abc '' no-verdict 8 '' "${args[@]}"
    done
  done
done
# the shards' result as the report job passes it: a mark that a failed shard
# left counts, whatever the matrix's combined result hides. with no mark, a
# shard with no answer is tried again; with no answer about the marks, a
# failed shard is not ruled out, and the run is reported.
marks=$(mktemp -d "${TMPDIR:-/tmp}/ci-version-marks.XXXXXX") || exit 1
trap 'rm -rf "$marks"' EXIT
: > "$marks/failed-shard-1-3.zip"
fallback() {
  local want=$1 shards
  shift
  shards=$(bash bin/ci-version-result.sh --shards "$@")
  expect "$want" 1.2.3 abc '' no-verdict 8 '1.2.3 abc 5' success '' success '' "$shards"
}
for status in abandoned cancelled skipped; do
  fallback 'report=true record=true save=true count=0' "$status" success "$marks"
  fallback 'report=false record=false save=true count=6' "$status" success "$marks/absent"
  fallback 'report=true record=true save=true count=0' "$status" failure "$marks/absent"
done
fallback 'report=true record=true save=true count=0' failure success "$marks/absent"
fallback 'report=false record=false save=true count=6' success success "$marks/absent"
# malformed cache fields restart the row; leading zeros are decimal.
for value in 08 0007; do
  expect "report=true record=true save=true count=$((10#$value+1))" 1.2.3 abc '' no-verdict 8 "1.2.3 abc $value"
done
for value in nope -1 1+7 1234567890 'limit[$(echo executed >&2)]'; do
  expect 'report=false record=false save=true count=1' 1.2.3 abc '' no-verdict 8 "1.2.3 abc $value"
done
# a result that the verdict gave is not read again from the job results.
expect 'report=false record=true save=true count=0' 1.2.3 abc success none 8 '1.2.3 abc 7' failure unit-tests success '' success
expect 'report=false record=false save=true count=2' 1.2.3 abc failure no-verdict 8 '1.2.3 abc 1' failure unit-tests success '' success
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
trap 'rm -rf "$marks"; rm -f "$stepfile"' EXIT
# cache data must never execute, even in an arithmetic array subscript.
sentinel="$stepfile.executed"
trap 'rm -rf "$marks"; rm -f "$stepfile" "$sentinel"' EXIT
payload='limit[$(touch '"$sentinel"')]'
expect 'report=false record=false save=true count=1' 1.2.3 abc '' no-verdict 8 "1.2.3 abc $payload"
if [ -e "$sentinel" ]; then echo 'FAIL cache executed'; fails=$((fails + 1)); fi
for value in nope '1+7' 1234567890; do
  bash bin/ci-version-retry.sh 1.2.3 abc '' no-verdict "$value" '' >/dev/null 2>&1
  if [ "$?" -ne 2 ]; then echo 'FAIL invalid limit'; fails=$((fails + 1)); fi
done
# the row job reads the cached marker with --prior and passes on only the
# count for this version and commit; anything else gives zero.
expect 'count=5' --prior 1.2.3 abc '1.2.3 abc 5'
expect 'count=0' --prior 1.2.4 abc '1.2.3 abc 5'
expect 'count=0' --prior 1.2.3 def '1.2.3 abc 5'
expect 'count=0' --prior 1.2.3 abc ''
expect 'count=8' --prior 1.2.3 abc '1.2.3 abc 08'
expect 'count=7' --prior 1.2.3 abc '1.2.3 abc 0007'
for value in nope -1 1+7 1234567890 '5 6' 'limit[$(echo executed >&2)]'; do
  expect 'count=0' --prior 1.2.3 abc "1.2.3 abc $value"
done
expect 'count=0' --prior 1.2.3 abc "1.2.3 abc $payload"
if [ -e "$sentinel" ]; then echo 'FAIL prior cache executed'; fails=$((fails + 1)); fi
for n in 0 1 2 4; do
  args=(--prior)
  for ((i=0; i<n; i++)); do args+=(x); done
  bash bin/ci-version-retry.sh "${args[@]}" >/dev/null 2>&1
  code=$?
  if [ "$code" -eq 2 ]; then echo "ok prior arity $n"; else echo "FAIL prior arity $n: $code"; fails=$((fails + 1)); fi
done
# the report job builds the marker from its own version and commit and the
# row job's count, which is empty when the row job gave no answer. a run with
# no answer then saves no row, so the next run goes on from the last saved
# row and this run is not counted; a failed job still reports at once, and a
# verdict still saves its reset.
expect 'report=false record=false save=true count=6' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 5' success '' cancelled '' success
expect 'report=false record=false save=false count=1' 1.2.3 abc '' no-verdict 8 '1.2.3 abc ' success '' cancelled '' success
expect 'report=false record=false save=false count=1' 1.2.3 abc '' no-verdict 8 '1.2.3 abc'
expect 'report=false record=false save=false count=1' 1.2.3 abc failure no-verdict 8 '1.2.3 abc '
expect 'report=false record=false save=false count=1' 1.2.3 abc cancelled no-verdict 8 '1.2.3 abc '
expect 'report=true record=true save=false count=1' 1.2.3 abc '' no-verdict 1 '1.2.3 abc '
expect 'report=true record=true save=true count=0' 1.2.3 abc '' no-verdict 8 '1.2.3 abc ' failure unit-tests success '' success
expect 'report=true record=true save=true count=0' 1.2.3 abc failure unit-tests 8 '1.2.3 abc '
expect 'report=false record=true save=true count=0' 1.2.3 abc success none 8 '1.2.3 abc '
# a count of zero is an answer of the row job (no row matched), and a
# malformed count restarts the row: both save it.
expect 'report=false record=false save=true count=1' 1.2.3 abc '' no-verdict 8 '1.2.3 abc 0' success '' cancelled '' success
expect 'report=false record=false save=true count=1' 1.2.3 abc '' no-verdict 8 '1.2.3 abc nope' success '' cancelled '' success
step_of 'shell-suites (suites/test-example.sh)' 1.2.3 abc failure 'shell-suites (suites/test-example.sh)' 8 ''
step_of 'no-verdict' 1.2.3 abc '' no-verdict 8 ''
step_of 'unit-tests' 1.2.3 abc '' no-verdict 8 '' success '' failure unit-tests success
step_of 'mutation-gate' 1.2.3 abc '' no-verdict 8 '' success '' success '' failure
step_of 'no-verdict' 1.2.3 abc '' no-verdict 8 '' success '' cancelled '' success
step_of 'setup' 1.2.3 abc '' no-verdict 8 '' failure '' success '' success
bash bin/ci-version-retry.sh >/dev/null 2>&1
if [ "$?" -ne 2 ]; then fails=$((fails + 1)); fi
# Valid fields ensure validation cannot hide acceptance of a stray argument.
bash bin/ci-version-retry.sh 1.2.3 abc success none 8 '' extra >/dev/null 2>&1
if [ "$?" -ne 2 ]; then echo 'FAIL stray argument'; fails=$((fails + 1)); fi
for n in 1 5 7 8 10 12; do
  args=()
  for ((i=0; i<n; i++)); do args+=(x); done
  bash bin/ci-version-retry.sh "${args[@]}" >/dev/null 2>&1
  code=$?
  if [ "$code" -eq 2 ]; then echo "ok arity $n"; else echo "FAIL arity $n: $code"; fails=$((fails + 1)); fi
done
[ "$fails" -eq 0 ]
