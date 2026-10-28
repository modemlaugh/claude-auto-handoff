#!/usr/bin/env bash
# test-auto-handoff-mutations — does the auto-handoff mod's green unit suite
# mean anything?
#
# for each load-bearing invariant, break it in a COPY of the mod and require
# `claude plugin test` to go red IN THE TEST NAMED FOR IT. a mutation that
# survives is a hole in the suite; one caught by some other test, or by a
# copy that no longer loads, proves nothing about its guard. the control run
# comes first: the unmutated copy must pass, or every mutation would score as
# caught for the wrong reason.
#
# usage: bin/test-auto-handoff-mutations.sh [--apply-only | --full-suite]
#        --apply-only prepares each mutated copy and reports the lines that
#        no longer change the file, and runs no suite: a check of the list
#        in seconds, after an edit to the mod.
#        --full-suite is the older, slower gate: every copy runs
#        every test file, one copy at a time. the reference run, before each
#        publish.
# env:   AUTO_HANDOFF_MOD (default handoff),
#        MUTATION_TMP (default a fresh mktemp dir),
#        AUTO_HANDOFF_MUTATIONS (the mutation list; default the mod's own,
#        tests/mutations.txt),
#        MUTATION_JOBS (copies run at once, a whole number from 1; default 4),
#        MUTATION_TIMEOUT (seconds a suite run may take; default 300),
#        MUTATION_CAP (MB one process of a suite run may hold; default 2048),
#        MUTATION_GROUP_CAP (MB all of a suite run's processes may hold
#        together; default 10240); each a whole number from 1
# a copy whose output holds "hooks module did not load" is BROKEN, whatever
# else failed.
#
# each suite run, the controls' included, runs under bin/mutation-guard.py: a
# mutation can make the suite loop without end, or allocate without end, and
# a run that is not bounded would hold the gate for ever or take the machine
# down. the guard ends a run that passes MUTATION_TIMEOUT, MUTATION_CAP or
# MUTATION_GROUP_CAP, kills every process of it that it can still tie to the
# run (by its group, its parent links, and a marker in the environment the
# run's processes inherit), and says why in the copy's output. the guard's
# header names the processes it cannot tie: one that started a program without
# the marker, wrote over it, or cannot be read, and that leaves the run's
# group and loses its parent between two of its scans, or before any. such a
# run is ENDED: not caught, whatever it printed before (it counts as "ended by
# a limit" too); a control ended so fails. the defaults are five times or more
# what an unmutated run of the full suite took on a 4-core Linux VM (53 s; 262
# MB in one process and 1071 MB in all, resident), and what the footprint of
# one took on a Mac (the most of three runs: 211 MB in one process and 1686 MB
# in all).
#
# how a copy runs. the control run on the full suite comes first, and
# its output names the file of every test (a "tests/<name>.test.ts:" line
# above the file's results). each test file then runs alone, unmutated, and
# must pass: a file that fails alone would make its copies' failures mean
# nothing. then each mutated copy keeps only the file of its named test and
# runs that, MUTATION_JOBS copies at once (copy m<i>). it is caught when its
# named test failed, with no load failure and no timeout, and the run ended
# by itself. every other copy,
# and every copy whose test is in no file or in two, runs again after the
# others have finished, one at a time, on the full suite (copy m<i>.full),
# and that run scores it as the old gate did, except that a catch only by a
# timeout there is TIMEOUT, not caught. so a verdict that is not "caught"
# always comes from the full suite.
#
# the trade, chosen on purpose for speed: a copy whose named
# test fails in its own file is caught, even when another file would have
# shown a load failure, which the old gate called BROKEN. no mutation in the
# list does that; --full-suite still shows it.
#
# every copy is made from one snapshot of the mod taken at the start, so an
# edit during the run cannot mix two versions. each copy writes one verdict
# file; a copy with none is an ERROR, and verdicts left in the work dir by an
# earlier run are deleted first. $MUTATION_TMP/timings.tsv holds, for each
# run, its copy, how long the copy took to make, and how long the suite ran.
#
# exit:  0 = the control passed and every mutation was caught by its own test;
#        1 = one or more mutations were not (the last line prints the count);
#        2 = a setup error (no mod, no work dir, no list, no line in the
#            list, an option the gate does not know, more than one
#            argument, or a MUTATION_JOBS or limit that is not a whole number
#            from 1);
#        3 = the control failed, or a test file failed alone, so no mutation
#            ran.
# with --apply-only: 0 = every line changes the file, and none is refused for
# its matches; 1 = one or more do not, or are.

set -u
cd "$(dirname "$0")/.." || exit 2
usage() { echo "usage: $0 [--apply-only | --full-suite]" >&2; exit 2; }
# one option at most: a second argument is refused, never dropped.
[ $# -le 1 ] || usage
mode=fast
case "${1:-}" in
  '') ;;
  --apply-only) mode=apply ;;
  --full-suite) mode=full ;;
  *) usage ;;
esac
JOBS="${MUTATION_JOBS:-4}"
case "$JOBS" in
  *[!0-9]* | 0*) echo "bad MUTATION_JOBS: '$JOBS' (a whole number from 1)" >&2; exit 2 ;;
esac
TIME_LIMIT="${MUTATION_TIMEOUT:-300}"
CAP="${MUTATION_CAP:-2048}"
GROUP_CAP="${MUTATION_GROUP_CAP:-10240}"
for v in MUTATION_TIMEOUT:"$TIME_LIMIT" MUTATION_CAP:"$CAP" MUTATION_GROUP_CAP:"$GROUP_CAP"; do
  case "${v#*:}" in
    '' | *[!0-9]* | 0*) echo "bad ${v%%:*}: '${v#*:}' (a whole number from 1)" >&2; exit 2 ;;
  esac
done
GUARD="$PWD/bin/mutation-guard.py"
MOD="${AUTO_HANDOFF_MOD:-handoff}"
LIST="${AUTO_HANDOFF_MUTATIONS:-$MOD/tests/mutations.txt}"
WORK="${MUTATION_TMP:-$(mktemp -d)}"
[ -f "$MOD/hooks/register.ts" ] || { echo "no mod at $MOD" >&2; exit 2; }
[ -f "$LIST" ] || { echo "no mutation list at $LIST" >&2; exit 2; }
mkdir -p "$WORK" || exit 2

# the list has one mutation per line: name|the test that must fail
# ("<describe> > <test>")|a perl substitution over hooks/register.ts, run with
# -0 (the whole file). each must change the file. a $ in a replacement is
# written \$. a blank line is skipped. the notes below are about the list.
#
# perl changes only the first match of a pattern, so a pattern that matches
# more than once may break another site than the one its test names, with no
# signal: new code that repeats a guarded line's text earlier in the file
# moves the mutation there. so each line's matches are counted in the
# unmutated file (a line of several substitutions, joined by "; ", has each
# counted), and a line with more than one is refused, with --apply-only too.
# so is a line of several substitutions one of which matches nothing there:
# its copy would hold only part of the change, which could still be caught.
# a line whose first match is the site it means opts in: "[first of <n>] "
# before its name, <n> being how many matches there are. a marker whose
# count no longer holds is refused as well, so a new copy of the text, or one
# removed, is read again.
#
# no line drops the cancel check from the compaction's catch alone
# (`|| isCanceled(error)`): the test engine skips a hook that throws, so no
# test can make the call reject with the engine's cancel text. the check is
# broken in place instead, both ways, and the wiring is checked only live,
# by hand, with Esc.
#
# for the same reason no line drops the in-flight check from that catch
# (`isInFlight(error)`). the in-flight lines break it on the skip,
# which the test engine can return, and in the word itself. live, the engine
# rejects the call with that word, and a live run held
# the handoff over, so the catch's check ran there.
#
# no test reaches anyCompaction's work after next on the mod's own compaction.
# the test engine raises a plugin's $.session.compact with the
# caller's arguments alone, no trigger and no messages (live, by its types,
# the engine adds both), and its next() refuses an event whose messages are
# not a list: every hook that passes the event on is skipped there, the mod's
# included, after its lines before next ran. the ten lines that break
# anyCompaction are caught on compactions a test raises with a trigger and
# messages. on the mod's own, the hook's work repeats the
# crossing's: the crossing sets the unread mark first, so the hook's
# give-back does nothing, and its compacted() writes what the crossing's
# writes. live, the hook runs (the debug log of a live run shows it).
#
# of the /goal check's set-aside and its watch, no line breaks the classic.Stop
# hook's isInert guard (no session without a person at the prompt can arm), its
# catch (no test engine call makes the hook's own work throw), the watch's
# clear at the turn's end (the watch is keyed by turn), or the subagent guard
# on the version note (the context notes share it, and a line breaks it
# there). the session's end clears every value, the trip-wire included: the
# test "every value of the state contract is reset" checks each.
#
# the compaction mark (markCompacted) is not mutated in its condition or in
# the isGiven it writes. one dispatch reads one moment, so the turn end's own
# mark reads the record as the turn end last wrote it (not compacted, not
# given), and its write misses the version check whenever a row carried the
# continuation since. a mutant there survives as an equivalent one (measured
# with this gate). the version check is what keeps the carry, and
# "turn-end mark overwrites the carry" drops it.
#
# no line drops the turn end's `await $.clock.now()` after it sends the
# continuation. that await keeps the submit inside the turn end's dispatch, so
# the mod's own prompt hook runs for the queued copy; the test engine never
# shows the race it closes, so a mutant there survives. the evidence is live:
# a probe (11 of 12 skipped without it, 0 of 12 with it) and a live run.
#
# the mod's own tools need no guard in goalNote: their hooks answer
# without next, so the generic tool.call hook never runs for them. a guard
# there survived its mutation, as dead code does, and was removed; the test
# "the mod's own tools are not the turn going on" keeps the behaviour.
#
# the session's end does not lose its cancel of the hold timer or the message
# timer in any line. it clears the arm and the message they act on, and a later
# hold-over or message cancels the old timer before it sets its own, so such a
# mutant survives as an equivalent one (measured for the hold timer).
#
# nor does any line drop the crossing's cancel of the hold timer, or its reset
# of `waiting`. a hold timer left running finds no held handoff when it fires
# (crossIfIdle checks the arm), and `waiting` outlives its crossing only when
# a prompt hook threw, which the test engine skips. such mutants survive as
# equivalent ones (measured by an independent verifier).
#
# nor does any line put the hold-over's write back after its read of the
# running turn. a turn that won has its turn.start only after the turn-end
# hook (live), so either order binds it, at turn.start; such a
# mutant survives as an equivalent one (measured by an independent verifier).
#
# nor does any line drop waitForTurn's cancel of the message timer it
# replaces. a message timer fires for one message's text: it sends that
# message once and clears it, and finds no message to send after that
# (tellIfIdle checks the text), so such a mutant survives as an equivalent one
# (measured by a sweep of every place a held message or retry is cleared).
#
# no line breaks the undo of a carried continuation's claim (unclaim, the
# catch in carryOnRow that calls it, and the leftToRow notes the crossing's
# check and stillOwed leave for it). it runs only when the store of the row
# that claimed the continuation rejects. an input row's next resolves once
# the row is kept (the declarations), and the test engine skips a hook
# beneath that fails and keeps the row, so no test can make that call
# reject (probed: a hook beneath that throws, refuses the row, rewrites a
# pinned field or ends the session; and a test's own $ holds no plugin
# state, so a test cannot call the hook directly). the undo is checked by
# reading only, and no live run has reached it.
#
# nor does any line drop deliverRetry's check that the retry is still the one
# it was called for. each caller writes that record just before the call, so
# only another dispatch that clears it in between reaches the check, which no
# test can order there; such a mutant survives as an equivalent one (measured
# by an independent verifier).
#
# nor does any line drop holdOver's cancel of an older hold timer. that timer
# was set at an earlier loss of the same handoff, and it acts only on a hold
# that no turn has bound, as the new timer does; at most it crosses the same
# hold a little sooner. such a mutant survives (measured by an independent
# verifier).
#
# nor does any line drop settleWaiting's cancel of the resend timer. no resend
# of the same continuation is pending while it waits on a prompt (a resend
# goes at once, or from its timer, which has fired), and an earlier
# crossing's resend finds its continuation no longer owed. such a mutant
# survives as an equivalent one (measured by an independent verifier).
#
# nor does any line drop deliverRetry's `due: null` while a turn runs: every
# caller has already written a record with no due time, so such a mutant
# survives as an equivalent one (measured by an independent verifier).
#
# a line must not delete a function's only call: the engine then refuses the
# module (a $.state reference it can no longer list), and every test fails for
# that alone. "old setting never carried" and "watch never settled" keep the
# call and pass it what never matches; "trip-wire not wired" keeps the call
# behind a condition that is false at run time.
#
# the clear shape. no line drops the `await $.clock.now()` after the
# SessionStart "clear" hook sends the continuation, for the reason given
# above for the turn end's; it is checked only live, by hand, on a plain
# clear. a line that
# changes the host script's text (LAST_GOAL_RECORD) is caught because the
# harness pins that text word for word, whatever the change does; the
# goal-record canary proves what the script does on the host. the wait for
# a /clear has two guards: the session's end cancels it, and clearRefused
# acts only on the crossing still waiting. one guard alone keeps the
# behaviour, so "the wait outlives the clear" drops both.

MUTATIONS=$(cat "$LIST") || exit 2
# a list with no line to run would pass while it checked nothing.
if ! grep -q . <<<"$MUTATIONS"; then
  echo "NO MUTATIONS: $LIST has no line to run, so the gate would check nothing"
  exit 2
fi

n=0
marker='^\[first of ([0-9]+)\] (.*)$'
while IFS= read -r m; do
  [ -n "$m" ] || continue
  n=$((n + 1))
  first[n]=0
  if [[ $m =~ $marker ]]; then
    first[n]=${BASH_REMATCH[1]}
    m=${BASH_REMATCH[2]}
  fi
  name[n]=${m%%|*}
  rest=${m#*|}
  expected[n]=${rest%%|*}
  expr[n]=${rest#*|}
done <<<"$MUTATIONS"

now() { perl -MTime::HiRes=time -e 'printf "%.3f\n", time'; }
start=$(now)

SNAP="$WORK/snapshot"
rm -rf "$SNAP"
cp -R "$MOD" "$SNAP" || { echo "could not copy $MOD" >&2; exit 2; }

run() { # run <dir> -> exit status of the suite; output in <dir>.out. a run
  # the guard ended leaves its reason in <dir>.ended (see ended).
  python3 -I "$GUARD" --timeout "$TIME_LIMIT" --cap "$CAP" --group-cap "$GROUP_CAP" --ended "$1.ended" \
    -- claude plugin test "$1" >"$1.out" 2>&1
}

# ended <dir>: the last run of <dir> was ended by a limit (its reason is in
# <dir>.ended).
ended() { [ -s "$1.ended" ]; }

# matches <i>: why line <i> is refused for its matches in the snapshot (see
# the list's notes), or nothing. each substitution runs with /g on a copy of
# the text in memory, which counts its matches.
matches() {
  local counts c many=0 none=0 n=${first[$1]}
  # shellcheck disable=SC2016 # perl code, not the shell's
  counts=$(E="${expr[$1]}" perl -0ne 'for my $s (split /; +(?=s\W)/, $ENV{E}) {
      my $t = $_; my $c = eval "\$t =~ ${s}g"; die $@ if $@; print 0 + ($c || 0), "\n" }' "$SNAP/hooks/register.ts" 2>&1) ||
    { echo "its matches could not be counted: $(tr '\n' ' ' <<<"$counts")"; return; }
  for c in $counts; do
    if [ "$c" -gt 1 ] && [ "$c" -ne "$n" ]; then many=$c; fi
    if [ "$c" -eq 0 ]; then none=1; fi
  done
  if [ "$none" = 1 ] && [ "$(wc -l <<<"$counts")" -gt 1 ]; then
    echo "one of its substitutions matches nothing in the unmutated file, so its copy would hold only part of the change: fix that pattern"
  elif [ "$many" -gt 1 ] && [ "$n" -eq 0 ]; then
    echo "its pattern matches $many times in the unmutated file, and perl changes only the first: anchor it to its one site, or mark the line [first of $many] if its first match is the one meant"
  elif [ "$many" -gt 1 ]; then
    echo "its pattern matches $many times in the unmutated file, not the $n its marker says: read each match again, then anchor the line or mark it [first of $many]"
  elif [ "$n" -gt 0 ] && ! grep -qx "$n" <<<"$counts"; then
    echo "it is marked [first of $n], but its pattern matches once: drop the marker"
  fi
}

# prepare <i> <dir>: <dir> becomes a copy of the snapshot with mutation <i>
# applied. 1 = the copy could not be made; 2 = the mutation did not change
# the file; 3 = its matches refuse it (matches says why).
prepare() {
  rm -rf "$2"
  [ -z "$(matches "$1")" ] || return 3
  cp -R "$SNAP" "$2" && perl -0pi -e "${expr[$1]}" "$2/hooks/register.ts" || return 1
  if cmp -s "$SNAP/hooks/register.ts" "$2/hooks/register.ts"; then return 2; fi
  return 0
}

# keep_only <dir> <test file>: deletes every other test file in the copy, so
# the runner runs that one alone.
# shellcheck disable=SC2329 # called by the functions pool runs
keep_only() {
  find "$1" \( -name '*.test.ts' -o -name '*.test.tsx' \) ! -path "$1/$2" -delete
}

# timing <copy> <t0> <t1> <t2>: one row of timings.tsv: the copy, the seconds
# it took to make, the seconds the suite ran.
timing() {
  awk -v c="$1" -v a="$2" -v b="$3" -v e="$4" 'BEGIN { printf "%s\t%.3f\t%.3f\n", c, b - a, e - b }' >>"$WORK/timings.tsv"
}

# score <i> <dir> <strict>: runs the full suite on <dir> and prints the
# verdict line, by the old gate's rules. returns 0 = caught, 1 = not caught,
# 2 = caught only by a timeout, 3 = ended by a limit (not caught). strict = 1: a catch only by a timeout is
# TIMEOUT, not caught (the run is alone, so the machine's own load is not to
# blame).
score() {
  local i=$1 dir=$2 strict=$3 t0 t1 rc
  local nm=${name[i]} ex=${expected[i]}
  t0=$(now)
  prepare "$i" "$dir"
  rc=$?
  if [ "$rc" -eq 1 ]; then echo "ERROR     $nm: could not prepare the mutated copy"; return 1; fi
  if [ "$rc" -eq 2 ]; then echo "ERROR     $nm: the mutation did not apply (pattern drifted from the source)"; return 1; fi
  if [ "$rc" -eq 3 ]; then echo "ERROR     $nm: $(matches "$i")"; return 1; fi
  t1=$(now)
  # the runner prints "(fail) <describe> > <test> [<time>]": the bracket keeps
  # a longer test name that starts with the expected one from counting.
  if run "$dir"; then
    rc=1; echo "SURVIVED  $nm: the suite stayed green"
  elif ended "$dir"; then
    # whatever the run printed before, it did not end by itself.
    rc=3; echo "ENDED     $nm: $(cat "$dir.ended"); see $dir.out"
  elif grep -qF 'hooks module did not load' "$dir.out"; then
    # a copy that does not load fails every test, the named one included, so
    # its failures say nothing about the guard.
    rc=1; echo "BROKEN    $nm: the copy did not load, so no test checked the guard; see $dir.out"
  elif grep -qF "(fail) $ex [" "$dir.out"; then
    # a test that ran out of time is red too; under load that can be the
    # machine, not the mutation.
    if ! grep -A1 -F "(fail) $ex [" "$dir.out" |grep -q 'timed out after'; then
      rc=0; echo "caught    $nm"
    elif [ "$strict" -eq 1 ]; then
      rc=1; echo "TIMEOUT   $nm: caught only by a timeout, also when run alone; see $dir.out"
    else
      rc=2; echo "caught    $nm (by a timeout: re-run \`claude plugin test $dir\` alone to be sure)"
    fi
  elif ! grep -q '^(fail) ' "$dir.out"; then
    rc=1; echo "BROKEN    $nm: the copy failed without a failing test; see $dir.out"
  else
    rc=1; echo "MISSED    $nm: red, but not in \"$ex\"; see $dir.out"
  fi
  timing "${dir##*/}" "$t0" "$t1" "$(now)"
  return "$rc"
}

# verdict <file> <line>: writes a verdict file whole, so a reader never sees
# half of one.
# shellcheck disable=SC2329 # called by the functions pool runs
verdict() { printf '%s\n' "$2" >"$1.tmp" && mv "$1.tmp" "$1"; }

# fast <i>: the one-file run of mutation <i> (copy m<i>). its verdict is
# "caught" or FULL (run it again on the full suite), or an ERROR when the copy
# cannot be made.
# shellcheck disable=SC2329 # run by pool
fast() {
  local i=$1 dir="$WORK/m$1" t0 t1 rc v=FULL
  local nm=${name[i]} ex=${expected[i]}
  t0=$(now)
  prepare "$i" "$dir"
  rc=$?
  if [ "$rc" -eq 1 ]; then
    v="ERROR     $nm: could not prepare the mutated copy"
  elif [ "$rc" -eq 2 ]; then
    v="ERROR     $nm: the mutation did not apply (pattern drifted from the source)"
  elif [ "$rc" -eq 3 ]; then
    v="ERROR     $nm: $(matches "$i")"
  elif [ -n "${file[i]}" ]; then
    keep_only "$dir" "${file[i]}"
    t1=$(now)
    if ! run "$dir" && ! ended "$dir" && ! grep -qF 'hooks module did not load' "$dir.out" &&
      grep -qF "(fail) $ex [" "$dir.out" &&
      ! grep -A1 -F "(fail) $ex [" "$dir.out" |grep -q 'timed out after'; then
      v="caught    $nm"
    fi
    timing "m$i" "$t0" "$t1" "$(now)"
  fi
  verdict "$dir.verdict" "$v"
}

# file_control <k>: test file <k> alone, in an unmutated copy (control.<k>).
# shellcheck disable=SC2329 # run by pool
file_control() {
  local dir="$WORK/control.$1" v=fail
  rm -rf "$dir"
  if cp -R "$SNAP" "$dir"; then
    keep_only "$dir" "${tfile[$1]}"
    if run "$dir"; then v=pass; fi
  fi
  verdict "$dir.verdict" "$v"
}

# pool <function> <id>...: runs <function> <id> for each id, MUTATION_JOBS at
# a time, each in its own background process, and waits for them all.
pool() {
  local f=$1 id
  shift
  for id in "$@"; do
    while [ "$(jobs -pr |wc -l)" -ge "$JOBS" ]; do sleep 0.1; done
    "$f" "$id" &
  done
  wait
}

bad=0
slow=0
limited=0
if [ "$mode" = apply ]; then
  for i in $(seq 1 "$n"); do
    prepare "$i" "$WORK/m$i"
    case $? in
      1) echo "ERROR     ${name[i]}: could not prepare the mutated copy"; bad=$((bad + 1)) ;;
      2) echo "ERROR     ${name[i]}: the mutation did not apply (pattern drifted from the source)"; bad=$((bad + 1)) ;;
      3) echo "ERROR     ${name[i]}: $(matches "$i")"; bad=$((bad + 1)) ;;
    esac
  done
  echo "checked: $n; not applying: $bad (apply only: no suite ran; work dir: $WORK)"
  [ "$bad" -eq 0 ] || exit 1
  exit 0
fi

rm -rf "$WORK/control"
cp -R "$SNAP" "$WORK/control" || { echo "could not copy $MOD" >&2; exit 2; }
if ! run "$WORK/control"; then
  if ended "$WORK/control"; then echo "CONTROL FAILED: $(cat "$WORK/control.ended")"; fi
  echo "CONTROL FAILED: the unmutated copy does not pass; see $WORK/control.out"
  exit 3
fi
echo "control: pass"
: >"$WORK/timings.tsv"

fulls=0
if [ "$mode" = full ]; then
  for i in $(seq 1 "$n"); do
    score "$i" "$WORK/m$i" 0
    case $? in
      1) bad=$((bad + 1)) ;;
      2) slow=$((slow + 1)) ;;
      3) bad=$((bad + 1)); limited=$((limited + 1)) ;;
    esac
    fulls=$((fulls + 1))
  done
else
  # the file of each test, from the control's output: a "<file>:" line, then
  # "(pass) <test> [<time>]" lines. a test in no file, or in two, has none.
  awk '/^[^ (].*\.test\.tsx?:$/ { f = substr($0, 1, length($0) - 1); print "F\t" f; next }
    /^\(pass\) / && f != "" { t = substr($0, 8); sub(/ \[[^]]*\]$/, "", t); print "T\t" f "\t" t }' \
    "$WORK/control.out" >"$WORK/map.tsv"
  k=0
  while IFS=$'\t' read -r kind f _; do
    [ "$kind" = F ] || continue
    k=$((k + 1))
    tfile[k]=$f
  done <"$WORK/map.tsv"
  for i in $(seq 1 "$n"); do
    file[i]=$(T="${expected[i]}" awk -F'\t' '$1 == "T" && $3 == ENVIRON["T"] { c++; f = $2 } END { if (c == 1) print f }' "$WORK/map.tsv")
  done

  rm -f "$WORK"/control.*.verdict "$WORK"/m*.verdict
  if [ "$k" -gt 0 ]; then
    # shellcheck disable=SC2046 # one id per word
    pool file_control $(seq 1 "$k")
    for c in $(seq 1 "$k"); do
      if [ "$(cat "$WORK/control.$c.verdict" 2>/dev/null)" != pass ]; then
        if ended "$WORK/control.$c"; then echo "CONTROL FAILED: $(cat "$WORK/control.$c.ended")"; fi
        echo "CONTROL FAILED: ${tfile[c]} does not pass alone, unmutated; see $WORK/control.$c.out"
        exit 3
      fi
    done
    echo "one-file controls: $k pass"
  fi

  # shellcheck disable=SC2046 # one id per word
  pool fast $(seq 1 "$n")
  # in list order: a one-file catch stands; every other copy runs again now,
  # alone, on the full suite.
  for i in $(seq 1 "$n"); do
    v=$(cat "$WORK/m$i.verdict" 2>/dev/null)
    if [ "$v" = FULL ]; then
      score "$i" "$WORK/m$i.full" 1
      case $? in
        0) ;;
        3) bad=$((bad + 1)); limited=$((limited + 1)) ;;
        *) bad=$((bad + 1)) ;;
      esac
      fulls=$((fulls + 1))
    elif [ -z "$v" ]; then
      echo "ERROR     ${name[i]}: its run left no verdict, so it was not scored; see $WORK/m$i.out"
      bad=$((bad + 1))
    else
      echo "$v"
      case "$v" in caught*) ;; *) bad=$((bad + 1)) ;; esac
    fi
  done
fi
[ "$mode" = full ] && JOBS=1
awk -v a="$start" -v e="$(now)" -v j="$JOBS" -v f="$fulls" -v t="$WORK/timings.tsv" \
  'BEGIN { printf "wall: %.0f s; copies at once: %s; full-suite runs: %s (timings: %s)\n", e - a, j, f, t }'
echo "mutations: $n; not caught by their own test: $bad; caught only by a timeout: $slow; ended by a limit: $limited (work dir: $WORK)"
[ "$bad" -eq 0 ] || exit 1
exit 0
