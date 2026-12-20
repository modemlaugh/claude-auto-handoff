#!/usr/bin/env bash
# the new-version workflow carries the retry script's decision into the cache
# and the report. these checks read the workflow's text: the row's restore
# prefix, its two keys and the marker must agree, the row must not be saved
# under a record's key, and the report and the record must take their
# decisions from the script. a failed check job must still reach the report
# when the verdict job leaves no answer.
# shellcheck disable=SC2016  # the texts searched are the workflow's own, with
# ${{ ... }} and $VAR in them: single quotes keep them literal.
set -u
cd "$(dirname "$0")/.." || exit 1
wf=${CI_VERSION_WORKFLOW:-.github/workflows/new-claude-code.yml}
fails=0
ok() { echo "ok    $1"; }
bad() { echo "FAIL  $1"; fails=$((fails + 1)); }
# check <label> <command ...>: the command must succeed.
check() {
  local label=$1
  shift
  if "$@"; then ok "$label"; else bad "$label"; fi
}

# job <name>: the lines of a job of the workflow.
job() {
  awk -v want="  $1:" '
    $0 == want { on = 1; next }
    on && /^  [A-Za-z0-9_-]+:/ { exit }
    on { print }
  ' "$wf"
}
# stepof <job> <step name>: the lines of one step of a job.
stepof() {
  job "$1" | awk -v want="      - name: $2" '
    $0 == want { on = 1; print; next }
    on && /^      - / { exit }
    on { print }
  '
}
# field <text> <name>: the value after "name:" on its first line in the text.
field() {
  printf '%s\n' "$1" | sed -n "s/^ *$2: *//p" | head -n 1
}

report=$(job report)
restore=$(stepof report 'Restore the row')
decide=$(stepof report 'Decide and write the row')
save=$(stepof report 'Save the row')
issue=$(stepof report 'Open the issue')
record=$(job record)

for part in report restore decide save issue record; do
  eval "text=\$$part"
  if [ -z "$text" ]; then bad "the workflow has the $part part"; fi
done

restore_key=$(field "$restore" key)
save_key=$(field "$save" key)
prefix=$(printf '%s\n' "$restore" | awk '/restore-keys:/ { on = 1; next } on { sub(/^ */, ""); print; exit }')
restore_path=$(field "$restore" path)
save_path=$(field "$save" path)

same() { [ -n "$1" ] && [ "$1" = "$2" ]; }
starts() { case "$1" in "$2"*) [ -n "$2" ];; *) return 1;; esac; }

check 'the row is restored and saved under the same key' same "$restore_key" "$save_key"
check 'the restore prefix is the start of the row key' starts "$restore_key" "$prefix"
check 'the restore prefix is the row prefix' starts "$prefix" 'ci-noanswer-${{ needs.which.outputs.version }}-${{ github.sha }}-'
check 'the restore prefix ends at the run (a trailing dash)' test "${prefix%-}-" = "$prefix"
check 'the row key names the run and its attempt' starts "$restore_key" "${prefix}\${{ github.run_id }}-\${{ github.run_attempt }}"
check 'the restore prefix does not name the run' test "${prefix#*run_id}" = "$prefix"
not_record_key() {
  case "$1" in ci-failed-*|ci-passed-*) return 1;; *) return 0;; esac
}
check 'the row is not saved under a failure record key' not_record_key "$save_key"
check 'the row is saved under its own key prefix' starts "$save_key" 'ci-noanswer-'
check 'the row and the marker share one path' same "$restore_path" "$save_path"
check 'the row path is the marker the script reads' test "$restore_path" = '.ci-record/marker'
check 'the marker is written from the version, the commit and the count' \
  grep -qF "printf '%s %s %s\\n' \"\$VERSION\" \"\$COMMIT\" \"\$count\" > .ci-record/marker" <<< "$decide"
check 'the marker is read from the same path' grep -qF '.ci-record/marker' <<< "$decide"
check 'the script reads the version and the commit of this run' \
  grep -qF 'bin/ci-version-retry.sh "$VERSION" "$COMMIT"' <<< "$decide"
check 'the version is the version of the run' grep -qF 'VERSION: ${{ needs.which.outputs.version }}' <<< "$decide"
check 'the commit is the commit of the run' grep -qF 'COMMIT: ${{ github.sha }}' <<< "$decide"
check 'the limit is the one workflow setting' grep -qF '"$NOANSWER_LIMIT"' <<< "$decide"
check 'the script outputs go to the job outputs' grep -qF 'for field in $line; do echo "$field" >> "$GITHUB_OUTPUT"; done' <<< "$decide"

# the record job and the row do not share a key.
record_key=$(field "$(stepof record 'Save the record')" key)
check 'the record job saves under a record key' grep -qE "ci-passed-.*ci-failed-" <<< "$record_key"
check 'the record job does not save a row key' test "${record_key#*ci-noanswer}" = "$record_key"

# the decisions come from the script.
check 'the issue opens on the decision of the script' \
  test "$(field "$issue" if)" = "steps.decide.outputs.report == 'true'"
check 'the record is saved on the decision of the script' \
  grep -qF "needs.report.outputs.record == 'true'" <<< "$(field "$record" if)"
check 'the record is saved after the report job succeeded' \
  grep -qF "needs.report.result == 'success'" <<< "$(field "$record" if)"
check 'the report job passes on the decision to the record job' \
  grep -qF "record: \${{ steps.decide.outputs.record }}" <<< "$report"
check 'the issue names the step the script settled' \
  grep -qF 'STEP: ${{ steps.decide.outputs.step }}' <<< "$issue"

# a failed check job reaches the report whatever else gave no answer.
rneeds=$(field "$report" needs)
for need in which check macos mutations verdict; do
  check "the report job waits for $need" grep -qE "(\\[| )$need(,|\\])" <<< "$rneeds"
done
rif=$(field "$report" if)
check 'the report job runs whatever an earlier job did' grep -qF 'always()' <<< "$rif"
rest=${rif//needs.which.outputs.action/}
check 'the report job does not wait on another job answering' test "${rest#*outputs.}" = "$rest"
check 'the report job is not tied to the verdict job' test "${rif#*verdict}" = "$rif"
for pair in 'CHECK: ${{ needs.check.result }}' 'CHECK_STEP: ${{ needs.check.outputs.step }}' \
  'MACOS: ${{ needs.macos.result }}' 'MACOS_STEP: ${{ needs.macos.outputs.step }}' \
  'MUTATIONS: ${{ needs.mutations.result }}' 'RESULT: ${{ needs.verdict.outputs.result }}'; do
  check "the script gets ${pair%%:*}" grep -qF "$pair" <<< "$decide"
done
check 'the script gets every job result' \
  grep -qF '"$RESULT" "$STEP" "$NOANSWER_LIMIT" "$marker" "$CHECK" "$CHECK_STEP" "$MACOS" "$MACOS_STEP" "$MUTATIONS"' <<< "$decide"
check 'the script writes the step for the issue' grep -qF 'CI_VERSION_STEP_FILE' <<< "$decide"

# A restored link must not redirect the privileged job's marker write.
check 'restored paths are removed before the marker is written' \
  grep -qF 'rm -rf .ci-record' <<< "$decide"
[ "$fails" -eq 0 ]
