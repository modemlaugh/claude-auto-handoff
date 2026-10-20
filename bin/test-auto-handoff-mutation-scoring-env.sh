#!/usr/bin/env bash
# the scoring suite (bin/test-auto-handoff-mutation-scoring.sh) does not read
# a caller's gate settings: run with AUTO_HANDOFF_MUTATIONS,
# AUTO_HANDOFF_MOD, MUTATION_TMP, MUTATION_JOBS and the three limits
# (MUTATION_TIMEOUT, MUTATION_CAP, MUTATION_GROUP_CAP) exported, as a caller
# of the gate would have them, it still passes. its "no list named" case once
# ran the caller's list instead of the mod's; a caller's MUTATION_JOBS or
# limit of 0 would make every case a setup error. SCORING points at the suite under
# test (a baseline run against an older copy).

set -u
cd "$(dirname "$0")/.." || exit 1
SCORING="${SCORING:-bin/test-auto-handoff-mutation-scoring.sh}"
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT

# a caller's list whose one line survives: run in place of the mod's list,
# it fails the "no list named" case.
printf '%s\n' "a caller's line|suite > guard nine|s/'none'/'pass'/" >"$WORK/caller.list"
mkdir -p "$WORK/mod"
if AUTO_HANDOFF_MUTATIONS="$WORK/caller.list" AUTO_HANDOFF_MOD="$WORK/mod" MUTATION_TMP="$WORK/tmp" \
  MUTATION_JOBS=0 MUTATION_TIMEOUT=0 MUTATION_CAP=0 MUTATION_GROUP_CAP=0 bash "$SCORING" >"$WORK/out" 2>&1; then
  echo "PASS: the scoring suite passes with a caller's gate settings exported"
  echo "fails: 0"
else
  echo "FAIL: the scoring suite fails with a caller's gate settings exported: $(grep '^FAIL' "$WORK/out" |tr '\n' '|')"
  echo "fails: 1"
  exit 1
fi
