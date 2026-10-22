#!/usr/bin/env bash
# tests for how bin/test-auto-handoff-mutations.sh scores a mutated copy
# and how it runs its copies. hermetic: a fixture mod with two
# test files, a fixture mutation list (AUTO_HANDOFF_MUTATIONS) and a stub
# `claude` first on PATH, all under one mktemp dir; the real mod and `claude
# plugin test` are never run. each fixture mutation writes a mark into the
# copy, and the stub prints, for each test file the copy holds, the results
# that mark stands for, under the file's name, as the real runner does. the
# stub logs each run it makes (the copy, its mark, its test files, and how
# many runs were going at once), so a case can check which way the gate ran a
# copy, not only what it said. MUTS overrides the script under test (a
# baseline run against an older copy).

set -u
cd "$(dirname "$0")/.." || exit 1
MUTS="${MUTS:-bin/test-auto-handoff-mutations.sh}"
# the gate's own settings are what these cases test: each case sets the
# ones it needs, so a caller's are cleared, or the "no list named" case
# would run the caller's list.
unset AUTO_HANDOFF_MUTATIONS AUTO_HANDOFF_MOD MUTATION_TMP MUTATION_JOBS MUTATION_TIMEOUT MUTATION_CAP MUTATION_GROUP_CAP
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0

mkdir -p "$WORK/mod/hooks" "$WORK/mod/tests" "$WORK/stub"
# the fixture module: the mark, and a second line that also starts "const ",
# for a pattern that matches twice.
mark() { printf "const MARK = '%s'\nconst SEEN = 1\n" "$1" >"$WORK/mod/hooks/register.ts"; }
mark none
: >"$WORK/mod/tests/a.test.ts"
: >"$WORK/mod/tests/b.test.ts"
: >"$WORK/mod/tests/harness.ts"

# the stub: `claude plugin test <dir>`. a.test.ts holds "suite > guard one"
# to "guard six" and "dup > same"; b.test.ts holds "other > elsewhere" and
# "dup > same". a mark that stands for a load failure prints the load line
# after each test it fails, the named one included where it fails. the
# timeout line is the real runner's text. "worker-dies" kills the parent of
# the stub's parent (the gate's guard of the run): in the gate's design that
# is the background process running one copy, so its verdict is never
# written; if it were the gate itself, the case fails loudly (exit 137), never
# falsely green. "edit-source"
# changes the mark in the fixture mod itself (STUB_MOD) mid-run.
# the runaways: "loop" starts a worker that loops without end and leaves the
# run's process group, as a runner's worker could; "alloc" starts one that
# allocates 8 MB every 50 ms up to 384 MB (a loop that allocates without
# end, held small so that this VM-sized suite cannot harm the machine when a
# gate does not stop it); "fail-then-loop" prints its failures, the named test
# among them, and then loops. each waits for its worker, and writes its own id
# and the worker's to $STUB_STATE/pids. "leave-normal" passes, and leaves
# behind a worker that loops: it calls setsid once two scans of the guard's
# have ended since it started (one of them began after it did, so it saw the
# worker in the run's group); once two more have ended since the setsid (one
# saw the worker in its new group, under the stub), the worker writes
# $STUB_STATE/left, and the stub, seeing it, exits without waiting for the
# worker. a scan is counted by the case's ps, in $STUB_STATE/scans.<the
# guard's id>, so the order does not rest on how soon the guard looks.
# "caught-late" fails the named test, records its own id, writes
# $STUB_STATE/done 1 s after that, and exits 1.2 s later: long enough for two
# of the guard's scans on macOS, where it scans with ps every 0.5 s. the
# workers of "loop", "fail-then-loop" and "leave-normal" start with an empty
# environment, so the guard can find them only by the run's group and parent
# links.
# "dfork-loop" and "dfork-normal" double-fork: the middle subshell exits at
# once, and its child calls setsid and loops, so no scan can see it in the
# run; the first then waits 6 s (past the 3 s limit its case sets, and short
# when no guard ends it), the second passes and exits by itself 0.3 s later.
# "seen-orphan" starts a worker the guard sees in the run's group for 1.2 s,
# which then calls setsid and kills its parent at once, and loops; the stub
# waits 6 s too. "marked-loop" records its own id first, then starts a worker
# that keeps the run's marker, calls setsid and loops, and waits for it: when
# ps cannot run, the guard can find that worker only by the marker.
cat >"$WORK/stub/claude" <<'EOF'
#!/usr/bin/env bash
dir=$3
mark=$(sed -n "s/^const MARK = '\(.*\)'$/\1/p" "$dir/hooks/register.ts")
files=$(cd "$dir" && find . -name '*.test.ts' |sed 's|^\./||' |sort)
nfiles=$(printf '%s\n' "$files" |grep -c .)
mkdir -p "$STUB_STATE/running"
mkdir "$STUB_STATE/running/$$"
trap 'rmdir "$STUB_STATE/running/$$"' EXIT
at_once=$(find "$STUB_STATE/running" -mindepth 1 -maxdepth 1 |wc -l |tr -d ' ')
printf '%s\t%s\t%s\t%s\n' "${dir##*/}" "$mark" "$(printf '%s' "$files" |tr '\n' ' ')" "$at_once" >>"$STUB_STATE/log"
perl=$(command -v perl)
dfork() { # the middle subshell exits at once; its child leaves the group and loops
  ( perl -MPOSIX -e 'POSIX::setsid(); 1 while 1' & printf '%s\n' "$!" >>"$STUB_STATE/pids" )
  printf '%s\n' "$$" >>"$STUB_STATE/pids"
}
case "$mark" in
  slow) sleep 0.4 ;;
  dfork-loop) dfork; sleep 6 ;;
  seen-orphan)
    ( perl -MPOSIX -e 'select(undef, undef, undef, 1.2); POSIX::setsid(); kill 9, getppid(); 1 while 1' &
      printf '%s\n' "$!" >>"$STUB_STATE/pids"; wait ) &
    printf '%s\n' "$$" >>"$STUB_STATE/pids"
    sleep 6 ;;
  slow-other) sleep 0.3 ;;
  marked-loop)
    printf '%s\n' "$$" >>"$STUB_STATE/pids"
    perl -MPOSIX -e 'POSIX::setsid(); 1 while 1' &
    printf '%s\n' "$!" >>"$STUB_STATE/pids"
    wait ;;
  worker-dies) kill -9 "$(ps -o ppid= -p "$PPID" |tr -d ' ')"; exit 1 ;;
  nofail) echo 'error: the runner stopped'; exit 1 ;;
  edit-source)
    sed "s/'none'/'pass'/" "$STUB_MOD/hooks/register.ts" >"$STUB_STATE/edited.ts"
    mv "$STUB_STATE/edited.ts" "$STUB_MOD/hooks/register.ts" ;;
esac
worker() { # worker loop|alloc: starts the runaway, records it, and waits
  if [ "$1" = loop ]; then
    env -i "$perl" -MPOSIX -e 'POSIX::setsid(); 1 while 1' &
  else
    perl -e 'my @a; while (1) { push @a, "x" x (8 << 20) if @a < 48; select(undef, undef, undef, 0.05) }' &
  fi
  printf '%s\n%s\n' "$$" "$!" >>"$STUB_STATE/pids"
  wait
}
case "$mark" in
  loop|alloc) worker "$mark" ;;
esac
load="  HooksError: fixture: hooks module did not load: $dir/hooks/register.ts, compiled line 1"
titles() { # the tests in a file
  case "$1" in
    tests/a.test.ts) printf '%s\n' 'suite > guard one' 'suite > guard two' 'suite > guard three' \
      'suite > guard four' 'suite > guard five' 'suite > guard six' 'dup > same' ;;
    tests/b.test.ts) printf '%s\n' 'other > elsewhere' 'dup > same' ;;
  esac
}
failing() { # the tests the mark fails in a file
  case "$mark:$1" in
    control-fails:tests/a.test.ts|caught:tests/a.test.ts|caught-late:tests/a.test.ts|fail-then-loop:tests/a.test.ts|slow:tests/a.test.ts|edit-source:tests/a.test.ts) echo 'suite > guard one' ;;
    loadfail-other:tests/a.test.ts|loadfail-otherfile:tests/a.test.ts|timeout-*:tests/a.test.ts) echo 'suite > guard one' ;;
    loadfail-named:tests/a.test.ts) echo 'suite > guard two' ;;
    loadfail-*:tests/b.test.ts|other:tests/b.test.ts|slow-other:tests/b.test.ts) echo 'other > elsewhere' ;;
    unmapped-caught:tests/a.test.ts) echo 'nowhere > test' ;;
    dup-caught:tests/b.test.ts) echo 'dup > same' ;;
    alone-fails:tests/a.test.ts) [ "$nfiles" -eq 1 ] && echo 'suite > guard one' ;;
  esac
}
loads() { # the mark's failures in a file come with a load failure
  case "$mark:$1" in
    loadfail-named:*|loadfail-other:*|loadfail-otherfile:tests/b.test.ts) return 0 ;;
  esac
  return 1
}
timedout() { # the mark's failure ran out of time
  case "$mark" in
    timeout-always) return 0 ;;
    timeout-alone) [ "$nfiles" -eq 1 ] ;;
    *) return 1 ;;
  esac
}
any=0
for f in $files; do
  printf '\n%s:\n' "$f"
  bad=$(failing "$f")
  all=$( { titles "$f"; printf '%s\n' "$bad"; } |awk 'NF && !seen[$0]++')
  while IFS= read -r t; do
    [ -n "$t" ] || continue
    if printf '%s\n' "$bad" |grep -qxF -- "$t"; then
      echo "(fail) $t [1.00ms]"
      if timedout; then echo '  Error: timed out after 5000 ms'; fi
      if loads "$f"; then echo "$load"; fi
      any=1
    else
      echo "(pass) $t [1.00ms]"
    fi
  done <<<"$all"
done
if [ "$mark" = fail-then-loop ]; then worker loop; fi
if [ "$mark" = leave-normal ]; then
  # the guard ran this stub, and runs each ps, so both have it as parent
  env -i "$perl" -MPOSIX -e '
    my ($scans, $left) = @ARGV;
    sub count { open(my $h, "<", $scans) or return 0; my @l = <$h>; scalar @l }
    sub two { my $from = count(); select(undef, undef, undef, 0.02) while count() < $from + 2 }
    two(); POSIX::setsid(); two();
    open(my $h, ">", $left) and close $h;
    1 while 1' "$STUB_STATE/scans.$PPID" "$STUB_STATE/left" &
  printf '%s\n%s\n' "$$" "$!" >>"$STUB_STATE/pids"
  for _ in $(seq 200); do [ -e "$STUB_STATE/left" ] && break; sleep 0.05; done
fi
if [ "$mark" = caught-late ]; then
  printf '%s\n' "$$" >>"$STUB_STATE/pids"
  sleep 1
  : >"$STUB_STATE/done"
  sleep 1.2
fi
if [ "$mark" = dfork-normal ]; then dfork; sleep 0.3; fi
exit "$any"
EOF
chmod +x "$WORK/stub/claude"

# score <name> <mutation lines> [<argument>...] — runs the script on the
# fixture, with MUTATION_JOBS=$JOBS when JOBS is set; output in
# $WORK/<name>.out, exit status in $code, the stub's log in $WORK/<name>.stub.
# a gate that hangs (a pool that never frees a place) is stopped after 60 s
# (exit 124) and fails the case, rather than hanging the suite.
JOBS=
score() {
  local name=$1 lines=$2
  shift 2
  if [ -z "$lines" ]; then : >"$WORK/$name.list"; else printf '%s\n' "$lines" >"$WORK/$name.list"; fi
  mkdir -p "$WORK/$name.stub"
  timeout 60 env ${JOBS:+"MUTATION_JOBS=$JOBS"} PATH="$WORK/stub:$PATH" STUB_STATE="$WORK/$name.stub" \
    STUB_MOD="$WORK/mod" AUTO_HANDOFF_MOD="$WORK/mod" MUTATION_TMP="$WORK/$name.work" \
    AUTO_HANDOFF_MUTATIONS="$WORK/$name.list" bash "$MUTS" "$@" >"$WORK/$name.out" 2>&1
  code=$?
}

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1 ($2)"; fails=$((fails + 1)); }

# ran_none <case> <name> — the last score ran the suite on no copy: none of the
# outputs the stub writes is there
ran_none() {
  local outs
  outs=$(find "$WORK/$2.work" -maxdepth 1 -name '*.out' 2>/dev/null)
  if [ -n "$outs" ]; then fail "$1" "a suite ran: $(printf '%s' "$outs" |tr '\n' ' ')"; else pass "$1"; fi
}

# expect <case> <file> <line prefix> — the output holds a line starting so
expect() {
  if awk -v p="$3" 'index($0, p) == 1 { found = 1 } END { exit !found }' "$WORK/$2.out"; then
    pass "$1"
  else
    fail "$1" "no line starting '$3': $(tr '\n' '|' <"$WORK/$2.out")"
  fi
}

# exits <case> <want> — the last score's exit status
exits() {
  if [ "$code" = "$2" ]; then pass "$1"; else fail "$1" "exit $code, want $2"; fi
}

# the stub's log: one line per run, "<copy>\t<mark>\t<test files>\t<runs at once>"
log() { cat "$WORK/$1.stub/log" 2>/dev/null; }

# ran <case> <name> <copy> <test files> — the stub ran <copy> holding exactly
# <test files>
ran() {
  if log "$2" |awk -F'\t' -v c="$3" -v f="$4" '$1 == c && $3 == f { found = 1 } END { exit !found }'; then
    pass "$1"
  else
    fail "$1" "no run of $3 with '$4': $(log "$2" |tr '\t\n' ' |')"
  fi
}

# one_file_runs <case> <name> <test file> <i>... — each copy m<i> ran once on
# its own, holding exactly <test file>: the line took the one-file way
one_file_runs() {
  local c=$1 nm=$2 f=$3 i missing=
  shift 3
  for i in "$@"; do
    log "$nm" |awk -F'\t' -v c="m$i" -v f="$f" '$1 == c && $3 == f { found = 1 } END { exit !found }' ||
      missing="$missing m$i"
  done
  if [ -z "$missing" ]; then pass "$c"; else fail "$c" "no one-file run of$missing: $(log "$nm" |tr '\t\n' ' |')"; fi
}

# never_ran <case> <name> <copy> — the stub never ran <copy>
never_ran() {
  if log "$2" |awk -F'\t' -v c="$3" '$1 == c { found = 1 } END { exit !found }'; then
    fail "$1" "$3 ran: $(log "$2" |tr '\t\n' ' |')"
  else
    pass "$1"
  fi
}

# mark_was <case> <name> <copy> <mark> — the stub ran <copy> with <mark> in it
mark_was() {
  if log "$2" |awk -F'\t' -v c="$3" -v m="$4" '$1 == c && $2 == m { found = 1 } END { exit !found }'; then
    pass "$1"
  else
    fail "$1" "no run of $3 with mark $4: $(log "$2" |tr '\t\n' ' |')"
  fi
}

# most_at_once <case> <name> <want> — the most runs the stub saw going at once
most_at_once() {
  local most
  most=$(log "$2" |awk -F'\t' '$4 > m { m = $4 } END { print m + 0 }')
  if [ "$most" = "$3" ]; then pass "$1"; else fail "$1" "at most $most at once, want $3"; fi
}

# full_runs_alone <case> <name> — each full-suite re-run (a copy named
# m<i>.full) ran with no other run going, and there was one
full_runs_alone() {
  if log "$2" |awk -F'\t' '$1 ~ /\.full$/ { n++; if ($4 != 1) bad = 1 } END { exit !(n && !bad) }'; then
    pass "$1"
  else
    fail "$1" "$(log "$2" |tr '\t\n' ' |')"
  fi
}

# every_run_full <case> <name> — every run of the last score held both test
# files, and there was one
every_run_full() {
  if log "$2" |awk -F'\t' '{ n++; if ($3 != "tests/a.test.ts tests/b.test.ts") bad = 1 } END { exit !(n && !bad) }'; then
    pass "$1"
  else
    fail "$1" "$(log "$2" |tr '\t\n' ' |')"
  fi
}

# file_controls <case> <name> — before the mutations, each test file ran
# alone in an unmutated copy
file_controls() {
  local seen
  seen=$(log "$2" |awk -F'\t' '$1 ~ /^control\./ && $2 == "none" { print $3 }' |sort -u |tr '\n' '|')
  if [ "$seen" = "tests/a.test.ts|tests/b.test.ts|" ]; then pass "$1"; else fail "$1" "one-file controls: $seen"; fi
}

SIX="caught alone|suite > guard one|s/'none'/'caught'/
caught with a load failure|suite > guard two|s/'none'/'loadfail-named'/
load failure, named test not among the failures|suite > guard three|s/'none'/'loadfail-other'/
survives|suite > guard four|s/'none'/'pass'/
red elsewhere|suite > guard five|s/'none'/'other'/
red with no failing test|suite > guard six|s/'none'/'nofail'/"

score all "$SIX"
expect "a copy caught by its named test alone is caught" all "caught    caught alone"
expect "a copy that does not load is broken, though its named test failed" all "BROKEN    caught with a load failure:"
expect "a copy that does not load is broken, whatever else failed" all "BROKEN    load failure, named test not among the failures:"
expect "a copy that stays green survives" all "SURVIVED  survives:"
expect "a copy red only elsewhere is missed" all "MISSED    red elsewhere:"
expect "a copy red with no failing test is broken" all "BROKEN    red with no failing test:"
expect "the summary counts every line not caught alone" all "mutations: 6; not caught by their own test: 5;"
exits "any line not caught alone fails the gate" 1
# the way each copy ran
ran "a copy runs only its named test's file" all m1 "tests/a.test.ts"
one_file_runs "every line of the list runs its one file first" all tests/a.test.ts 1 2 3 4 5 6
never_ran "a copy caught in its own file is not run again" all m1.full
ran "a copy not caught in its own file runs again on the full suite" all m5.full "tests/a.test.ts tests/b.test.ts"
mark_was "the full-suite re-run is of the mutated copy, not a restored one" all m5.full other
file_controls "each test file runs alone, unmutated, before the mutations" all

score clean "caught alone|suite > guard one|s/'none'/'caught'/"
expect "a list caught alone passes" clean "mutations: 1; not caught by their own test: 0;"
exits "a list caught alone exits 0" 0

# a test the control run did not print, or one printed in two files, has no
# one file to run: the copy runs on the full suite, as the old gate did.
score map "unmapped|nowhere > test|s/'none'/'unmapped-caught'/
ambiguous|dup > same|s/'none'/'dup-caught'/"
expect "a test the control did not run is caught on the full suite" map "caught    unmapped"
expect "a test name in two files is caught on the full suite" map "caught    ambiguous"
never_ran "a test the control did not run gets no one-file run" map m1
never_ran "a test name in two files gets no one-file run" map m2
ran "a test the control did not run runs on the full suite" map m1.full "tests/a.test.ts tests/b.test.ts"
ran "a test name in two files runs on the full suite" map m2.full "tests/a.test.ts tests/b.test.ts"

# the trade the gate takes: a load failure that shows only in another file is not
# seen by the one-file run. --full-suite, the old gate, still sees it.
score trade "trade|suite > guard one|s/'none'/'loadfail-otherfile'/"
expect "the trade: a load failure only in another file is caught in the one-file run" trade "caught    trade"
exits "the trade: the one-file run passes it" 0
one_file_runs "the trade: the line ran its one file" trade tests/a.test.ts 1
score tradefull "trade|suite > guard one|s/'none'/'loadfail-otherfile'/" --full-suite
expect "the trade: --full-suite calls it broken, as the old gate did" tradefull "BROKEN    trade:"
exits "the trade: --full-suite fails it" 1

# a catch by a timeout is run again alone, on the full suite; a catch by a
# timeout there too is not a catch. --full-suite keeps the old rule.
JOBS=2 score timeout "timeout alone|suite > guard one|s/'none'/'timeout-alone'/
timeout always|suite > guard one|s/'none'/'timeout-always'/"
expect "a catch by a timeout, caught when run alone, is caught" timeout "caught    timeout alone"
expect "a catch by a timeout also when run alone is not a catch" timeout "TIMEOUT   timeout always:"
expect "a catch by a timeout counts against the gate" timeout "mutations: 2; not caught by their own test: 1;"
exits "a catch by a timeout also when run alone fails the gate" 1
ran "a catch by a timeout runs again on the full suite" timeout m1.full "tests/a.test.ts tests/b.test.ts"
one_file_runs "a catch by a timeout came from the one-file run" timeout tests/a.test.ts 1 2
score timeoutfull "timeout always|suite > guard one|s/'none'/'timeout-always'/" --full-suite
expect "--full-suite counts a catch by a timeout, and flags it" timeoutfull "caught    timeout always (by a timeout"
exits "--full-suite passes a catch by a timeout" 0

# --full-suite is the old gate: every test file, one copy at a time, and no
# one-file control.
JOBS=2 score allfull "$SIX" --full-suite
expect "--full-suite: caught alone" allfull "caught    caught alone"
expect "--full-suite: broken, named test failed" allfull "BROKEN    caught with a load failure:"
expect "--full-suite: broken, named test not failed" allfull "BROKEN    load failure, named test not among the failures:"
expect "--full-suite: survived" allfull "SURVIVED  survives:"
expect "--full-suite: missed" allfull "MISSED    red elsewhere:"
expect "--full-suite: broken, no failing test" allfull "BROKEN    red with no failing test:"
expect "--full-suite: the summary" allfull "mutations: 6; not caught by their own test: 5;"
exits "--full-suite: exits 1" 1
every_run_full "--full-suite runs every copy on every test file" allfull
most_at_once "--full-suite runs one copy at a time, whatever MUTATION_JOBS says" allfull 1

# a test file that fails alone, unmutated, would make its copies' failures
# mean nothing: the run stops before any mutation.
mark alone-fails
score alonectl "caught alone|suite > guard one|s/'alone-fails'/'caught'/"
expect "a test file that fails alone, unmutated, stops the run" alonectl "CONTROL FAILED"
exits "a test file that fails alone exits 3" 3
never_ran "no mutation runs after a failed one-file control" alonectl m1
mark none

# MUTATION_JOBS copies run at once, no more; the full-suite re-runs wait until
# no other copy runs.
JOBS=2 score pool "slow 1|suite > guard one|s/'none'/'slow'/
slow 2|suite > guard one|s/'none'/'slow'/
slow 3|suite > guard one|s/'none'/'slow'/
slow 4|suite > guard one|s/'none'/'slow'/
slow 5|suite > guard one|s/'none'/'slow'/
slow 6|suite > guard one|s/'none'/'slow'/"
expect "slow copies are each caught" pool "mutations: 6; not caught by their own test: 0;"
most_at_once "MUTATION_JOBS=2 runs two copies at once, no more" pool 2
one_file_runs "slow copies each ran their one file" pool tests/a.test.ts 1 2 3 4 5 6
JOBS=3 score pool3 "slow 1|suite > guard one|s/'none'/'slow'/
slow 2|suite > guard one|s/'none'/'slow'/
slow 3|suite > guard one|s/'none'/'slow'/
slow 4|suite > guard one|s/'none'/'slow'/
slow 5|suite > guard one|s/'none'/'slow'/
slow 6|suite > guard one|s/'none'/'slow'/"
most_at_once "MUTATION_JOBS=3 runs three copies at once, no more" pool3 3
# two re-runs that each last long enough to overlap anything run beside them:
# they must run one at a time, after the pool.
JOBS=2 score drain "red elsewhere 1|suite > guard five|s/'none'/'slow-other'/
red elsewhere 2|suite > guard five|s/'none'/'slow-other'/
slow 1|suite > guard one|s/'none'/'slow'/
slow 2|suite > guard one|s/'none'/'slow'/
slow 3|suite > guard one|s/'none'/'slow'/
slow 4|suite > guard one|s/'none'/'slow'/"
expect "a re-run copy is still scored" drain "MISSED    red elsewhere 1:"
expect "a second re-run copy is still scored" drain "MISSED    red elsewhere 2:"
ran "the first re-run is on the full suite" drain m1.full "tests/a.test.ts tests/b.test.ts"
ran "the second re-run is on the full suite" drain m2.full "tests/a.test.ts tests/b.test.ts"
full_runs_alone "full-suite re-runs run one at a time, after every other copy" drain

# every copy comes from one snapshot taken at the start: an edit to the mod
# during the run reaches no copy. the first copy's run changes the mod's
# mark, so a second copy made from the mod would no longer take its
# mutation.
JOBS=1 score snapshot "edits the mod|suite > guard one|s/'none'/'edit-source'/
caught alone|suite > guard one|s/'none'/'caught'/"
expect "a copy made after the mod changed is still made from the snapshot" snapshot "caught    caught alone"
exits "an edit to the mod during the run changes no verdict" 0
mark none

# a line that no longer applies is an ERROR in a run with suites too, and it
# counts against the gate.
score drift "caught alone|suite > guard one|s/'none'/'caught'/
drifted|suite > guard two|s/'gone'/'caught'/"
expect "a line that does not apply is an error in a full run" drift "ERROR     drifted: the mutation did not apply"
expect "a line that does not apply counts against the gate" drift "mutations: 2; not caught by their own test: 1;"
exits "a line that does not apply fails the gate" 1

# MUTATION_JOBS must be a whole number from 1: anything else is a setup error.
for j in 0 abc -1 2x; do
  JOBS=$j score "jobs$j" "caught alone|suite > guard one|s/'none'/'caught'/"
  expect "MUTATION_JOBS=$j is named as the setup error" "jobs$j" "bad MUTATION_JOBS"
  exits "MUTATION_JOBS=$j exits 2" 2
  ran_none "MUTATION_JOBS=$j runs no suite" "jobs$j"
done
JOBS=

# a copy whose run leaves no verdict is an error, never a pass, and the
# copies after it still run. a verdict left in the work dir by an earlier run
# is not read as this run's.
score dies "worker dies|suite > guard one|s/'none'/'worker-dies'/
caught alone|suite > guard one|s/'none'/'caught'/"
expect "a copy whose run left no verdict is an error" dies "ERROR     worker dies:"
expect "the copies after it still run" dies "caught    caught alone"
expect "a copy with no verdict counts against the gate" dies "mutations: 2; not caught by their own test: 1;"
exits "a copy with no verdict fails the gate" 1
one_file_runs "both copies ran their one file" dies tests/a.test.ts 1 2
score stale "worker dies|suite > guard one|s/'none'/'caught'/"
expect "the first run of the same work dir is caught" stale "caught    worker dies"
score stale "worker dies|suite > guard one|s/'none'/'worker-dies'/"
expect "a verdict left by an earlier run is not read" stale "ERROR     worker dies:"
exits "a verdict left by an earlier run does not pass the gate" 1

# a list with no line to run checks nothing: a setup error, never a pass.
# the cases: an empty file, and one of blank lines.
score empty ""
expect "an empty list is a setup error" empty "NO MUTATIONS"
exits "an empty list exits 2" 2
score blank "

"
expect "a list of blank lines is a setup error" blank "NO MUTATIONS"
exits "a list of blank lines exits 2" 2

# the list is a file. named by AUTO_HANDOFF_MUTATIONS, or the mod's own.
mkdir -p "$WORK/missing.stub"
PATH="$WORK/stub:$PATH" STUB_STATE="$WORK/missing.stub" AUTO_HANDOFF_MOD="$WORK/mod" MUTATION_TMP="$WORK/missing.work" \
  AUTO_HANDOFF_MUTATIONS="$WORK/no-such.list" bash "$MUTS" >"$WORK/missing.out" 2>&1
code=$?
expect "a list file that is not there is a setup error" missing "no mutation list at $WORK/no-such.list"
exits "a list file that is not there exits 2" 2
printf '%s\n' "caught alone|suite > guard one|s/'none'/'caught'/" >"$WORK/mod/tests/mutations.txt"
mkdir -p "$WORK/default.stub"
PATH="$WORK/stub:$PATH" STUB_STATE="$WORK/default.stub" AUTO_HANDOFF_MOD="$WORK/mod" MUTATION_TMP="$WORK/default.work" \
  bash "$MUTS" >"$WORK/default.out" 2>&1
code=$?
expect "with no list named, the mod's tests/mutations.txt runs" default "mutations: 1; not caught by their own test: 0;"
exits "with no list named, the mod's list passes" 0

# --apply-only prepares each copy and runs no suite: a line that no longer
# changes the file is an error, a line that does is counted.
score apply "caught alone|suite > guard one|s/'none'/'caught'/
drifted|suite > guard two|s/'gone'/'caught'/
survives|suite > guard four|s/'none'/'pass'/" --apply-only
expect "apply-only names a line that no longer applies" apply "ERROR     drifted: the mutation did not apply"
expect "apply-only counts the lines" apply "checked: 3; not applying: 1"
exits "apply-only with a line that does not apply exits 1" 1
ran_none "apply-only runs no suite, not even on a copy that would survive" apply
score applied "caught alone|suite > guard one|s/'none'/'caught'/" --apply-only
exits "apply-only with every line applying exits 0" 0
score wrong "caught alone|suite > guard one|s/'none'/'caught'/" --check
exits "an option the gate does not know is a setup error" 2

# the gate takes one option at most: a second argument is refused, never
# dropped.
score extra "caught alone|suite > guard one|s/'none'/'caught'/" --apply-only --check
expect "an option after --apply-only is refused" extra "usage:"
exits "an option after --apply-only exits 2" 2
ran_none "a refused option runs no suite" extra
score second "caught alone|suite > guard one|s/'none'/'caught'/" "" --check
expect "an option after an empty first argument is refused" second "usage:"
exits "an option after an empty first argument exits 2" 2
ran_none "the refused second argument runs no suite" second
score both "caught alone|suite > guard one|s/'none'/'caught'/" --full-suite --apply-only
expect "--full-suite and --apply-only together are refused" both "usage:"
exits "--full-suite and --apply-only together exit 2" 2

mark control-fails
score control "caught alone|suite > guard one|s/'control-fails'/'caught'/"
expect "a control that fails stops the run" control "CONTROL FAILED"
exits "a control that fails exits 3" 3
score applycontrol "caught alone|suite > guard one|s/'control-fails'/'caught'/" --apply-only
exits "apply-only runs no control" 0
ran_none "apply-only leaves no control output" applycontrol

# a pattern that matches more than once: perl changes only its first match,
# so the line may not break the site it names. the gate counts each
# substitution's matches in the unmutated file, and refuses a line with more
# than one, unless the line opts in with "[first of <n>] " before its name,
# which says the first match is meant and how many there are.
mark none
score twice "twice|suite > guard one|s/const /let /" --apply-only
expect "apply-only refuses a line whose pattern matches twice, and names it" twice "ERROR     twice: its pattern matches 2 times in the unmutated file"
expect "apply-only counts a line that matches twice as not applying" twice "checked: 1; not applying: 1"
exits "apply-only with a line that matches twice exits 1" 1
score twicerun "caught alone|suite > guard one|s/'none'/'caught'/
twice|suite > guard two|s/const /let /"
expect "a line that matches twice is an error in a full run" twicerun "ERROR     twice: its pattern matches 2 times"
expect "it counts against the gate" twicerun "mutations: 2; not caught by their own test: 1;"
expect "the other lines still run" twicerun "caught    caught alone"
never_ran "a line that matches twice runs no suite" twicerun m2
score firstok "[first of 2] twice|suite > guard one|s/const /let /" --apply-only
exits "a line marked [first of 2] whose pattern matches twice applies" 0
score firstname "[first of 2] twice|suite > guard one|s/const /let /"
expect "the marker is not part of the line's name" firstname "SURVIVED  twice:"
score firstcount "[first of 3] twice|suite > guard one|s/const /let /" --apply-only
expect "a marker whose count is not the pattern's is refused" firstcount "ERROR     twice: its pattern matches 2 times in the unmutated file, not the 3 its marker says"
exits "a marker with the wrong count exits 1" 1
score firststale "[first of 2] once|suite > guard one|s/'none'/'caught'/" --apply-only
expect "a marker on a line whose pattern matches once is refused" firststale "ERROR     once: it is marked [first of 2], but its pattern matches once"
exits "a stale marker exits 1" 1
# the count is in the unmutated file: a replacement that holds its own
# pattern again is not a second match.
score grows "grows|suite > guard one|s/'none'/'none none'/" --apply-only
exits "a replacement that holds its own pattern is one match" 0
# a line of several substitutions, joined by "; ", has each counted.
score parts "two parts|suite > guard one|s/const /let /; s/'none'/'caught'/" --apply-only
expect "a line whose first substitution of two matches twice is refused" parts "ERROR     two parts: its pattern matches 2 times"
exits "it exits 1" 1
score partsok "two parts|suite > guard one|s/'none'/'caught'/; s/SEEN/SEEN2/" --apply-only
exits "a line of two substitutions that each match once applies" 0
# a substitution of several that matches nothing would leave the copy with
# only part of the change, which could still be caught: the line is refused.
score partnone "two parts|suite > guard one|s/'none'/'caught'/; s/no such text/x/" --apply-only
expect "a line one of whose substitutions matches nothing is refused" partnone "ERROR     two parts: one of its substitutions matches nothing in the unmutated file"
exits "it exits 1" 1
score partnonerun "two parts|suite > guard one|s/'none'/'caught'/; s/no such text/x/"
expect "a line part of which matches nothing is an error in a full run, not a catch" partnonerun "ERROR     two parts: one of its substitutions matches nothing"
never_ran "a line part of which matches nothing runs no suite" partnonerun m1

# the cases below, but the limits' checks (with a note of their own), each
# plant a suite run that passes its time limit or a memory cap, or one that
# ends by itself and leaves a process behind. the gate must end the first kind
# and score it as not caught, whatever it printed first (a control ended so
# fails the run instead), score the second as it ran, and leave none of the
# plant's processes alive (each plant is one the guard can tie to the run; its
# header names the ones it cannot). unbounded, a run of the first kind would
# hold the gate for ever, or take the machine down. the gate runs under an outer
# limit of this suite's own (SIGALRM, exit 142), so a gate that never ends
# fails the case; the processes it leaves are killed after each case.
OUTER=30
mark none
runaway() { # runaway <name> <mutation lines> <gate argument or ''> [VAR=value...]
  # (RUN_PATH, when set, is the gate's whole PATH)
  local name=$1 lines=$2 arg=$3
  shift 3
  printf '%s\n' "$lines" >"$WORK/$name.list"
  mkdir -p "$WORK/$name.stub"
  perl -e 'alarm shift; exec @ARGV or die "exec: $!"' "$OUTER" env "$@" PATH="${RUN_PATH:-$WORK/stub:$PATH}" \
    STUB_STATE="$WORK/$name.stub" STUB_MOD="$WORK/mod" AUTO_HANDOFF_MOD="$WORK/mod" MUTATION_TMP="$WORK/$name.work" \
    AUTO_HANDOFF_MUTATIONS="$WORK/$name.list" bash "$MUTS" ${arg:+"$arg"} >"$WORK/$name.out" 2>&1
  code=$?
}
# ended_alone <case> — the last gate ended by itself, inside the outer limit
ended_alone() {
  if [ "$code" != 142 ]; then pass "$1"; else fail "$1" "the outer limit of $OUTER s ended the gate"; fi
}
# none_left <case> <name> — no runner or worker of the case is alive (a
# zombie no one has reaped is gone); any that is, is killed.
none_left() { # none_left <case> <name> [true: the run may have recorded nothing]
  local pid left=
  [ -s "$WORK/$2.stub/pids" ] || [ "${3:-}" = true ] || { fail "$1" "no runaway ran"; return; }
  while IFS= read -r pid; do
    case "$(ps -o stat= -p "$pid" 2>/dev/null)" in
      '' | Z*) ;;
      *) left="$left $pid"; kill -9 "$pid" 2>/dev/null ;;
    esac
  done <"$WORK/$2.stub/pids"
  if [ -z "$left" ]; then pass "$1"; else fail "$1" "processes left:$left"; fi
}
# holds <case> <file> <text> — the file holds the text
holds() {
  if grep -qF -- "$3" "$2" 2>/dev/null; then pass "$1"; else fail "$1" "no '$3' in $2: $(tr '\n' '|' 2>/dev/null <"$2")"; fi
}
BIG="MUTATION_CAP=100000 MUTATION_GROUP_CAP=100000"

# shellcheck disable=SC2086 # one assignment per word
runaway loop "loops|suite > guard one|s/'none'/'loop'/" '' MUTATION_TIMEOUT=3 $BIG
ended_alone "a suite run that loops is ended by the gate's time limit"
expect "a run ended by its time limit is not caught, and says why" loop "ENDED     loops: mutation guard: ended the run after"
expect "the time limit is named" loop "ENDED     loops: mutation guard: ended the run after 3"
expect "a run ended by a limit counts against the gate" loop "mutations: 1; not caught by their own test: 1; caught only by a timeout: 0; ended by a limit: 1"
exits "a run ended by a limit fails the gate" 1
ran "a run the one-file way ended runs again on the full suite" loop m1.full "tests/a.test.ts tests/b.test.ts"
holds "the ended line says what the guard checked after the kill, no more" "$WORK/loop.out" 'after the kill, no process in its group, under it by its current parent, seen in it and still in the group it was last seen in, or carrying its marker where the guard may read it was alive'
none_left "a run ended by its time limit leaves no process, a worker that left its group included" loop

# shellcheck disable=SC2086
runaway alloc "allocates|suite > guard one|s/'none'/'alloc'/" '' MUTATION_TIMEOUT=600 MUTATION_CAP=64 MUTATION_GROUP_CAP=100000
ended_alone "a suite run that allocates without end is ended by the gate's cap on one process"
expect "a run ended by its cap on one process is not caught, and says why" alloc "ENDED     allocates: mutation guard: ended the run after"
holds "the cap on one process is named" "$WORK/alloc.out" 'memory cap of 64 MB (MUTATION_CAP)'
exits "a run ended by its cap fails the gate" 1
none_left "a run ended by its cap on one process leaves no process" alloc

# shellcheck disable=SC2086
runaway group "allocates|suite > guard one|s/'none'/'alloc'/" '' MUTATION_TIMEOUT=600 MUTATION_CAP=100000 MUTATION_GROUP_CAP=96
ended_alone "a suite run that allocates without end is ended by the gate's cap on the whole run"
holds "the cap on the whole run is named" "$WORK/group.out" 'memory cap of 96 MB for all its processes (MUTATION_GROUP_CAP)'
expect "a run ended by its cap on the whole run is not caught" group "mutations: 1; not caught by their own test: 1;"
none_left "a run ended by its cap on the whole run leaves no process" group

# a run that ends by itself is killed too: a worker its runner left behind,
# one that left the run's group after the guard first saw it included. the
# gate runs with a ps that counts each scan the guard ends (by the guard's id:
# the gate runs suite runs side by side), and the worker waits for those
# scans.
mkdir -p "$WORK/scanned"
# shellcheck disable=SC2016 # the expansions are the written script's
printf '#!/bin/sh\n%s "$@"\nrc=$?\nif [ "$1" = -A ] && [ -n "$STUB_STATE" ]; then echo >>"$STUB_STATE/scans.$PPID"; fi\nexit $rc\n' \
  "$(command -v ps)" >"$WORK/scanned/ps"
chmod +x "$WORK/scanned/ps"
# shellcheck disable=SC2086
RUN_PATH="$WORK/scanned:$WORK/stub:$PATH" runaway leave "leaves a worker|suite > guard one|s/'none'/'leave-normal'/" '' $BIG
ended_alone "a run that leaves a worker behind still ends"
if [ -e "$WORK/leave.stub/left" ]; then pass "the worker left its group after a scan saw it there, and a scan saw it out of it before the stub ended"
else fail "the worker left its group after a scan saw it there, and a scan saw it out of it before the stub ended" "no $WORK/leave.stub/left"; fi
expect "a run that ends by itself is scored as it ran, not as ended" leave "SURVIVED  leaves a worker:"
expect "and no limit ended it" leave "mutations: 1; not caught by their own test: 1; caught only by a timeout: 0; ended by a limit: 0"
none_left "a run that ends by itself leaves no process, a worker that left its group after the guard saw it included" leave

# a process that leaves the run's group and has no parent in the run, before
# any scan sees it or between two scans, still has the run's marker found
# unless it started a program without it, wrote over it, or cannot be read: it
# is killed on every end.
# shellcheck disable=SC2086
runaway dfloop "double forks|suite > guard one|s/'none'/'dfork-loop'/" '' MUTATION_TIMEOUT=3 $BIG
ended_alone "a run that double-forks and waits past its limit is ended"
expect "a run that double-forks and waits past its limit is not caught" dfloop "ENDED     double forks:"
none_left "a run ended by its time limit leaves no process, the child of a double fork that left its group included" dfloop

# shellcheck disable=SC2086
runaway dfnormal "double forks|suite > guard one|s/'none'/'dfork-normal'/" '' $BIG
ended_alone "a run that double-forks and passes still ends"
expect "a run that double-forks and ends by itself is scored as it ran" dfnormal "SURVIVED  double forks:"
none_left "a run that ends by itself leaves no process, the child of a double fork that left its group included" dfnormal

# shellcheck disable=SC2086
runaway orphan "orphans a worker|suite > guard one|s/'none'/'seen-orphan'/" '' MUTATION_TIMEOUT=3 $BIG
ended_alone "a run whose worker leaves its group and kills its parent is ended"
expect "a run whose worker leaves its group and kills its parent is not caught" orphan "ENDED     orphans a worker:"
none_left "a run ended by its time limit leaves no process, a worker seen in it that left its group and lost its parent at once included" orphan

# a run whose named test failed before it looped is still not caught: the
# limit ended it, so the gate cannot know what else it would have done.
# shellcheck disable=SC2086
runaway failloop "fails then loops|suite > guard one|s/'none'/'fail-then-loop'/" '' MUTATION_TIMEOUT=3 $BIG
ended_alone "a run that fails its named test and then loops is ended"
expect "a run that failed its named test before its limit ended it is not caught" failloop "ENDED     fails then loops:"
expect "and it counts against the gate" failloop "mutations: 1; not caught by their own test: 1;"
none_left "it leaves no process" failloop

# shellcheck disable=SC2086
runaway loopfull "loops|suite > guard one|s/'none'/'loop'/" --full-suite MUTATION_TIMEOUT=3 $BIG
ended_alone "--full-suite: a run that loops is ended"
expect "--full-suite: a run ended by its limit is not caught" loopfull "ENDED     loops:"
none_left "--full-suite: it leaves no process" loopfull

mark loop
# shellcheck disable=SC2086
runaway loopctl "caught alone|suite > guard one|s/'loop'/'caught'/" '' MUTATION_TIMEOUT=3 $BIG
ended_alone "a control that loops is ended"
expect "a control ended by its limit stops the run" loopctl "CONTROL FAILED"
holds "the control's output says why it ended" "$WORK/loopctl.work/control.out" 'mutation guard: ended the run'
exits "a control ended by its limit exits 3" 3
none_left "a control ended by its limit leaves no process" loopctl
mark none

# each limit is the caller's when set, and a whole number from 1.
for v in MUTATION_TIMEOUT MUTATION_CAP MUTATION_GROUP_CAP; do
  for x in 0 abc 2x; do
    runaway "$v$x" "caught alone|suite > guard one|s/'none'/'caught'/" '' "$v=$x"
    expect "$v=$x is named as the setup error" "$v$x" "bad $v"
    exits "$v=$x exits 2" 2
    ran_none "$v=$x runs no suite" "$v$x"
  done
done
# when ps cannot start (the process limit, no memory, a host with no ps), the
# guard ends the run, and its cleanup still kills the run's group and each
# process that carries the run's marker, without the ps table. a tool hidden
# behind an earlier PATH entry is still found in /bin on macOS, where ps sits
# beside bash and sh, so the gate runs with a PATH of one folder of links to
# every tool on the suite's PATH but ps (and the stub runner first).
links() { # links <folder>: the folder, with the stub and a link to each tool but ps
  mkdir -p "$1" && ln -s "$WORK/stub/claude" "$1/claude" &&
    perl -e 'my $to = shift; for my $d (split /:/, $ENV{PATH}) { opendir(my $h, $d) or next;
      for my $n (readdir $h) { next if $n eq "ps" || -e "$to/$n" || -l "$to/$n";
        symlink("$d/$n", "$to/$n") if -f "$d/$n" && -x _ } }' "$1"
}
links "$WORK/nops"
# the guard reads the table at once after it starts the runner, so with no ps
# at all its cleanup would kill the run before the runner starts its worker.
# this case's ps prints no table until the worker has left the run's group
# (its group is then its own id), notes that it saw this, and then removes
# itself: the guard never reads a table, and only the marker ties the worker
# to the run. it gives up once the clock's whole seconds have gone on by 10
# (9 to 10 s, and the round under way), so a run that plants nothing still
# ends.
cat >"$WORK/nops/ps" <<EOF
#!/bin/sh
end=\$((\$(date +%s) + 10))
while [ "\$(date +%s)" -lt "\$end" ]; do
  w=\$(sed -n 2p "\$STUB_STATE/pids" 2>/dev/null)
  if [ -n "\$w" ] && [ "\$($(command -v ps) -o pgid= -p "\$w" |tr -d ' ')" = "\$w" ]; then
    : >"$WORK/psnone.left"; break
  fi
  sleep 0.05
done
rm -f "\$0"
exit 1
EOF
chmod +x "$WORK/nops/ps"
# each run below, to the next OUTER, ends in a few seconds when the guard works: a
# shorter outer limit keeps the suite short when it does not.
OUTER=15
mark marked-loop
# shellcheck disable=SC2086
RUN_PATH="$WORK/nops" runaway psnone "caught alone|suite > guard one|s/'marked-loop'/'caught'/" '' MUTATION_TIMEOUT=600 $BIG
ended_alone "a run the guard cannot read ps for is ended"
expect "a run ended because ps lists no table fails its control" psnone "CONTROL FAILED: mutation guard: ended the run after"
holds "the ended line names the failure: ps gave no table at the first scan" "$WORK/psnone.work/control.out" "the guard failed: OSError('ps gave no table (exit 1)')"
holds "the ended line says the guard checked only the marker" "$WORK/psnone.work/control.out" 'ps gave no table, so only'
exits "a control ended because ps lists no table exits 3" 3
if [ ! -e "$WORK/psnone.left" ]; then fail "the runner planted its worker, it left the run's group, then ps could not start" "ps never saw the worker leave the run's group"
elif [ -e "$WORK/nops/ps" ]; then fail "the runner planted its worker, it left the run's group, then ps could not start" "ps is still there"
else pass "the runner planted its worker, it left the run's group, then ps could not start"; fi
none_left "a run ended because ps gives no table from its start leaves no process, a worker that left its group included" psnone
mark none

# a ps that starts, prints its table up to and including the guard's own row,
# and exits 1, as one cut short after its first rows (killed, no memory): the
# guard is in the table, but a ps that exits other than 0 gives no table
# either. the guard's first scan ends the control, before the runner may have
# started; it notes that the guard's row came.
links "$WORK/pspart"
cat >"$WORK/pspart/ps" <<EOF
#!/bin/sh
$(command -v ps) "\$@" |awk -v me="\$PPID" '{ print } \$1 == me { printf "" >"$WORK/pspart.guard"; exit }'
exit 1
EOF
chmod +x "$WORK/pspart/ps"
# shellcheck disable=SC2086
RUN_PATH="$WORK/pspart" runaway pspart "cut short|suite > guard one|s/'none'/'caught'/" '' MUTATION_TIMEOUT=600 $BIG
ended_alone "a run whose ps exits 1 after part of its table is ended"
expect "a run ended because ps exits 1 fails its control" pspart "CONTROL FAILED: mutation guard: ended the run after"
holds "the ended line names the failure: ps exited 1 at the first scan" "$WORK/pspart.work/control.out" "the guard failed: OSError('ps gave no table (exit 1)')"
holds "and that the cleanup checked only the marker" "$WORK/pspart.work/control.out" 'ps gave no table, so only'
exits "a control ended because ps exits 1 exits 3" 3
if [ -e "$WORK/pspart.guard" ]; then pass "ps listed the guard's own row, then exited 1"; else fail "ps listed the guard's own row, then exited 1" "the guard's row never came"; fi
none_left "a run ended because ps exits 1 leaves no process" pspart true

# ps runs for the first scans of the mutated run, then cannot start: a ps
# among the links that runs the real one until the stub's runaway has gone on
# for 2 s by the whole-second clocks perl reads (between 1 and 2 s of real
# time: two scans or more at macOS's cadence of 0.5 s), and then removes
# itself. on each call it first notes whether the worker has left the run's
# group (its group is then its own id), for the check below.
links "$WORK/psmid"
cat >"$WORK/psmid/ps" <<EOF
#!/bin/sh
w=\$(sed -n 2p "\$STUB_STATE/pids" 2>/dev/null)
if [ -n "\$w" ] && [ "\$($(command -v ps) -o pgid= -p "\$w" |tr -d ' ')" = "\$w" ]; then : >"$WORK/psmid.left"; fi
if [ -s "\$STUB_STATE/pids" ] && perl -e 'exit((time - (stat shift)[9]) < 2)' "\$STUB_STATE/pids"; then rm -f "\$0"; fi
exec $(command -v ps) "\$@"
EOF
chmod +x "$WORK/psmid/ps"
# shellcheck disable=SC2086
RUN_PATH="$WORK/psmid" runaway psmid "ps fails|suite > guard one|s/'none'/'marked-loop'/" '' MUTATION_TIMEOUT=600 $BIG
ended_alone "a run whose ps fails partway is ended"
expect "a run ended because ps failed partway is not caught" psmid "ENDED     ps fails: mutation guard: ended the run after"
holds "the ended line names the failure partway" "$WORK/psmid.work/m1.ended" 'the guard failed: FileNotFoundError'
if [ ! -e "$WORK/psmid.left" ]; then fail "ps ran, saw the worker leave the run's group, then could not start" "ps never saw the worker leave the run's group"
elif [ -e "$WORK/psmid/ps" ]; then fail "ps ran, saw the worker leave the run's group, then could not start" "it is still there"
else pass "ps ran, saw the worker leave the run's group, then could not start"; fi
none_left "a run ended because ps failed partway leaves no process, a worker that left its group included" psmid

# a run that ends by itself, and ps can no longer start when the cleanup reads
# the table: the cleanup checks only the group and the marker, and says so.
# its ps runs the real one, and removes itself on the first call that finds
# the stub, past its done file, ended (a zombie the guard has not reaped, or
# gone). that call still runs the real ps, and the guard runs ps once a scan:
# the call is the run's last scan or the cleanup's first read, so no scan in
# the run fails, and the cleanup's reads after it cannot run. the run is
# caught, so the gate runs it once.
links "$WORK/pslate"
cat >"$WORK/pslate/ps" <<EOF
#!/bin/sh
if [ -e "\$STUB_STATE/done" ]; then
  case "\$($(command -v ps) -o stat= -p "\$(head -n 1 "\$STUB_STATE/pids")")" in Z* | '') rm -f "\$0" ;; esac
fi
exec $(command -v ps) "\$@"
EOF
chmod +x "$WORK/pslate/ps"
# shellcheck disable=SC2086
RUN_PATH="$WORK/pslate" runaway pslate "ends late|suite > guard one|s/'none'/'caught-late'/" '' $BIG
ended_alone "a run that ends as ps stops working ends by itself"
expect "a run that ends by itself as ps stops working is scored as it ran" pslate "caught    ends late"
holds "the guard says the run ended by itself and its cleanup could not read ps" "$WORK/pslate.work/m1.out" 'mutation guard: the run ended by itself;'
holds "and what the cleanup checked" "$WORK/pslate.work/m1.out" 'ps gave no table, so only the processes carrying its marker'
if [ ! -e "$WORK/pslate/ps" ]; then pass "ps ran, then could not start at the cleanup"; else fail "ps ran, then could not start at the cleanup" "it is still there"; fi
none_left "a run that ends by itself as ps stops working leaves no process" pslate

# the same with a ps that still starts at the cleanup and exits 0, but prints
# nothing: a table with no row for the guard is no table either, whatever the
# exit (a check of the exit alone would take this one). its ps runs the real
# one until the call that finds the stub ended, which still does, and then
# puts in its own place a ps that prints nothing and exits 0 (by a rename: the
# call that runs keeps reading the file it started).
links "$WORK/psempty"
cat >"$WORK/psempty/ps" <<EOF
#!/bin/sh
if [ -e "\$STUB_STATE/done" ]; then
  case "\$($(command -v ps) -o stat= -p "\$(head -n 1 "\$STUB_STATE/pids")")" in
    Z* | '') printf '#!/bin/sh\nexit 0\n' >"\$0.next" && chmod +x "\$0.next" && mv "\$0.next" "\$0" ;;
  esac
fi
exec $(command -v ps) "\$@"
EOF
chmod +x "$WORK/psempty/ps"
# shellcheck disable=SC2086
RUN_PATH="$WORK/psempty" runaway psempty "ends empty|suite > guard one|s/'none'/'caught-late'/" '' $BIG
ended_alone "a run that ends as ps stops listing a table ends by itself"
expect "a run that ends by itself as ps stops listing a table is scored as it ran" psempty "caught    ends empty"
holds "the guard says the run ended by itself and its cleanup had no table" "$WORK/psempty.work/m1.out" 'mutation guard: the run ended by itself;'
holds "and that it checked only the marker" "$WORK/psempty.work/m1.out" 'ps gave no table, so only the processes carrying its marker'
if [ "$(cat "$WORK/psempty/ps")" = "$(printf '#!/bin/sh\nexit 0')" ]; then pass "ps ran, then listed no table at the cleanup"; else fail "ps ran, then listed no table at the cleanup" "it never stopped listing one"; fi
none_left "a run that ends by itself as ps stops listing a table leaves no process" psempty
OUTER=30

# a free-memory reading of 0% ends the run as low memory; no reading never
# ends it. the guard's poll loop runs with its free_memory replaced, on a run
# that would otherwise end at its time limit.
lowmem() { # lowmem <name> <reading> -> the guard's exit in $code, its ended line in $WORK/<name>.ended
  perl -e 'alarm shift; exec @ARGV or die "exec: $!"' "$OUTER" python3 -I -c '
import importlib.util, sys
spec = importlib.util.spec_from_file_location("guard", sys.argv[1])
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
reading = None if sys.argv[2] == "none" else int(sys.argv[2])
guard.free_memory = lambda: reading
sys.argv = ["mutation-guard.py", "--timeout", "2", "--cap", "100000", "--group-cap", "100000",
            "--ended", sys.argv[3], "--", "sleep", "30"]
sys.exit(guard.main())' "$PWD/bin/mutation-guard.py" "$2" "$WORK/$1.ended" >"$WORK/$1.out" 2>&1
  code=$?
}
lowmem lowzero 0
exits "a free-memory reading of 0% ends the run" 124
holds "a reading of 0% is low memory" "$WORK/lowzero.ended" "the machine's free memory fell under 15%"
lowmem lownone none
exits "no free-memory reading: the run still ends at its time limit" 124
holds "no reading is not low memory" "$WORK/lownone.ended" 'the run passed its time limit of 2 s'

runaway limits "caught alone|suite > guard one|s/'none'/'caught'/" ''
expect "with no limit set, the defaults pass a healthy run" limits "caught    caught alone"
exits "with no limit set, a healthy list passes" 0

echo "fails: $fails"
[ "$fails" -eq 0 ]
