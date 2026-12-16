#!/usr/bin/env bash
# test-tooling-probe: the tooling probe (bin/tooling-probe.sh): its usage
# errors, its file filter, --changed, --skip-suite, the shard rule, the empty
# shard, --list, and its verdicts.
#
# the selection tests run on the probe's own case list (read only, with
# --list) and on a small list of made-up cases. the verdict tests run the
# probe on made-up cases and a made-up tree, through the test seam that the
# probe's header describes: TOOLING_PROBE_CASES (a file of cases) and
# TOOLING_PROBE_SEED (the tree to copy). a test that can reach a suite run
# always sets the seam, so no mistake here starts a real suite. CI does not
# set the seam.
#
# usage: bin/test-tooling-probe.sh
# exit:  0 = every check passed; 1 = a check failed.

set -u
unset CDPATH TOOLING_PROBE_CASES TOOLING_PROBE_SEED MUTATION_PROBE_TIMEOUT
cd "$(dirname "$0")/.." || exit 1
PROBE=bin/tooling-probe.sh
WORK=$(mktemp -d) || exit 1
trap 'rm -rf "$WORK"' EXIT
passes=0
fails=0
pass() { passes=$((passes + 1)); }
fail() { echo "FAIL: $1"; fails=$((fails + 1)); }
tab=$(printf '\t')

# probe_env: extra NAME=value words for the next probe run (env takes them).
penv=()
# run_probe <args...>: sets rc, out (stdout) and err (stderr).
run_probe() {
  out=$(env ${penv[@]+"${penv[@]}"} bash "$PROBE" "$@" 2>"$WORK/err")
  rc=$?
  err=$(cat "$WORK/err")
}
expect_rc() { # expect_rc <name> <rc>
  if [ "$rc" = "$2" ]; then pass; else fail "$1 (exit $rc, want $2; stderr: $(echo "$err" |head -c 300 |tr '\n' '|'))"; fi
}
expect_in() { # expect_in <name> <text> <haystack>
  case "$3" in *"$2"*) pass ;; *) fail "$1 (no \"$2\" in: $(echo "$3" |head -c 300 |tr '\n' '|'))" ;; esac
}
expect_not_in() { # expect_not_in <name> <text> <haystack>
  case "$3" in *"$2"*) fail "$1 (\"$2\" is in: $(echo "$3" |head -c 300 |tr '\n' '|'))" ;; *) pass ;; esac
}
expect_eq() { # expect_eq <name> <want> <got>
  if [ "$2" = "$3" ]; then pass; else fail "$1 (want: $(echo "$2" |head -c 200 |tr '\n' '|'); got: $(echo "$3" |head -c 200 |tr '\n' '|'))"; fi
}
nums() { # nums <list output>: the first column, space separated
  echo "$1" |cut -f1 |tr '\n' ' ' |sed 's/ $//'
}

# -- the made-up cases and the made-up tree that the tests below use --

# each script that a published file names must be published, and that check
# reads the source text: so the made-up paths below are built at run time.
fb=bin

cat >"$WORK/cases.sh" <<EOF
cases=(
'${fb}/a.sh@@test-one.sh@@old-a@@new-a@@a: first'
'${fb}/a.sh@@test-two.sh@@old-a@@new-a@@a: second'
'${fb}/b.py@@test-one.sh@@old-b@@new-b@@b: first'
'${fb}/b.py@@test-two.sh@@old-b@@new-b@@b: second'
'${fb}/c.sh@@test-three.sh@@old-c@@new-c@@c: only'
)
EOF
# the made-up tree. a probe run that starts by mistake copies and runs this
# tree, never the repository's own.
seed=$WORK/seed
mkdir -p "$seed/release" "$seed/bin" "$seed/docs" "$seed/other"
cat >"$seed/release/published-paths.txt" <<EOF
# the made-up list: a comment and a blank line are skipped.

${fb}/target.sh
bin/dup.txt
bin/docs-check.py
${fb}/test-catch.sh
${fb}/test-catchdoc.sh
${fb}/test-miss.sh
${fb}/test-badctl.sh
${fb}/test-slow.sh
${fb}/test-gone.sh
docs/
EOF
echo 'MODE=good' >"$seed/${fb}/target.sh"
echo 'MODE=good' >"$seed/bin/docs-check.py"
printf 'twice twice\n' >"$seed/bin/dup.txt"
echo 'a folder entry copies this' >"$seed/docs/x.txt"
echo 'not on the list' >"$seed/${fb}/unlisted.sh"
echo 'not on the list' >"$seed/other/y.txt"
# test-catch: passes only on an unchanged copy that holds the listed files, a
# folder entry's files and nothing else, and gets the fail-fast setting.
cat >"$seed/${fb}/test-catch.sh" <<EOF
#!/usr/bin/env bash
cd "\$(dirname "\$0")/.." || exit 2
[ ! -e ${fb}/unlisted.sh ] || exit 3
[ ! -e other ] || exit 4
[ -f docs/x.txt ] || exit 5
[ "\${INSTALL_MOVE_FAIL_FAST:-}" = 1 ] || exit 6
[ "\$(basename "\$PWD")" != seed ] || exit 7
grep -qx 'MODE=good' ${fb}/target.sh
EOF
echo 'exit 0' >"$seed/${fb}/test-miss.sh"
cat >"$seed/${fb}/test-catchdoc.sh" <<'EOF'
#!/usr/bin/env bash
cd "$(dirname "$0")/.." || exit 2
grep -qx 'MODE=good' bin/docs-check.py
EOF
echo 'exit 3' >"$seed/${fb}/test-badctl.sh"
cat >"$seed/${fb}/test-slow.sh" <<EOF
#!/usr/bin/env bash
cd "\$(dirname "\$0")/.." || exit 2
grep -qx 'MODE=good' ${fb}/target.sh || sleep 30
EOF

# -- the real case list, read only --

mkdir -p "$WORK/list-only"
penv=("TOOLING_PROBE_SEED=$WORK/list-only" "MUTATION_PROBE_TIMEOUT=1")
run_probe --list
real=$out
expect_rc "--list on the real cases exits 0" 0
real_n=$(echo "$real" |grep -c .)
if [ "$real_n" -ge 856 ]; then pass; else fail "the probe lists $real_n cases, fewer than the 856 it holds from the move"; fi
bad_fields=$(echo "$real" |awk -F'\t' 'NF != 4 || $1 !~ /^[0-9]+$/ || $2 == "" || $3 == "" || $4 == "" || $1 <= last { n++ } { last = $1 } END { print n + 0 }')
expect_eq "each listed line has an index (rising), a file, a suite and a label, tab separated" 0 "$bad_fields"
missing_files=$(echo "$real" |cut -f2 |sort -u |while IFS= read -r f; do [ -e "$f" ] || echo "$f"; done)
expect_eq "each file that a case changes exists in this tree" "" "$missing_files"

# the shard rule on the real list, for N of 1, 3 and 7.
for n in 1 3 7; do
  : >"$WORK/union.$n"
  min=999999
  max=0
  i=1
  while [ "$i" -le "$n" ]; do
    run_probe --shard "$i" --of "$n" --list
    expect_rc "shard $i of $n exits 0" 0
    echo "$out" |grep . >"$WORK/shard.$n.$i"
    size=$(grep -c . "$WORK/shard.$n.$i")
    [ "$size" -ge "$max" ] && max=$size
    [ "$size" -le "$min" ] && min=$size
    # the round-robin rule: the case at 0-based position p goes to shard p mod n + 1.
    echo "$real" |awk -v n="$n" -v i="$i" '(NR - 1) % n == i - 1' >"$WORK/rule.$n.$i"
    if cmp -s "$WORK/shard.$n.$i" "$WORK/rule.$n.$i"; then pass; else fail "shard $i of $n is not the cases at positions p with p mod $n = $((i - 1))"; fi
    cat "$WORK/shard.$n.$i" >>"$WORK/union.$n"
    i=$((i + 1))
  done
  if sort "$WORK/union.$n" |cmp -s - <(echo "$real" |sort); then pass; else fail "the $n shards together are not the whole list"; fi
  dup=$(sort "$WORK/union.$n" |uniq -d |wc -l |tr -d ' ')
  expect_eq "no case is in two of the $n shards" 0 "$dup"
  if [ $((max - min)) -le 1 ]; then pass; else fail "the sizes of the $n shards differ by $((max - min)) (from $min to $max)"; fi
done
# the shard rule runs after the skip.
run_probe --skip-suite test-typecheck.sh --list
skipped_all=$out
skipped_err=$err
expect_not_in "--skip-suite test-typecheck.sh leaves no case of that suite" "${tab}test-typecheck.sh${tab}" "$skipped_all"
typecheck_n=$(echo "$real" |awk -F'\t' '$3 == "test-typecheck.sh"' |grep -c .)
if [ "$typecheck_n" -gt 0 ]; then pass; else fail "no case of test-typecheck.sh to skip"; fi
expect_in "--skip-suite names the count it dropped" "dropped $typecheck_n case(s)" "$skipped_err"
run_probe --skip-suite test-typecheck.sh --shard 2 --of 3 --list
expect_eq "a shard of the skipped list is read after the skip" "$(echo "$skipped_all" |awk '(NR - 1) % 3 == 1')" "$out"

# --changed on the real list: a changed file, and a changed suite.
printf 'bin/docs-check.py\n' >"$WORK/changed-file"
run_probe --changed "$WORK/changed-file" --list
expect_rc "--changed on a changed file exits 0" 0
files=$(echo "$out" |cut -f2 |sort -u)
expect_eq "--changed on bin/docs-check.py selects the cases that change it" "bin/docs-check.py" "$files"
printf 'bin/test-docs-check.sh\n' >"$WORK/changed-suite"
run_probe --changed "$WORK/changed-suite" --list
suites=$(echo "$out" |cut -f3 |sort -u)
expect_eq "--changed on bin/test-docs-check.sh selects the cases that suite checks" "test-docs-check.sh" "$suites"
printf 'bin/tooling-probe.sh\n' >"$WORK/changed-self"
run_probe --changed "$WORK/changed-self" --list
expect_in "--changed on the probe itself selects the cases that change the probe" "${tab}bin/tooling-probe.sh${tab}test-tooling-probe.sh${tab}" "$out"

# -- the usage errors (each on the made-up cases and tree, so a run that a
# mistake lets start cannot reach a real suite) --

usage_err() { # usage_err <name> <args...>: exit 2 and the usage on stderr
  local name=$1
  shift
  penv=("TOOLING_PROBE_CASES=$WORK/cases.sh" "TOOLING_PROBE_SEED=$seed")
  run_probe "$@"
  expect_rc "$name" 2
  expect_in "$name: the usage is printed" "usage: bin/tooling-probe.sh" "$err"
  expect_eq "$name: nothing on stdout" "" "$out"
}
printf '%s/a.sh\n' "$fb" >"$WORK/one-path"
usage_err "an unknown option" --list --bogus
usage_err "a single-dash option" --list -x
usage_err "--changed without a value" --list --changed
usage_err "--changed followed by an option" --changed --list
usage_err "--skip-suite without a value" --list --skip-suite
usage_err "--skip-suite followed by an option" --skip-suite --list
usage_err "--shard without a value" --list --of 3 --shard
usage_err "--of without a value" --list --shard 1 --of
usage_err "--shard followed by an option" --shard --of 3 --list
usage_err "--of that is not a number" --list --shard 1 --of x
usage_err "--of that is not a whole number" --list --shard 1 --of 2.5
usage_err "--of that is empty" --list --shard 1 --of ""
usage_err "--of that is negative" --list --shard 1 --of -3
usage_err "--of of 0" --list --shard 1 --of 0
expect_in "--of of 0 names the lower bound" "--of must be a whole number from 1" "$err"
usage_err "--of of 00" --list --shard 1 --of 00
usage_err "--of with more than nine digits" --list --shard 1 --of 1234567890
usage_err "--shard that is not a number" --list --shard one --of 3
usage_err "--shard of 0" --list --shard 0 --of 3
usage_err "--shard above --of" --list --shard 4 --of 3
usage_err "--shard that is negative" --list --shard -1 --of 3
usage_err "--shard without --of" --list --shard 1
expect_in "--shard without --of says what is missing" "--shard needs --of" "$err"
usage_err "--of without --shard" --list --of 3
expect_in "--of without --shard says what is missing" "--of needs --shard" "$err"
usage_err "--shard given twice" --list --shard 1 --of 3 --shard 2
usage_err "--of given twice" --list --shard 1 --of 3 --of 4
usage_err "--changed given twice" --list --changed "$WORK/one-path" --changed "$WORK/one-path"
usage_err "--changed with file names" --list --changed "$WORK/one-path" docs-check.py
usage_err "--changed with a file that does not exist" --list --changed "$WORK/no-such-file"
usage_err "--changed with a folder" --list --changed "$WORK"
usage_err "empty shard" --list --shard ''
usage_err "empty count" --list --of ''
usage_err "both empty" --list --shard '' --of ''
usage_err "empty shard repeated" --list --shard '' --shard 1 --of 3
usage_err "empty count repeated" --list --of '' --of 3 --shard 1
usage_err "signed count" --list --shard 1 --of +3
usage_err "signed shard" --list --shard +1 --of 3
# leading zeros are a whole number, read as decimal.
run_probe --list --shard 08 --of 09
shard_zeros=$out
run_probe --list --shard 8 --of 9
expect_eq "leading zeros in --shard and --of are read as decimal" "$out" "$shard_zeros"

# -- the selection on made-up cases (the seam), with --list --

mkdir -p "$WORK/empty-seed/release"
echo "${fb}/none.sh" >"$WORK/empty-seed/release/published-paths.txt"
# the seed's path is real (a list that holds nothing that exists is tested below).
penv=("TOOLING_PROBE_CASES=$WORK/cases.sh")
run_probe --list
expect_rc "--list on made-up cases exits 0" 0
want="1${tab}${fb}/a.sh${tab}test-one.sh${tab}a: first
2${tab}${fb}/a.sh${tab}test-two.sh${tab}a: second
3${tab}${fb}/b.py${tab}test-one.sh${tab}b: first
4${tab}${fb}/b.py${tab}test-two.sh${tab}b: second
5${tab}${fb}/c.sh${tab}test-three.sh${tab}c: only"
expect_eq "--list prints the index, the file, the suite and the label, tab separated" "$want" "$out"
expect_in "the seam names its case file on stderr with --list" "cases from $WORK/cases.sh" "$err"
expect_not_in "the seam line stays off stdout with --list" "cases from" "$out"

run_probe --list a.sh
expect_eq "the file filter selects the cases that change that file" "1 2" "$(nums "$out")"
run_probe --list a
expect_eq "the file filter takes a name without .sh" "1 2" "$(nums "$out")"
run_probe --list b.py
expect_eq "the file filter takes a name that does not end in .sh" "3 4" "$(nums "$out")"
run_probe --list b
expect_rc "a name that is no file's name once .sh is added selects nothing (exit 1)" 1
expect_eq "a name without .sh does not match b.py" "" "$(nums "$out")"
run_probe --list c.sh a.sh
expect_eq "the file filter takes several names" "1 2 5" "$(nums "$out")"
run_probe --list no-such.sh
expect_rc "a filter that selects nothing exits 1" 1
expect_in "a filter that selects nothing says so" "matched no case" "$err"
expect_eq "a filter that selects nothing lists nothing" "" "$out"

printf '%s/a.sh\n' "$fb" >"$WORK/ch1"
run_probe --list --changed "$WORK/ch1"
expect_eq "--changed on a changed file selects that file's cases" "1 2" "$(nums "$out")"
printf 'README.md\n%s/test-three.sh\n' "$fb" >"$WORK/ch2"
run_probe --list --changed "$WORK/ch2"
expect_eq "--changed on a changed suite selects that suite's cases" "5" "$(nums "$out")"
printf '%s/test-one.sh\n%s/c.sh\n' "$fb" "$fb" >"$WORK/ch3"
run_probe --list --changed "$WORK/ch3"
expect_eq "--changed takes a file and a suite together" "1 3 5" "$(nums "$out")"
printf '%s/a.sh\r\n\r\n%s/b.py\r\n' "$fb" "$fb" >"$WORK/ch4"
run_probe --list --changed "$WORK/ch4"
expect_eq "--changed reads a file with carriage returns and blank lines" "1 2 3 4" "$(nums "$out")"
printf 'README.md\n%s/a.sh.bak\nx%s/a.sh\nbin/a.s\n%s/test-onex.sh\nbin/test-one\n%s/one.sh\n' "$fb" "$fb" "$fb" "$fb" >"$WORK/ch5"
run_probe --list --changed "$WORK/ch5"
expect_rc "--changed on paths no case covers exits 0" 0
expect_in "--changed on paths no case covers says so" "no case covers the changed paths" "$err"
expect_eq "--changed on paths no case covers lists nothing" "" "$out"
: >"$WORK/ch6"
run_probe --list --changed "$WORK/ch6"
expect_rc "--changed on an empty file exits 0" 0
expect_in "--changed on an empty file says so" "no case covers the changed paths" "$err"
# a path that only a case's suite matches is not matched by the suite's bare name.
printf 'test-one.sh\n' >"$WORK/ch7"
run_probe --list --changed "$WORK/ch7"
expect_eq "--changed matches a suite by its path bin/<suite>, not by its bare name" "" "$(nums "$out")"

run_probe --list --skip-suite test-one.sh
expect_eq "--skip-suite drops that suite's cases" "2 4 5" "$(nums "$out")"
expect_in "--skip-suite says how many it dropped" "dropped 2 case(s)" "$err"
run_probe --list --skip-suite test-one.sh --skip-suite test-two.sh
expect_eq "--skip-suite can repeat" "5" "$(nums "$out")"
expect_in "a repeated --skip-suite counts every case it dropped" "dropped 4 case(s)" "$err"
run_probe --list --skip-suite test-no-such.sh
expect_eq "--skip-suite on a suite no case has drops nothing" "1 2 3 4 5" "$(nums "$out")"
expect_in "--skip-suite on a suite no case has says it dropped 0" "dropped 0 case(s)" "$err"
run_probe --list a.sh --skip-suite test-one.sh
expect_eq "--skip-suite narrows a file filter" "2" "$(nums "$out")"
run_probe --list --changed "$WORK/ch4" --skip-suite test-two.sh
expect_eq "--skip-suite narrows --changed" "1 3" "$(nums "$out")"

run_probe --list --shard 1 --of 2
expect_eq "shard 1 of 2 keeps the cases at positions 0, 2 and 4" "1 3 5" "$(nums "$out")"
run_probe --list --shard 2 --of 2
expect_eq "shard 2 of 2 keeps the cases at positions 1 and 3" "2 4" "$(nums "$out")"
run_probe --list --shard 1 --of 1
expect_eq "shard 1 of 1 keeps every case" "1 2 3 4 5" "$(nums "$out")"
run_probe --list --skip-suite test-one.sh --shard 1 --of 2
expect_eq "the shard is counted after the skip" "2 5" "$(nums "$out")"
run_probe --list --changed "$WORK/ch2" --shard 2 --of 2
expect_rc "a shard of a selection of one case, shard 2 of 2, exits 0" 0
expect_eq "a shard that keeps no case lists nothing" "" "$(nums "$out")"
printf '%s/a.sh\n%s/c.sh\n' "$fb" "$fb" >"$WORK/ch8"
run_probe --list --changed "$WORK/ch8" --shard 2 --of 2
expect_eq "the shard is counted after --changed" "2" "$(nums "$out")"
run_probe --list --shard 7 --of 7
expect_rc "an empty shard exits 0" 0
expect_in "an empty shard says so" "shard 7 of 7 keeps no case" "$err"
expect_eq "an empty shard lists nothing" "" "$out"

# -- the runs, on a made-up tree (the seam) --

before=$(cd "$seed" && find . -type f -exec cksum {} + |sort)

# verdict <name> <rc> <text> <case>...: runs the cases, one per line.
verdict() {
  local name=$1 want_rc=$2 text=$3
  shift 3
  { echo 'cases=('; printf '%s\n' "$@"; echo ')'; } >"$WORK/v.sh"
  penv=("TOOLING_PROBE_CASES=$WORK/v.sh" "TOOLING_PROBE_SEED=$seed")
  run_probe
  expect_rc "$name: exit" "$want_rc"
  expect_in "$name: verdict" "$text" "$out"
}
verdict "a case its suite catches" 0 "caught:   test-catch.sh (rc=1): caught case" \
  "'${fb}/target.sh@@test-catch.sh@@MODE=good@@MODE=bad@@caught case'"
expect_in "a caught run says every case was caught" "all 1 selected case(s) caught" "$out"
expect_in "a run names its case file" "cases from $WORK/v.sh" "$out"
expect_in "a run names its seed folder" "seeding each copy from $seed" "$out"
verdict "a case its suite misses" 1 "SURVIVED: test-miss.sh did not catch: missed case" \
  "'${fb}/target.sh@@test-miss.sh@@MODE=good@@MODE=bad@@missed case'"
expect_in "a missed run says how many were not caught" "1 of 1 selected case(s) NOT caught" "$out"
verdict "an anchor that is not there" 1 "ERROR:    ${fb}/target.sh: the anchor is stale, nothing was probed: absent anchor" \
  "'${fb}/target.sh@@test-catch.sh@@MODE=nowhere@@x@@absent anchor'"
verdict "an anchor that is there twice" 1 "ERROR:    bin/dup.txt: the anchor is stale, nothing was probed: doubled anchor" \
  "'bin/dup.txt@@test-catch.sh@@twice@@once@@doubled anchor'"
verdict "a file that the copy does not hold" 1 "ERROR:    ${fb}/unlisted.sh: the anchor is stale, nothing was probed: unlisted file" \
  "'${fb}/unlisted.sh@@test-catch.sh@@not on the list@@x@@unlisted file'"
verdict "a suite that fails its control run" 1 "ERROR:    test-badctl.sh fails on an UNCHANGED copy (rc=3), so the probe is invalid for: broken control" \
  "'${fb}/target.sh@@test-badctl.sh@@MODE=good@@MODE=bad@@broken control'"
# a control run is for the unchanged copy: a suite that the listed files do not
# satisfy is not caught by default.
verdict "a suite that is not in the copy" 1 "ERROR:    test-nosuch.sh fails on an UNCHANGED copy" \
  "'${fb}/target.sh@@test-nosuch.sh@@MODE=good@@MODE=bad@@no suite'"
MUTATION_PROBE_TIMEOUT=2 verdict "a suite that runs past MUTATION_PROBE_TIMEOUT" 1 "TIMEOUT:  test-slow.sh exceeded 2s: slow suite" \
  "'${fb}/target.sh@@test-slow.sh@@MODE=good@@MODE=bad@@slow suite'"
verdict "a caught case after a missed one" 1 "SURVIVED: test-miss.sh did not catch: missed first" \
  "'${fb}/target.sh@@test-miss.sh@@MODE=good@@MODE=bad@@missed first'" \
  "'${fb}/target.sh@@test-catch.sh@@MODE=good@@MODE=bad@@caught second'"
expect_in "a missed case does not stop the next one" "caught:   test-catch.sh (rc=1): caught second" "$out"
expect_in "a mixed run says how many were not caught" "1 of 2 selected case(s) NOT caught" "$out"
# the exit stays 1 for 256 failures (an exit status of 256 would read as 0).
many=()
n=0
while [ "$n" -lt 256 ]; do
  many+=("'${fb}/target.sh@@test-badctl.sh@@MODE=good@@MODE=bad@@broken $n'")
  n=$((n + 1))
done
verdict "256 cases that fail" 1 "256 of 256 selected case(s) NOT caught" "${many[@]}"
# the filter, --changed, --skip-suite and the shard choose what runs.
verdict "a run of two cases of two files" 0 "caught:   test-catch.sh (rc=1): first file" \
  "'${fb}/target.sh@@test-catch.sh@@MODE=good@@MODE=bad@@first file'" \
  "'bin/docs-check.py@@test-catchdoc.sh@@MODE=good@@MODE=bad@@second file'"
expect_in "a run of two cases runs the second" "caught:   test-catchdoc.sh (rc=1): second file" "$out"
run_probe docs-check.py
expect_rc "a filter on a file with a caught case exits 0" 0
expect_in "a filter runs the cases of that file" "caught:   test-catchdoc.sh (rc=1): second file" "$out"
expect_not_in "a filter leaves the other files' cases out" "first file" "$out"
printf '%s/target.sh\n' "$fb" >"$WORK/ch-target"
run_probe --changed "$WORK/ch-target"
expect_rc "--changed on a file with a caught case exits 0" 0
expect_in "--changed runs the case of the changed file" "caught:   test-catch.sh (rc=1): first file" "$out"
expect_not_in "--changed leaves the other cases out" "second file" "$out"
run_probe --changed "$WORK/one-path"
expect_rc "--changed on paths no case covers exits 0 in a run" 0
expect_in "--changed on paths no case covers says so on stdout in a run" "tooling-probe: no case covers the changed paths" "$out"
expect_not_in "--changed on paths no case covers runs nothing" "caught:" "$out"
run_probe --skip-suite test-catchdoc.sh
expect_rc "--skip-suite on one of two cases exits 0 in a run" 0
expect_in "--skip-suite says how many it dropped, on stdout in a run" "tooling-probe: --skip-suite dropped 1 case(s)" "$out"
expect_not_in "--skip-suite leaves the dropped case out of the run" "second file" "$out"
expect_in "--skip-suite leaves the other case in the run" "first file" "$out"
run_probe --skip-suite test-catchdoc.sh --skip-suite test-catch.sh
expect_rc "--skip-suite on every case exits 0" 0
expect_in "--skip-suite on every case says none is left" "no case is left to run" "$out"
expect_not_in "--skip-suite on every case runs nothing" "caught:" "$out"
run_probe --shard 2 --of 2
expect_rc "a shard of caught cases exits 0" 0
expect_in "a shard runs its own cases" "second file" "$out"
expect_not_in "a shard leaves the other shard's cases out" "first file" "$out"
run_probe --shard 3 --of 5
expect_rc "an empty shard exits 0 in a run" 0
expect_in "an empty shard says so on stdout in a run" "tooling-probe: shard 3 of 5 keeps no case" "$out"
expect_not_in "an empty shard runs nothing" "caught:" "$out"
run_probe no-such.sh
expect_rc "a filter that selects nothing exits 1 in a run" 1

# the seed is not changed, and a copy holds only what the list names.
after=$(cd "$seed" && find . -type f -exec cksum {} + |sort)
expect_eq "no run changes the seed folder" "$before" "$after"

# Graphviz: the case that needs dot is an error when dot is missing.
nodot=$WORK/nodot
mkdir -p "$nodot"
tools_ok=1
for tool in bash dirname mktemp rm mkdir cat tr tar python3 timeout gtimeout; do
  found=$(command -v "$tool") || continue
  case "$found" in /*) ln -s "$found" "$nodot/$tool" ;; esac
done
for tool in bash dirname mktemp rm mkdir cat tar python3; do
  [ -e "$nodot/$tool" ] || { fail "no $tool on this PATH for the Graphviz check"; tools_ok=0; }
done
[ -e "$nodot/timeout" ] || [ -e "$nodot/gtimeout" ] || { fail "no timeout on this PATH for the Graphviz check"; tools_ok=0; }
if [ "$tools_ok" = 1 ]; then
  { echo 'cases=('; echo "'bin/docs-check.py@@test-miss.sh@@MODE=good@@MODE=bad@@render records no digest'"; echo "'bin/docs-check.py@@test-miss.sh@@MODE=good@@MODE=bad@@another case'"; echo ')'; } >"$WORK/v.sh"
  penv=("TOOLING_PROBE_CASES=$WORK/v.sh" "TOOLING_PROBE_SEED=$seed" "PATH=$nodot")
  run_probe
  expect_rc "the render case without Graphviz exits 1" 1
  expect_in "the render case without Graphviz is an error that names dot" "ERROR:    bin/docs-check.py: Graphviz (dot) is not on PATH, so the suite skips this case and nothing was probed: render records no digest" "$out"
  expect_in "a case that does not need Graphviz still runs without it" "SURVIVED: test-miss.sh did not catch: another case" "$out"
  head -n 2 "$WORK/v.sh" >"$WORK/render.sh"
  echo ')' >>"$WORK/render.sh"
  penv=("TOOLING_PROBE_CASES=$WORK/render.sh" "TOOLING_PROBE_SEED=$seed" "PATH=$nodot")
  run_probe
  expect_rc "render alone without Graphviz fails" 1
  mkdir -p "$WORK/stubdot"
  printf '#!/bin/sh\nexit 0\n' >"$WORK/stubdot/dot"
  chmod +x "$WORK/stubdot/dot"
  penv=("TOOLING_PROBE_CASES=$WORK/v.sh" "TOOLING_PROBE_SEED=$seed" "PATH=$nodot:$WORK/stubdot")
  run_probe
  expect_in "the render case with dot on PATH runs" "SURVIVED: test-miss.sh did not catch: render records no digest" "$out"
fi

# A control suite removes a listed input before the next copy is seeded.
cp -R "$seed" "$WORK/broken-seed"
printf '#!/bin/bash\nrm -f "%s/bin/dup.txt"\n' "$WORK/broken-seed" >"$WORK/broken-seed/${fb}/test-miss.sh"
printf '%s\n' 'cases=(' "'${fb}/target.sh@@test-miss.sh@@MODE=good@@MODE=bad@@seed failure'" ')' >"$WORK/seed-failure.sh"
penv=("TOOLING_PROBE_CASES=$WORK/seed-failure.sh" "TOOLING_PROBE_SEED=$WORK/broken-seed")
run_probe
expect_rc "a failed case copy fails the probe" 1
expect_in "a failed case copy is reported" "cannot seed a copy" "$out"

# With no seed override, a made-up case reads a published repository file.
printf '%s\n' 'cases=(' "'bin/tooling-probe.sh@@no-such-suite.sh@@absent@@other@@default seed'" ')' >"$WORK/default.sh"
penv=("TOOLING_PROBE_CASES=$WORK/default.sh" "MUTATION_PROBE_TIMEOUT=1")
run_probe
expect_rc "the default seed can be copied" 1
expect_in "the default seed reaches its made-up suite" "UNCHANGED copy (rc=127)" "$out"

# setup errors of the seam.
penv=("TOOLING_PROBE_CASES=$WORK/no-such-cases.sh")
run_probe --list
expect_rc "a case file that is not there exits 2" 2
echo 'cases=()' >"$WORK/zero.sh"
penv=("TOOLING_PROBE_CASES=$WORK/zero.sh")
run_probe --list
expect_rc "a case file with no case exits 2" 2
penv=("TOOLING_PROBE_CASES=$WORK/cases.sh" "TOOLING_PROBE_SEED=$WORK/no-such-seed")
run_probe --list
expect_rc "a seed folder that is not there exits 2" 2
penv=("TOOLING_PROBE_CASES=$WORK/cases.sh" "TOOLING_PROBE_SEED=$WORK/empty-seed")
run_probe
expect_rc "a seed folder whose list names no file that exists exits 2" 2
mkdir -p "$WORK/no-list-seed"
penv=("TOOLING_PROBE_CASES=$WORK/cases.sh" "TOOLING_PROBE_SEED=$WORK/no-list-seed")
run_probe
expect_rc "a seed folder with no published list exits 2" 2

echo "$passes passed, $fails failed"
[ "$fails" -eq 0 ]
