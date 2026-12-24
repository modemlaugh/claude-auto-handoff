#!/usr/bin/env bash
# the aggregate must fail closed, preserve step names and name absent verdicts.
set -u
cd "$(dirname "$0")/.." || exit 1
fails=0
expect() {
  local want=$1 out
  shift
  if out=$(bash bin/ci-version-result.sh "$@") && [ "$out" = "$want" ]; then
    echo "ok    $*"
  else
    echo "FAIL  $*: $out"
    fails=$((fails + 1))
  fi
}
expect 'success none' success '' success '' success success
expect 'failure shell-suites (suites/test-example.sh)' failure 'shell-suites (suites/test-example.sh)' success '' success success
expect 'failure setup' failure '' success '' success success
expect 'failure unit-tests' success '' failure unit-tests success success
expect 'failure setup' success '' failure '' success success
expect 'failure mutation-gate' success '' success '' failure success
expect 'failure mutation-gate' success '' success '' success failure
# a failed job takes precedence over every missing result.
for status in cancelled skipped '' unknown; do
  expect 'failure no-verdict' "$status" '' success '' success success
  expect 'failure validate' failure validate "$status" '' success success
  # the macOS job alone without an answer is no pass either.
  expect 'failure no-verdict' success '' "$status" '' success success
  # a shard with no answer leaves no result, so the summary finds the coverage
  # incomplete; no shard failed, so that is no failure of the gate.
  expect 'failure no-verdict' success '' success '' "$status" failure
  expect 'failure validate' failure validate success '' "$status" failure
  expect 'failure unit-tests' success '' failure unit-tests "$status" failure
  expect 'failure mutation-gate' "$status" '' success '' failure success
  expect 'failure mutation-gate' success '' "$status" '' failure success
  expect 'failure mutation-gate' "$status" '' "$status" '' failure failure
  expect 'failure no-verdict' success '' success '' success "$status"
done
# each failed job wins beside each other job's missing answer.
for status in cancelled skipped '' unknown; do
  for failed in 0 2 4 5; do
    for missing in 0 2 4 5; do
      [ "$failed" != "$missing" ] || continue
      args=(success linux-step success macos-step success success)
      args[failed]=failure
      args[missing]=$status
      case "$failed" in
        0) want='failure linux-step' ;;
        2) want='failure macos-step' ;;
        # the summary's failure is the missing shards' own (above).
        5) if [ "$missing" = 4 ]; then want='failure no-verdict'; else want='failure mutation-gate'; fi ;;
        *) want='failure mutation-gate' ;;
      esac
      expect "$want" "${args[@]}"
    done
  done
done
# --shards: the shards' own result. github gives a matrix one combined result,
# and a shard that got no machine hides one that failed in it, so a failed
# shard leaves a mark of its own, and one mark is enough.
work=$(mktemp -d "${TMPDIR:-/tmp}/ci-version-result.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
mkdir "$work/none" "$work/one" "$work/folder" "$work/folder/failed-shard-1-3" || exit 1
: > "$work/one/failed-shard-1-3.zip"
for status in success failure cancelled skipped abandoned '' unknown; do
  for marks in one folder; do
    for download in success failure; do
      expect failure --shards "$status" "$download" "$work/$marks"
    done
  done
  # marks looked for and none found: the combined result stands. the download
  # makes no folder when there is nothing to put in it.
  expect "$status" --shards "$status" success "$work/none"
  expect "$status" --shards "$status" success "$work/absent"
done
# marks that could not be looked for: a failed shard is not ruled out, unless
# the combined result says that every shard passed.
for download in failure cancelled skipped ''; do
  expect success --shards success "$download" "$work/absent"
  for status in failure cancelled skipped abandoned '' unknown; do
    expect failure --shards "$status" "$download" "$work/absent"
  done
done
# the two steps of the verdict job together, with the summary's failure.
verdict() {
  local want=$1 shards
  shift
  shards=$(bash bin/ci-version-result.sh --shards "$1" success "$2")
  expect "$want" success '' success '' "$shards" "$3"
}
verdict 'failure mutation-gate' abandoned "$work/one" failure
verdict 'failure mutation-gate' cancelled "$work/one" failure
verdict 'failure no-verdict' abandoned "$work/none" failure
verdict 'failure no-verdict' cancelled "$work/none" failure
verdict 'failure mutation-gate' success "$work/none" failure
verdict 'success none' success "$work/none" success
for count in 0 1 2 4; do
  args=(--shards)
  for ((i=0; i<count; i++)); do args+=(success); done
  bash bin/ci-version-result.sh "${args[@]}" >/dev/null 2>&1
  code=$?
  if [ "$code" -eq 2 ]; then echo "ok    shards arity $count"; else echo "FAIL  shards arity $count: $code"; fails=$((fails + 1)); fi
done
for count in 0 5 7; do
  args=()
  for ((i=0; i<count; i++)); do args+=(success); done
  # an empty array is an unbound variable to bash 3.2, the bash macOS ships.
  bash bin/ci-version-result.sh ${args[@]+"${args[@]}"} >/dev/null 2>&1
  if [ "$?" -eq 2 ]; then echo "ok    arity $count"; else fails=$((fails + 1)); fi
done
[ "$fails" -eq 0 ]
