#!/usr/bin/env bash
# usage: ci-version-retry.sh <version> <commit> <result> <step> <limit> <marker>
#        [<checks result> <checks step> <macos result> <macos step>
#        <mutations result>]
# marker is "version commit count" from the latest cache, or empty on a miss.
# a verdict resets the row; unique cache keys let later runs replace that state.
# a run with no answer (a result that is not success or failure, or the step
# no-verdict) counts; its eighth in a row (the limit) reports and records.
# when the verdict job left no result and the job results come too, the
# result is read from them with no mutation summary: a failed job is a real
# failure that reports at once, and anything else is no answer.
# output: report=<true|false> record=<true|false> count=<n>. when
# CI_VERSION_STEP_FILE names a file, the step that the issue names goes there.
set -u
[ $# -eq 6 ] || [ $# -eq 11 ] || exit 2
version=$1 commit=$2 result=$3 step=$4 limit=$5 marker=$6
if [ -z "$result" ] && [ $# -eq 11 ]; then
  line=$("$(dirname "$0")/ci-version-result.sh" "$7" "$8" "$9" "${10}" "${11}" '') || exit 2
  result=${line%% *} step=${line#* }
fi
# Only bounded decimal data may enter arithmetic; cache writers are untrusted.
case "$limit" in
  ''|*[!0-9]*) exit 2 ;;
esac
[ "${#limit}" -le 9 ] || exit 2
limit=$((10#$limit))
count=0
read -r old_version old_commit old_count <<< "$marker"
if [ "$old_version" = "$version" ] && [ "$old_commit" = "$commit" ]; then
  case "$old_count" in
    ''|*[!0-9]*) ;;
    *)
      if [ "${#old_count}" -le 9 ]; then
        count=$((10#$old_count))
      fi
      ;;
  esac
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
if [ -n "${CI_VERSION_STEP_FILE:-}" ]; then
  printf '%s\n' "${step:-no-verdict}" > "$CI_VERSION_STEP_FILE" || exit 2
fi
printf 'report=%s record=%s count=%s\n' "$report" "$record" "$count"
