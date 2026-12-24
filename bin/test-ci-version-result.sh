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
for count in 0 5 7; do
  args=()
  for ((i=0; i<count; i++)); do args+=(success); done
  # an empty array is an unbound variable to bash 3.2, the bash macOS ships.
  bash bin/ci-version-result.sh ${args[@]+"${args[@]}"} >/dev/null 2>&1
  if [ "$?" -eq 2 ]; then echo "ok    arity $count"; else fails=$((fails + 1)); fi
done
[ "$fails" -eq 0 ]
