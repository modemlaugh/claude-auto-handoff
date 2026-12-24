#!/usr/bin/env bash
# the new-version workflow carries the retry script's decision into the cache
# and the report. these checks read the workflow's text: the row's restore
# prefix, its two keys and the marker must agree, the row must not be saved
# under a record's key, and the report and the record must take their
# decisions from the script, with no other condition on the steps that
# report and save. a failed check job must still reach the report when the
# verdict job or the row job leaves no answer, and the row job must run
# whatever the check jobs do. a cache entry is not verified, and its restore
# can write any file of the runner, so no job that may write issues unpacks
# one: the row is restored in a job whose token only reads, whose only
# output is its count, and the report job checks that count again. a shard
# that fails leaves a mark of its own, since github's one result for the
# matrix can hide it, and the verdict and report jobs both look for the marks.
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
# job_names: the name of each job of the workflow, one a line.
job_names() {
  awk '
    /^jobs:/ { on = 1; next }
    on && /^[^ #]/ { exit }
    on && /^  [A-Za-z0-9_-]+:[[:space:]]*$/ { sub(/^  /, ""); sub(/:.*/, ""); print }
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
# jobkey <job text> <name>: the value of the job's own key of that name (not
# a step's), or nothing.
jobkey() {
  printf '%s\n' "$1" | sed -n "s/^    $2: *//p" | head -n 1
}
# lineof <text> <literal>: the number of the first line of the text that
# holds the literal, or nothing.
lineof() {
  printf '%s\n' "$1" | grep -nF -- "$2" | head -n 1 | cut -d: -f1
}
before() { [ -n "$1" ] && [ -n "$2" ] && [ "$1" -lt "$2" ]; }

row=$(job row)
restore=$(stepof row 'Restore the row')
read_step=$(stepof row 'Read the row')
report=$(job report)
decide=$(stepof report 'Decide and write the row')
save=$(stepof report 'Save the row')
issue=$(stepof report 'Open the issue')
record=$(job record)

for part in row restore read_step report decide save issue record; do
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
check 'the marker is read from the restored path' grep -qF 'marker=$(cat .ci-record/marker' <<< "$read_step"
check 'the row is read after it is restored' \
  before "$(lineof "$row" '- name: Restore the row')" "$(lineof "$row" '- name: Read the row')"
check 'the row job reads the count for the version and the commit of this run' \
  grep -qF 'bin/ci-version-retry.sh --prior "$VERSION" "$COMMIT" "$marker" >> "$GITHUB_OUTPUT"' <<< "$read_step"
check 'the row job compares the version of the run' grep -qF 'VERSION: ${{ needs.which.outputs.version }}' <<< "$read_step"
check 'the row job compares the commit of the run' grep -qF 'COMMIT: ${{ github.sha }}' <<< "$read_step"
check 'the script reads the version and the commit of this run' \
  grep -qF 'bin/ci-version-retry.sh "$VERSION" "$COMMIT"' <<< "$decide"
check 'the version is the version of the run' grep -qF 'VERSION: ${{ needs.which.outputs.version }}' <<< "$decide"
check 'the commit is the commit of the run' grep -qF 'COMMIT: ${{ github.sha }}' <<< "$decide"
check 'the limit is the one workflow setting' grep -qF '"$NOANSWER_LIMIT"' <<< "$decide"
check 'the script outputs go to the job outputs' grep -qF 'for field in $line; do echo "$field" >> "$GITHUB_OUTPUT"; done' <<< "$decide"

# the marker that is saved is the one this job wrote: its folder is made
# first, and nothing after the write and before the save touches it.
write_at=$(lineof "$report" "> .ci-record/marker")
check 'the marker folder is made before the marker is written' \
  before "$(lineof "$report" 'mkdir -p .ci-record')" "$write_at"
save_at=$(lineof "$report" '- name: Save the row')
check 'the marker is written before the row is saved' before "$write_at" "$save_at"
touched=
if before "$write_at" "$save_at"; then
  touched=$(printf '%s\n' "$report" | sed -n "$((write_at + 1)),$((save_at - 1))p" | grep -F '.ci-record')
fi
check 'nothing touches the marker between its write and the save' test -z "$touched"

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
for need in which row check macos mutations verdict; do
  check "the report job waits for $need" grep -qE "(\\[| )$need(,|\\])" <<< "$rneeds"
done
rif=$(jobkey "$report" if)
check 'the report job runs whatever an earlier job did' grep -qF 'always()' <<< "$rif"
check 'the report job runs on the which action alone, after any earlier job' \
  test "$rif" = "always() && needs.which.outputs.action == 'check'"
rest=${rif//needs.which.outputs.action/}
check 'the report job does not wait on another job answering' test "${rest#*outputs.}" = "$rest"
check 'the report job is not tied to the verdict job' test "${rif#*verdict}" = "$rif"
check 'the report job is not tied to the row job' test "${rif#*row}" = "$rif"
for pair in 'CHECK: ${{ needs.check.result }}' 'CHECK_STEP: ${{ needs.check.outputs.step }}' \
  'MACOS: ${{ needs.macos.result }}' 'MACOS_STEP: ${{ needs.macos.outputs.step }}' \
  'MUTATIONS: ${{ needs.mutations.result }}' 'RESULT: ${{ needs.verdict.outputs.result }}' \
  'PRIOR: ${{ needs.row.outputs.count }}'; do
  check "the script gets ${pair%%:*}" grep -qF "$pair" <<< "$decide"
done
check 'the script gets every job result' \
  grep -qF '"$RESULT" "$STEP" "$NOANSWER_LIMIT" "$marker" "$CHECK" "$CHECK_STEP" "$MACOS" "$MACOS_STEP" "$MUTATIONS"' <<< "$decide"
check 'the script writes the step for the issue' grep -qF 'CI_VERSION_STEP_FILE' <<< "$decide"
check 'the marker the script reads is the count of the row job, for this run' \
  grep -qF 'marker="$VERSION $COMMIT $PRIOR"' <<< "$decide"

# whether a failure is reported and whether the row is saved is the script's
# decision alone: the decide step runs whatever another job answered, the
# row is saved on the script's save field and nothing else, and the only
# other step condition of the report job is the issue's.
check 'the decide step runs whatever another job answered' test -z "$(field "$decide" if)"
check 'the row is saved on the decision of the script alone' \
  test "$(field "$save" if)" = "steps.decide.outputs.save == 'true'"
check 'the report job has no other step condition' \
  test "$(printf '%s\n' "$report" | grep -c '^        if:')" = 2
check 'the row job has no step condition' test -z "$(printf '%s\n' "$row" | grep '^        if:')"
# the row job must run whatever the check jobs do: if it waited for them, a
# check job that gave no answer would skip it, and every run with no answer
# would have no count.
check 'the row job waits only for the which job' test "$(jobkey "$row" needs)" = which
check 'the row job runs on the which action alone' \
  test "$(jobkey "$row" if)" = "needs.which.outputs.action == 'check'"
check 'the record is saved on the report job and its decision alone' \
  test "$(jobkey "$record" if)" = "always() && needs.which.outputs.action == 'check' && needs.report.result == 'success' && needs.report.outputs.record == 'true'"
check 'the record job has no step condition' test -z "$(printf '%s\n' "$record" | grep '^        if:')"

# a cache entry is not verified and its restore can write any file of the
# runner, so no job that may write issues unpacks one (a lookup-only restore
# downloads nothing). a job takes the workflow's permissions unless it names
# its own.
top=$(awk '/^permissions:/ { on = 1; print; next } on && /^[^ ]/ { exit } on { print }' "$wf")
writes() { grep -qE 'issues: *write|write-all' <<< "$1"; }
# unpacks <job>: how many cache restores of the job unpack an entry.
unpacks() {
  job "$1" | awk '
    function flush() { if (cache && !lookup) n++; cache = 0; lookup = 0 }
    /^      - / { flush() }
    /uses: *actions\/cache(\/restore)?@/ { cache = 1 }
    /lookup-only: *true/ { lookup = 1 }
    END { flush(); print n + 0 }
  '
}
writers=
for name in $(job_names); do
  text=$(job "$name")
  if writes "$text" || { ! grep -q '^    permissions:' <<< "$text" && writes "$top"; }; then
    writers="$writers $name"
    check "the $name job, which may write issues, unpacks no cache entry" test "$(unpacks "$name")" = 0
  fi
done
check 'the report job is one of the jobs that may write issues' grep -qE '(^| )report( |$)' <<< "$writers"
check 'the row job may not write issues' test -z "$(grep -E '(^| )row( |$)' <<< "$writers")"
check 'the row job names no permissions of its own' test -z "$(grep '^    permissions:' <<< "$row")"
check 'the workflow token only reads the contents' \
  test "$(printf '%s\n' "$top" | sed -n '2,$p' | sed 's/^ *//')" = 'contents: read'
check 'the row job unpacks the row' test "$(unpacks row)" = 1
# a mark is an artifact that a check job wrote, so a job that may write issues
# does not unpack one either: it downloads the archive as it is.
for name in $writers; do
  text=$(job "$name")
  check "the $name job, which may write issues, unpacks no artifact" \
    test "$(grep -c 'uses: *actions/download-artifact@' <<< "$text")" = "$(grep -c '^          skip-decompress: true$' <<< "$text")"
done

# the marks of failed shards.
shard=$(job mutations)
mark=$(stepof mutations 'Mark the failed shard')
upload=$(stepof mutations 'Upload the mark')
mark_name=$(field "$upload" name)
mark_prefix='failed-shard-${{ github.run_attempt }}-'
check 'a failed shard writes a mark, and only a failed one' test "$(field "$mark" if)" = 'failure()'
check 'a failed shard uploads its mark, and only a failed one' test "$(field "$upload" if)" = 'failure()'
check 'the mark is uploaded as an artifact' grep -qF 'uses: actions/upload-artifact@' <<< "$upload"
check 'the mark is written where the upload finds it' \
  grep -qF '> "$RUNNER_TEMP/failed-shard"' <<< "$mark"
check 'the upload takes the mark that was written' \
  test "$(field "$upload" path)" = '${{ runner.temp }}/failed-shard'
check 'a mark that is missing fails its upload' test "$(field "$upload" if-no-files-found)" = error
check 'each shard of each attempt has a mark of its own' \
  test "$mark_name" = "$mark_prefix"'${{ matrix.shard }}'
# a step that failed after them would leave no mark.
check 'the mark is written and uploaded after every other step of the shard' \
  test "$(printf '%s\n' "$shard" | grep '^      - ' | tail -n 2)" = '      - name: Mark the failed shard
      - name: Upload the mark'
for pair in 'verdict/Decide the verdict' 'report/Decide and write the row'; do
  name=${pair%%/*}
  text=$(job "$name")
  marks=$(stepof "$name" 'Look for the marks of failed shards')
  settle=$(stepof "$name" "${pair#*/}")
  check "the $name job downloads the marks" \
    grep -qF 'uses: actions/download-artifact@' <<< "$marks"
  check "the $name job looks for the marks of this attempt, of any shard" \
    test "$(field "$marks" pattern)" = "$mark_prefix*"
  check "the $name job looks for the marks whatever the jobs before it did" test -z "$(field "$marks" if)"
  check "the $name job goes on when the marks cannot be looked for" \
    test "$(field "$marks" continue-on-error)" = true
  check "the $name job limits the time to look for the marks" test -n "$(field "$marks" timeout-minutes)"
  check "the $name job puts every mark in the one folder" \
    test "$(field "$marks" path) $(field "$marks" merge-multiple)" = 'marks true'
  check "the $name job does not unpack a mark" test "$(field "$marks" skip-decompress)" = true
  check "the $name job looks for the marks before it decides" \
    before "$(lineof "$text" '- name: Look for the marks of failed shards')" "$(lineof "$text" "- name: ${pair#*/}")"
  # the outcome, not the conclusion: continue-on-error makes that a success.
  check "the $name job knows whether the marks could be looked for" \
    test "$(field "$marks" id) $(field "$settle" MARKS)" = 'marks ${{ steps.marks.outcome }}'
  check "the $name job starts from the combined result of the shards" \
    test "$(field "$settle" MUTATIONS)" = '${{ needs.mutations.result }}'
  check "the $name job reads the shards' result from the marks before it decides" \
    before "$(lineof "$settle" 'MUTATIONS=$(bin/ci-version-result.sh --shards "$MUTATIONS" "$MARKS" marks)')" \
    "$(lineof "$settle" 'line=$(')"
done
check 'the verdict is read from the settled result of the shards' \
  grep -qF '"$CHECK" "$CHECK_STEP" "$MACOS" "$MACOS_STEP" "$MUTATIONS" "$SUMMARY"' <<< "$(stepof verdict 'Decide the verdict')"
# the summary takes every artifact of its own pattern as a shard's result.
check 'the summary does not take a mark for a result' \
  test "$(field "$(stepof verdict 'Download shard results')" pattern) ${mark_name#mutation-}" = "mutation-* $mark_name"
routs=$(printf '%s\n' "$row" | awk '/^    outputs:/ { on = 1; next } on && /^    [^ ]/ { exit } on { sub(/^ */, ""); print }')
check 'the row job passes on its count and nothing else' test "$routs" = 'count: ${{ steps.prior.outputs.count }}'
check 'the count comes from the step that reads the row' grep -qF 'id: prior' <<< "$read_step"
[ "$fails" -eq 0 ]
