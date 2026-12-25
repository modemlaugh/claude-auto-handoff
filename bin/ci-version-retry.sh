#!/usr/bin/env bash
# usage: ci-version-retry.sh <version> <commit> <result> <step> <limit> <marker>
#        [<checks result> <checks step> <macos result> <macos step>
#        <mutations result>]
#    or: ci-version-retry.sh --prior <version> <commit> <marker>
# marker is "version commit count", or empty on a miss.
# --prior prints count=<n>: the count that the marker holds for this version
# and commit, or 0. the job that unpacks the cached marker runs it, and that
# count is the job's only output; the report job builds its marker from it, so
# the count is checked again there.
# a verdict resets the row; unique cache keys let later runs replace that state.
# a run with no answer (a result that is not success or failure, or the step
# no-verdict) counts; its eighth in a row (the limit) reports and records.
# when the verdict job left no result and the job results come too, the
# result is read from them with no mutation summary: a failed job is a real
# failure that reports at once, and anything else is no answer. the mutations
# result is the one that ci-version-result.sh --shards settled from the marks
# of failed shards.
# a marker with this run's version and commit and no count means the row job
# gave no answer; a run with no answer then saves no row, so the next run goes
# on from the last saved row, and this run is not counted.
# output: report=<true|false> record=<true|false> save=<true|false> count=<n>,
# where save says whether the report job saves the row. when
# CI_VERSION_STEP_FILE names a file, the step that the issue names goes there.
set -u
# only bounded decimal data may enter arithmetic; cache writers are untrusted.
count=0
nocount=false
prior() {
  local version=$1 commit=$2 old_version old_commit old_count
  read -r old_version old_commit old_count <<< "$3"
  if [ "$old_version" = "$version" ] && [ "$old_commit" = "$commit" ]; then
    case "$old_count" in
      '') nocount=true ;;
      *[!0-9]*) ;;
      *)
        if [ "${#old_count}" -le 9 ]; then
          count=$((10#$old_count))
        fi
        ;;
    esac
  fi
}
if [ "${1:-}" = --prior ]; then
  [ $# -eq 4 ] || exit 2
  prior "$2" "$3" "$4"
  printf 'count=%s\n' "$count"
  exit 0
fi
[ $# -eq 6 ] || [ $# -eq 11 ] || exit 2
version=$1 commit=$2 result=$3 step=$4 limit=$5 marker=$6
if [ -z "$result" ] && [ $# -eq 11 ]; then
  line=$("$(dirname "$0")/ci-version-result.sh" "$7" "$8" "$9" "${10}" "${11}" '') || exit 2
  result=${line%% *} step=${line#* }
fi
case "$limit" in
  ''|*[!0-9]*) exit 2 ;;
esac
[ "${#limit}" -le 9 ] || exit 2
limit=$((10#$limit))
prior "$version" "$commit" "$marker"
report=false record=true save=true
if [ "$result" != success ] && [ "$step" = no-verdict ]; then
  count=$((count + 1))
  record=false
  if [ "$nocount" = true ]; then save=false; fi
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
printf 'report=%s record=%s save=%s count=%s\n' "$report" "$record" "$save" "$count"
