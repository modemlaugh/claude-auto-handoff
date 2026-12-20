#!/usr/bin/env bash
# usage: ci-version-retry.sh <version> <commit> <result> <step> <limit> <marker>
# marker is "version commit count" from the latest cache, or empty on a miss.
# a verdict resets the row; unique cache keys let later runs replace that state.
set -u
[ $# -eq 6 ] || exit 2
version=$1 commit=$2 result=$3 step=$4 limit=$5 marker=$6
count=0
read -r old_version old_commit old_count <<< "$marker"
if [ "$old_version" = "$version" ] && [ "$old_commit" = "$commit" ]; then
  count=${old_count:-0}
fi
report=false record=true
if [ "$result" != success ] && [ "$step" = no-verdict ]; then
  count=$((count + 1))
  record=false
  if [ "$count" -ge "$limit" ]; then
    report=true record=true
  fi
else
  count=0
  if [ "$result" != success ]; then report=true; fi
fi
printf 'report=%s record=%s count=%s\n' "$report" "$record" "$count"
