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
bash bin/ci-version-retry.sh >/dev/null 2>&1
if [ "$?" -ne 2 ]; then fails=$((fails + 1)); fi
[ "$fails" -eq 0 ]
