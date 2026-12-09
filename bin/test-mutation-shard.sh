#!/usr/bin/env bash
# tests for the shard script (bin/mutation-shard.sh) and the summary script
# (bin/mutation-summary.py), which split the mutation gate into shards that
# run on many runners, then check that the shards together ran the whole list
# once, on one commit and one list, with every mutation caught.
#
# the shard script: the split of the real list for each N from 1 to its count
# of mutation lines (each line in exactly one shard, the same split on every
# call); the file the gate gets (exactly the shard's lines, in list order);
# the gate's verdicts mapped to the right list lines (each outcome word, both
# forms of caught, no verdict as not-run, lines that are no verdict ignored,
# a name that starts another); --full-suite passed through; other MUTATION_*
# variables passed through; the result file's fields; the exit codes.
#
# the summary script: a full, good set passes; a missing shard, a duplicate
# shard, a shard from another commit or another list, a mutation not caught,
# a shard that ended early (no end record, a wrong end count), a list line in
# no record or in two, a file of another N, a file that is not a result file,
# a wrong count of files and a --commit that differs each fail and are named;
# a count of shards larger than the list, and the other usage errors, exit 2.
#
# hermetic: every file is in one mktemp folder, and git reads none of the
# host's config. the shard script runs from a copy in a scratch git
# repository (so this suite needs no git state in the repository under
# test), and the gate is always a stub script: no model is called and there
# is no network.
# env: SHARD (default bin/mutation-shard.sh), SUMMARY (default
#      bin/mutation-summary.py) and LIST (default handoff/tests/mutations.txt)
#      are the files under test and the real list.

set -u
cd "$(dirname "$0")/.." || exit 1
ROOT=$PWD
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
for v in $(env |sed -n 's/^\(MUTATION_[A-Za-z0-9_]*\)=.*/\1/p'); do
  unset "$v"
done
unset AUTO_HANDOFF_MUTATIONS
SHARD="${SHARD:-bin/mutation-shard.sh}"
SUMMARY="${SUMMARY:-bin/mutation-summary.py}"
LIST="${LIST:-handoff/tests/mutations.txt}"
abs() { case $1 in /*) echo "$1" ;; *) echo "$ROOT/$1" ;; esac; }
SHARD=$(abs "$SHARD")
SUMMARY=$(abs "$SUMMARY")
LIST=$(abs "$LIST")
[ -f "$LIST" ] || { echo "FAIL: no list at $LIST"; exit 1; }
WORK=$(mktemp -d) || exit 1
trap 'rm -rf "$WORK"' EXIT
export GIT_CEILING_DIRECTORIES="$WORK"
fails=0
RC=0
WHY=
SENV=("SUITE=1")
STUBN=0
SD=
SETN=0
D=
LETTERS=abcdefg

# truth <name> <function> [args...]: passes when the function returns 0. a
# function that returns 1 sets WHY to say why.
truth() {
  local name=$1
  shift
  WHY=
  if "$@"; then
    echo "PASS: $name"
  else
    echo "FAIL: $name${WHY:+ ($WHY)}"
    fails=$((fails + 1))
  fi
}

# ---- the harness ----

# senv <gate> <list> [VAR=value...]: the environment of the next script run.
# an empty gate or list leaves that variable out.
senv() {
  local gate=$1 list=$2
  shift 2
  SENV=("SUITE=1")
  [ -n "$gate" ] && SENV+=("MUTATION_GATE=$gate")
  [ -n "$list" ] && SENV+=("AUTO_HANDOFF_MUTATIONS=$list")
  [ "$#" -gt 0 ] && SENV+=("$@")
  return 0
}
# srun <script> <args...>: runs the script under bash from the scratch folder,
# with the environment senv set; stdout in $WORK/out, stderr in $WORK/err,
# status in RC.
srun() {
  local script=$1
  shift
  (cd "$WORK" && env "${SENV[@]}" bash "$script" "$@") >"$WORK/out" 2>"$WORK/err"
  RC=$?
}
# sumrun <args...>: runs the summary script; the output (both streams, with
# the scratch folder's path shortened) in $WORK/sout.s, status in RC.
sumrun() {
  python3 -I "$SUMMARY" "$@" >"$WORK/sout" 2>&1
  RC=$?
  sed "s|$WORK|W|g" "$WORK/sout" >"$WORK/sout.s"
}
shaof() {
  python3 -I -c 'import hashlib, sys
print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest())' "$1"
}
# newstub: a fresh stub gate in a folder of its own, $SD/gate. it records
# what it was given (args, input, env), prints a verdict for each mutation
# named in $SD/plan (name, tab, the whole verdict line) and for every one if
# $SD/allcaught exists, with other lines among them that are no verdict, and
# exits with the number in $SD/exit.
newstub() {
  STUBN=$((STUBN + 1))
  SD=$WORK/stub$STUBN
  mkdir -p "$SD"
  cp "$WORK/stub-source" "$SD/gate"
  chmod +x "$SD/gate"
  : >"$SD/plan"
  echo 0 >"$SD/exit"
}
cat >"$WORK/stub-source" <<'STUB'
#!/usr/bin/env bash
d=$(cd "$(dirname "$0")" && pwd)
printf '%s\n' "$#" "$@" >"$d/args"
cp "$AUTO_HANDOFF_MUTATIONS" "$d/input"
env |grep '^MUTATION_' |sort >"$d/env"
echo "control: ok, this line is no verdict"
count=0
while IFS= read -r line || [ -n "$line" ]; do
  [ -n "$line" ] || continue
  count=$((count + 1))
  name=${line%%|*}
  case $name in "[first of "*"] "*) name=${name#*\] } ;; esac
  echo "starting $name"
  if [ -e "$d/allcaught" ]; then
    echo "caught    $name"
  else
    awk -F '\t' -v n="$name" '$1 == n { print $2; exit }' "$d/plan"
  fi
  echo "progress: $count done, nothing caught yet"
done <"$AUTO_HANDOFF_MUTATIONS"
echo "wall: 3 s; copies at once: 1; full-suite runs: 0 (timings: none)"
echo "mutations: $count; not caught by their own test: 0 (work dir: none)"
exit "$(cat "$d/exit")"
STUB
# verdict <word> <rest>: a verdict line as the gate prints it
verdict() { printf '%-10s%s' "$1" "$2"; }
# records <result file>: the mutation records, as "line number, tab, outcome"
records() { awk -F '\t' '$1 == "mutation" { print $2 "\t" $3 }' "$1"; }
# shard_lines <list> <assignment> <shard>: the shard's lines of the list
shard_lines() {
  awk -F '\t' -v s="$3" \
    'NR == FNR { if ($2 == s) w[$1] = 1; next } (FNR in w)' "$2" "$1"
}
# shard_want <want file> <assignment> <shard>: the want rows of the shard
shard_want() {
  awk -F '\t' -v s="$3" \
    'NR == FNR { if ($2 == s) w[$1] = 1; next } ($1 in w)' "$2" "$1"
}
# asgn <list> <n>: the assignment of the real script, in $WORK/asg
asgn() {
  senv "" "$1"
  srun "$SHARD" --assignment --of "$2"
  cp "$WORK/out" "$WORK/asg"
  if [ "$RC" -ne 0 ]; then
    WHY="--assignment --of $2 exit $RC: $(head -c 200 "$WORK/err" |tr '\n' '|')"
    return 1
  fi
  [ -s "$WORK/asg" ] || { WHY="--assignment --of $2 printed nothing"; return 1; }
}
need() { # need <file> : the file exists
  [ -f "$1" ] || { WHY="no file ${1#"$WORK"/}"; return 1; }
}

# ---- the scratch repository the shard script runs in ----

# the list of the summary tests: ten blank lines, then 14 mutation lines with
# two blank lines among them, so a list line number differs from an index and
# from every shard number
SL=$WORK/summary-list.txt
SLN=()
SNAMES=(x alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi)
{
  i=0
  while [ "$i" -lt 10 ]; do echo; i=$((i + 1)); done
  i=1
  ln=10
  while [ "$i" -le 14 ]; do
    if [ "$i" -eq 4 ] || [ "$i" -eq 10 ]; then echo; ln=$((ln + 1)); fi
    ln=$((ln + 1))
    SLN[i]=$ln
    echo "${SNAMES[$i]}|a suite > a case|s/a\\|b/c/"
    i=$((i + 1))
  done
} >"$SL"
REPO=$WORK/repo
mkdir -p "$REPO/bin" "$REPO/handoff/tests"
cp "$SHARD" "$REPO/bin/mutation-shard.sh" 2>/dev/null
cp "$SUMMARY" "$REPO/bin/mutation-summary.py" 2>/dev/null
cp "$WORK/stub-source" "$REPO/bin/test-auto-handoff-mutations.sh"
chmod +x "$REPO/bin/test-auto-handoff-mutations.sh"
cp "$SL" "$REPO/handoff/tests/mutations.txt"
git init -q "$REPO" 2>/dev/null
git -C "$REPO" add bin handoff >/dev/null 2>&1
git -C "$REPO" -c user.name=suite -c user.email=suite@example.invalid \
  commit -q -m scratch >/dev/null 2>&1
HEAD_SHA=$(git -C "$REPO" rev-parse HEAD 2>/dev/null)
# the default gate (the copy of the stub in the scratch repository) records
# in its own folder, and catches everything
: >"$REPO/bin/allcaught"
echo 0 >"$REPO/bin/exit"
: >"$REPO/bin/plan"
RSHARD=$REPO/bin/mutation-shard.sh
RSUMMARY=$REPO/bin/mutation-summary.py
SLSHA=$(shaof "$SL")
REALSHA=$(shaof "$LIST")
REALCOUNT=$(grep -c -v '^[[:space:]]*$' "$LIST")
CA=0123456789abcdef0123456789abcdef01234567
CB=89abcdef0123456789abcdef0123456789abcdef
mkdir -p "$WORK/res"

# ---- the list of the stub tests (S9) ----
# blank lines among the mutation lines; one name with a leading marker; names
# that start other names; the gate's verdict formats; one mutation the stub
# prints no verdict for. S9.want holds "line number, tab, outcome".
S9=$WORK/stub-list.txt
: >"$S9"
: >"$S9.want"
: >"$S9.plan"
LN=0
blank() { LN=$((LN + 1)); echo >>"$S9"; }
# addm <name> <outcome> <verdict line or ""> [marker]
addm() {
  LN=$((LN + 1))
  printf '%s%s|a suite > a case|s/a\\|b/c|d/\n' "${4:-}" "$1" >>"$S9"
  printf '%s\t%s\n' "$LN" "$2" >>"$S9.want"
  [ -n "$3" ] && printf '%s\t%s\n' "$1" "$3" >>"$S9.plan"
  return 0
}
TIMEOUT_NOTE=$(printf '(by a timeout: re-run \140claude plugin test /x/m3\140 alone to be sure)')
blank
addm alpha caught "$(verdict caught alpha)"
addm beta caught "$(verdict caught "beta $TIMEOUT_NOTE")" "[first of 2] "
blank
addm gamma survived "$(verdict SURVIVED 'gamma: the suite stayed green')"
addm delta ended "$(verdict ENDED 'delta: ended by a limit')"
blank
blank
addm epsilon broken "$(verdict BROKEN 'epsilon: the unmutated copy fails')"
addm zeta timeout "$(verdict TIMEOUT 'zeta: caught only by a timeout; see /x/m1.out')"
addm eta missed "$(verdict MISSED 'eta: no test file names this module')"
addm theta error "$(verdict ERROR 'theta: the mutation did not apply (pattern drifted from the source)')"
addm "no size limit" survived "$(verdict SURVIVED 'no size limit: the suite stayed green')"
addm "no size limit 2" caught "$(verdict caught 'no size limit 2')"
addm "iota" not-run ""
addm "iota 2" caught "$(verdict caught 'iota 2')"
addm "edge 2" caught "$(verdict caught "edge 2 $TIMEOUT_NOTE")"
addm "edge" error "$(verdict ERROR 'edge: the mutation did not apply')"
blank
S9COUNT=$(grep -c -v '^[[:space:]]*$' "$S9")
S9SHA=$(shaof "$S9")

# ---- result-file fixtures for the summary tests ----

# mkres <out> <shard> <of> <mode> <commit> <sha> <"line outcome">...
mkres() {
  local out=$1 s=$2 n=$3 mode=$4 commit=$5 sha=$6 cnt=0 r
  shift 6
  {
    printf 'format\tauto-handoff-mutation-shard 1\n'
    printf 'shard\t%s\nof\t%s\nmode\t%s\n' "$s" "$n" "$mode"
    printf 'commit\t%s\nlist-sha256\t%s\n' "$commit" "$sha"
    for r in "$@"; do
      printf 'mutation\t%s\t%s\n' "${r%% *}" "${r#* }"
      cnt=$((cnt + 1))
    done
    printf 'end\t%s\n' "$cnt"
  } >"$out"
}
# fresh: a new folder in D with the good set: shards 1..7 of 7 over the
# summary list, shard s holding the mutation lines of index s and s+7, in
# files part-a to part-g.
fresh() {
  local s
  SETN=$((SETN + 1))
  D=$WORK/set$SETN
  mkdir -p "$D"
  for s in 1 2 3 4 5 6 7; do
    mkres "$(part "$s")" "$s" 7 everyday "$CA" "$SLSHA" \
      "${SLN[$s]} caught" "${SLN[$((s + 7))]} caught"
  done
}
part() { echo "$D/part-${LETTERS:$(($1 - 1)):1}.tsv"; }
# setout <file> <line number> <outcome>
setout() {
  awk -F '\t' -v OFS='\t' -v l="$2" -v o="$3" \
    '$1 == "mutation" && $2 == l { $3 = o } { print }' "$1" >"$1.new"
  mv "$1.new" "$1"
}
# setfield <file> <field> <value>
setfield() {
  awk -F '\t' -v OFS='\t' -v k="$2" -v v="$3" \
    '$1 == k { $2 = v } { print }' "$1" >"$1.new"
  mv "$1.new" "$1"
}

# tok <token>: a line of the summary's output holds the token as a word
tok() {
  grep -Eq "(^|[^0-9A-Za-z])$1([^0-9A-Za-z]|\$)" "$WORK/sout.s"
}
# named <group>...: each group, alternatives split at "|", has an alternative
# that the output holds: "t:3" the word 3, "f:part-c" the text part-c.
named() {
  local g alt hit
  local -a alts
  for g in "$@"; do
    hit=0
    IFS='|' read -r -a alts <<<"$g"
    for alt in "${alts[@]}"; do
      case $alt in
        t:*) tok "${alt#t:}" && hit=1 ;;
        f:*) grep -qiF -- "${alt#f:}" "$WORK/sout.s" && hit=1 ;;
      esac
    done
    if [ "$hit" -ne 1 ]; then
      WHY="the output does not name $g: $(head -c 300 "$WORK/sout.s" |tr '\n' '|')"
      return 1
    fi
  done
}
# fails_naming <group>...: the run exited 1 and the output names each group
fails_naming() {
  if [ "$RC" -ne 1 ]; then
    WHY="exit $RC, want 1: $(head -c 300 "$WORK/sout.s" |tr '\n' '|')"
    return 1
  fi
  named "$@"
}
# passes: the run exited 0
passes() {
  [ "$RC" -eq 0 ] && return 0
  WHY="exit $RC, want 0: $(head -c 300 "$WORK/sout.s" |tr '\n' '|')"
  return 1
}
# exits <want>: the run exited with the status
exits() {
  [ "$RC" -eq "$1" ] && return 0
  WHY="exit $RC, want $1: $(head -c 300 "$WORK/sout.s" |tr '\n' '|')"
  return 1
}
# line_with <line number> <name> <outcome>: one output line holds all three
line_with() {
  if grep -E "(^|[^0-9A-Za-z])$1([^0-9A-Za-z]|\$)" "$WORK/sout.s" \
    |grep -iF -- "$2" |grep -qiF -- "$3"; then
    return 0
  fi
  WHY="no line holds $1, $2 and $3: $(head -c 300 "$WORK/sout.s" |tr '\n' '|')"
  return 1
}

# ---- controls: they pass on any script, and show the harness works ----

t_control_list() {
  [ "$REALCOUNT" -ge 1 ] || { WHY="the real list has no mutation line"; return 1; }
  [ "$(wc -l <"$LIST")" -ge "$REALCOUNT" ]
}
t_control_repo() {
  case $HEAD_SHA in
    *[!0-9a-f]*|'') WHY="the scratch repository's HEAD is '$HEAD_SHA'"; return 1 ;;
  esac
  [ "${#HEAD_SHA}" -eq 40 ]
}
t_control_sha() {
  [ "${#SLSHA}" -eq 64 ] && [ "${#REALSHA}" -eq 64 ] && [ "$SLSHA" != "$S9SHA" ]
}
t_control_stub() {
  local n want got
  newstub
  cp "$S9.plan" "$SD/plan"
  got=$(AUTO_HANDOFF_MUTATIONS=$S9 "$SD/gate" |
    grep -c -E '^(caught|SURVIVED|ENDED|BROKEN|TIMEOUT|MISSED|ERROR) ')
  want=$(wc -l <"$S9.plan" |tr -d ' ')
  [ "$got" -eq "$want" ] || { WHY="the stub printed $got verdicts, want $want"; return 1; }
  [ "$want" -eq $((S9COUNT - 1)) ] || { WHY="$want planned verdicts"; return 1; }
  n=$(AUTO_HANDOFF_MUTATIONS=$S9 "$SD/gate" |grep -c '^starting ')
  [ "$n" -eq "$S9COUNT" ] || { WHY="the stub started $n mutations"; return 1; }
  cmp -s "$S9" "$SD/input" || { WHY="the stub's input is not the list"; return 1; }
}
t_control_fixture() {
  fresh
  [ "$(cat "$D"/part-?.tsv |grep -c '^mutation')" -eq 14 ] || return 1
  [ "$(awk -F '\t' '$1 == "mutation" { print $2 }' "$D"/part-?.tsv |sort -u |wc -l \
    |tr -d ' ')" -eq 14 ]
}
truth "control: the real list is read" t_control_list
truth "control: the scratch repository has a commit" t_control_repo
truth "control: the digests are 64 hex digits and differ per list" t_control_sha
truth "control: the stub gate prints the verdicts and other lines" t_control_stub
truth "control: the fixture set holds each of the 14 lines once" t_control_fixture

# ---- 7: the partition, on the real list ----

t_partition() {
  local n=1
  rm -rf "$WORK/asg7"
  mkdir -p "$WORK/asg7"
  while [ "$n" -le "$REALCOUNT" ]; do
    if ! AUTO_HANDOFF_MUTATIONS=$LIST bash "$SHARD" --assignment --of "$n" \
      >"$WORK/asg7/$n" 2>"$WORK/asg7/err"; then
      WHY="--assignment --of $n failed: $(head -c 200 "$WORK/asg7/err" |tr '\n' '|')"
      return 1
    fi
    n=$((n + 1))
  done
  python3 -I - "$LIST" "$WORK/asg7" "$REALCOUNT" <<'PY' >"$WORK/asg7.verdict"
import sys
lst, d, count = sys.argv[1], sys.argv[2], int(sys.argv[3])
data = open(lst, "rb").read().split(b"\n")
if data[-1] == b"":
    data = data[:-1]
want = [i for i, l in enumerate(data, 1) if l.strip()]
if len(want) != count:
    print("the list has %d mutation lines, the count was %d" % (len(want), count))
    sys.exit(0)
for n in range(1, count + 1):
    raw = open("%s/%d" % (d, n), "rb").read()
    lines = raw.split(b"\n")
    if lines[-1] != b"":
        print("N=%d: the output does not end in a line break" % n)
        sys.exit(0)
    lines = lines[:-1]
    if len(lines) != count:
        print("N=%d: %d lines, want %d" % (n, len(lines), count))
        sys.exit(0)
    got = []
    held = set()
    for k, l in enumerate(lines):
        f = l.split(b"\t")
        if len(f) != 2 or not f[0].isdigit() or not f[1].isdigit():
            print("N=%d: not 'line number, tab, shard': %r" % (n, l))
            sys.exit(0)
        if not 1 <= int(f[1]) <= n:
            print("N=%d: shard %s is not in 1..%d" % (n, f[1].decode(), n))
            sys.exit(0)
        if f[0] != str(int(f[0])).encode() or f[1] != str(int(f[1])).encode():
            print("N=%d: a number with a leading zero: %r" % (n, l))
            sys.exit(0)
        if int(f[1]) != k % n + 1:
            print("N=%d: wrong round-robin shard at index %d" % (n, k + 1))
            sys.exit(0)
        held.add(int(f[1]))
        got.append(int(f[0]))
    if held != set(range(1, n + 1)):
        print("N=%d: empty shard" % n)
        sys.exit(0)
    if got != want:
        print("N=%d: the list line numbers are not the list's, in order" % n)
        sys.exit(0)
print("ok")
PY
  if [ "$(cat "$WORK/asg7.verdict")" != ok ]; then
    WHY=$(head -c 300 "$WORK/asg7.verdict")
    return 1
  fi
}
truth "partition: for each N from 1 to $REALCOUNT, one line per mutation line, \
its list line number, a shard in 1..N" t_partition

# ---- 8: the same split twice ----

t_same_split() {
  local n
  for n in 1 7 "$REALCOUNT"; do
    asgn "$LIST" "$n" || return 1
    cp "$WORK/asg" "$WORK/asg.a"
    asgn "$LIST" "$n" || return 1
    cmp -s "$WORK/asg" "$WORK/asg.a" || { WHY="N=$n differs between calls"; return 1; }
  done
  asgn "$S9" 3 || return 1
  cp "$WORK/asg" "$WORK/asg.a"
  asgn "$S9" 3 || return 1
  cmp -s "$WORK/asg" "$WORK/asg.a" || { WHY="the stub list differs between calls"; return 1; }
  [ "$(wc -l <"$WORK/asg" |tr -d ' ')" -eq "$S9COUNT" ] || {
    WHY="the stub list's assignment has the wrong count"
    return 1
  }
}
truth "the same list and N print the same assignment" t_same_split

t_assign_list_lines() {
  asgn "$S9" 4 || return 1
  cut -f1 "$WORK/asg" >"$WORK/asg.lines"
  cut -f1 "$S9.want" |cmp -s - "$WORK/asg.lines" || {
    WHY="list line numbers: $(tr '\n' ' ' <"$WORK/asg.lines")"
    return 1
  }
}
truth "assignment: the list line numbers skip the blank lines" t_assign_list_lines

t_assign_default_list() {
  senv "" ""
  srun "$RSHARD" --assignment --of 3
  [ "$RC" -eq 0 ] || { WHY="exit $RC"; return 1; }
  [ -s "$WORK/out" ] || { WHY="no output"; return 1; }
  cp "$WORK/out" "$WORK/asg.a"
  asgn "$SL" 3 || return 1
  cmp -s "$WORK/asg" "$WORK/asg.a" || { WHY="not the list of the script's repository"; return 1; }
}
truth "assignment: the default list is the script's repository's list, \
from any folder" t_assign_default_list

t_assign_no_git() {
  mkdir -p "$WORK/nogit/bin"
  cp "$SHARD" "$WORK/nogit/bin/mutation-shard.sh" 2>/dev/null
  senv "" "$SL"
  srun "$WORK/nogit/bin/mutation-shard.sh" --assignment --of 2
  [ "$RC" -eq 0 ] && [ -s "$WORK/out" ]
}
truth "assignment: needs no git repository" t_assign_no_git

# ---- 6: N larger than the list ----

t_n_too_large() {
  local c=$1
  asgn "$SL" "$c" || return 1
  senv "" "$SL"
  srun "$SHARD" --assignment --of $((c + 1))
  [ "$RC" -eq 2 ] || { WHY="--assignment: exit $RC, want 2"; return 1; }
  [ ! -s "$WORK/out" ] || { WHY="--assignment printed on exit 2"; return 1; }
  newstub
  senv "$SD/gate" "$SL"
  rm -f "$WORK/res/big.tsv"
  srun "$RSHARD" --shard 1 --of $((c + 1)) --out "$WORK/res/big.tsv"
  [ "$RC" -eq 2 ] || { WHY="run: exit $RC, want 2"; return 1; }
  [ ! -e "$WORK/res/big.tsv" ] || { WHY="a result file was written"; return 1; }
  [ ! -e "$SD/args" ] || { WHY="the gate ran"; return 1; }
  rm -f "$WORK/res/big.tsv"
  srun "$RSHARD" --shard $((c + 1)) --of $((c + 1)) --out "$WORK/res/big.tsv"
  [ "$RC" -eq 2 ] || { WHY="run, shard N+1: exit $RC, want 2"; return 1; }
  [ ! -e "$WORK/res/big.tsv" ] || { WHY="a result file was written"; return 1; }
}
truth "N larger than the list: the shard script exits 2 (assignment and run), \
and N equal to the count works" t_n_too_large 14
t_n_too_large_real() {
  asgn "$LIST" "$REALCOUNT" || return 1
  senv "" "$LIST"
  srun "$SHARD" --assignment --of $((REALCOUNT + 1))
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2"; return 1; }
  [ ! -s "$WORK/out" ] || { WHY="it printed on exit 2"; return 1; }
}
truth "N larger than the real list: the assignment exits 2, and N equal to \
its count works" t_n_too_large_real

t_n_boundary_run() {
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$SL"
  rm -f "$WORK/res/last.tsv"
  srun "$RSHARD" --shard 14 --of 14 --out "$WORK/res/last.tsv"
  [ "$RC" -eq 0 ] || { WHY="exit $RC"; return 1; }
  need "$WORK/res/last.tsv" || return 1
  [ "$(records "$WORK/res/last.tsv" |wc -l |tr -d ' ')" -eq 1 ]
}
truth "N equal to the list's count: shard 14 of 14 runs one mutation" t_n_boundary_run

# ---- 9, 10: the stub gate's verdicts, and the file the gate gets ----

t_verdicts() {
  local n=$1 s res
  asgn "$S9" "$n" || return 1
  for s in $(seq 1 "$n"); do
    res=$WORK/res/v$n-$s.tsv
    rm -f "$res"
    newstub
    cp "$S9.plan" "$SD/plan"
    echo 1 >"$SD/exit"
    senv "$SD/gate" "$S9"
    srun "$RSHARD" --shard "$s" --of "$n" --out "$res"
    need "$res" || return 1
    records "$res" >"$WORK/got"
    shard_want "$S9.want" "$WORK/asg" "$s" >"$WORK/exp"
    [ -s "$WORK/exp" ] || { WHY="shard $s of $n holds no line"; return 1; }
    cmp -s "$WORK/got" "$WORK/exp" || {
      WHY="shard $s of $n: got $(tr '\t\n' ': ' <"$WORK/got"), want $(tr '\t\n' ': ' <"$WORK/exp")"
      return 1
    }
    shard_lines "$S9" "$WORK/asg" "$s" >"$WORK/exp"
    cmp -s "$WORK/exp" "$SD/input" || {
      WHY="shard $s of $n: the gate's file is not the shard's lines"
      return 1
    }
  done
}
truth "verdicts: every outcome at the right list line, one shard of one" t_verdicts 1
truth "verdicts: every outcome at the right list line, three shards" t_verdicts 3
truth "verdicts: every outcome at the right list line, ten shards" t_verdicts 10
truth "the gate's file holds exactly the shard's lines, byte for byte, for \
each of 5 shards of the stub list" t_verdicts 5

t_gate_input_real() {
  local n=7 s res
  asgn "$LIST" "$n" || return 1
  cp "$LIST" "$WORK/list.before"
  awk -F '\t' '{ print $1 "\tcaught" }' "$WORK/asg" >"$WORK/allwant"
  for s in $(seq 1 "$n"); do
    res=$WORK/res/real$s.tsv
    rm -f "$res"
    newstub
    : >"$SD/allcaught"
    senv "$SD/gate" "$LIST"
    srun "$RSHARD" --shard "$s" --of "$n" --out "$res"
    need "$res" || return 1
    [ "$RC" -eq 0 ] || { WHY="shard $s: exit $RC"; return 1; }
    shard_lines "$LIST" "$WORK/asg" "$s" >"$WORK/exp"
    [ -s "$WORK/exp" ] || { WHY="shard $s holds no line"; return 1; }
    cmp -s "$WORK/exp" "$SD/input" || {
      WHY="shard $s of $n: the gate's file is not the shard's lines"
      return 1
    }
    shard_want "$WORK/allwant" "$WORK/asg" "$s" >"$WORK/exp"
    records "$res" |cmp -s - "$WORK/exp" || { WHY="shard $s: the records differ"; return 1; }
  done
  cmp -s "$LIST" "$WORK/list.before" || { WHY="the list changed"; return 1; }
}
truth "the real list, 7 shards: the gate's file is the shard's lines, the \
records are the shard's lines, the list is untouched" t_gate_input_real

# ---- 11: --full-suite ----

t_full_suite() {
  local res=$WORK/res/mode.tsv
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$S9"
  rm -f "$res"
  srun "$RSHARD" --shard 1 --of 1 --out "$res"
  need "$res" || return 1
  [ "$(tr '\n' ' ' <"$SD/args")" = "0 " ] || {
    WHY="everyday: the gate got arguments: $(tr '\n' ' ' <"$SD/args")"
    return 1
  }
  [ "$(awk -F '\t' '$1 == "mode" { print $2 }' "$res")" = everyday ] || {
    WHY="everyday: the mode is not everyday"
    return 1
  }
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$S9"
  rm -f "$res"
  srun "$RSHARD" --shard 1 --of 1 --full-suite --out "$res"
  need "$res" || return 1
  [ "$(tr '\n' ' ' <"$SD/args")" = "1 --full-suite " ] || {
    WHY="--full-suite: the gate got: $(tr '\n' ' ' <"$SD/args")"
    return 1
  }
  [ "$(awk -F '\t' '$1 == "mode" { print $2 }' "$res")" = full-suite ] || {
    WHY="--full-suite: the mode is not full-suite"
    return 1
  }
}
truth "--full-suite reaches the gate only when given, and sets the mode" t_full_suite

# ---- 15: other MUTATION_* variables ----

t_env_passthrough() {
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$S9" MUTATION_JOBS=3 "MUTATION_NOTE=a  b=c" MUTATION_EMPTY=
  rm -f "$WORK/res/env.tsv"
  srun "$RSHARD" --shard 1 --of 1 --out "$WORK/res/env.tsv"
  need "$WORK/res/env.tsv" || return 1
  grep -qFx 'MUTATION_JOBS=3' "$SD/env" || { WHY="MUTATION_JOBS lost"; return 1; }
  grep -qFx 'MUTATION_NOTE=a  b=c' "$SD/env" || { WHY="MUTATION_NOTE changed"; return 1; }
  grep -qFx 'MUTATION_EMPTY=' "$SD/env" || { WHY="MUTATION_EMPTY lost"; return 1; }
}
truth "another MUTATION_* variable reaches the gate unchanged" t_env_passthrough

# ---- 12: the result file's fields ----

t_fields() {
  local s n=3 res mode
  asgn "$S9" "$n" || return 1
  for mode in everyday full-suite; do
    for s in 1 2 3; do
      res=$WORK/res/f$mode$s.tsv
      rm -f "$res"
      newstub
      cp "$S9.plan" "$SD/plan"
      senv "$SD/gate" "$S9"
      if [ "$mode" = full-suite ]; then
        srun "$RSHARD" --shard "$s" --of "$n" --full-suite --out "$res"
      else
        srun "$RSHARD" --shard "$s" --of "$n" --out "$res"
      fi
      need "$res" || return 1
      shard_want "$S9.want" "$WORK/asg" "$s" >"$WORK/exp.rec"
      {
        printf 'format\tauto-handoff-mutation-shard 1\n'
        printf 'shard\t%s\nof\t%s\nmode\t%s\n' "$s" "$n" "$mode"
        printf 'commit\t%s\nlist-sha256\t%s\n' "$HEAD_SHA" "$S9SHA"
        awk -F '\t' '{ print "mutation\t" $1 "\t" $2 }' "$WORK/exp.rec"
        printf 'end\t%s\n' "$(wc -l <"$WORK/exp.rec" |tr -d ' ')"
      } >"$WORK/exp.file"
      cmp -s "$WORK/exp.file" "$res" || {
        WHY="$mode shard $s: $(diff "$WORK/exp.file" "$res" |head -c 300 |tr '\n' '|')"
        return 1
      }
    done
  done
}
truth "the result file: format, shard, of, mode, commit, list-sha256, the \
records, end; the commit is the script's repository's HEAD" t_fields

t_fields_default() {
  # no environment: the default list and the default gate of the repository
  local res=$WORK/res/default.tsv
  rm -f "$res"
  senv "" ""
  srun "$RSHARD" --shard 2 --of 2 --out "$res"
  [ "$RC" -eq 0 ] || { WHY="exit $RC: $(head -c 200 "$WORK/err" |tr '\n' '|')"; return 1; }
  need "$res" || return 1
  [ "$(awk -F '\t' '$1 == "list-sha256" { print $2 }' "$res")" = "$SLSHA" ] || {
    WHY="the digest is not the repository's list's"
    return 1
  }
  [ "$(records "$res" |wc -l |tr -d ' ')" -ge 1 ] || { WHY="no record"; return 1; }
  records "$res" |awk -F '\t' '$2 != "caught" { bad = 1 } END { exit bad }' || {
    WHY="the default gate (a stub that catches all) was not used"
    return 1
  }
  asgn "$SL" 2 || return 1
  shard_lines "$SL" "$WORK/asg" 2 >"$WORK/exp"
  [ -s "$WORK/exp" ] || { WHY="shard 2 holds no line"; return 1; }
  cmp -s "$WORK/exp" "$REPO/bin/input" || { WHY="the default gate got other lines"; return 1; }
}
truth "the default list and the default gate are the script's repository's, \
run from another folder" t_fields_default

# ---- 13: the exit codes of the shard script ----

t_exit_run() {
  # t_exit_run <want exit> <gate exit> <plan: all|none|some> <mutation outcome>
  local want=$1 gx=$2 plan=$3 res=$WORK/res/x.tsv
  rm -f "$res"
  newstub
  echo "$gx" >"$SD/exit"
  case $plan in
    all) : >"$SD/allcaught" ;;
    some) cp "$S9.plan" "$SD/plan" ;;
  esac
  senv "$SD/gate" "$S9"
  srun "$RSHARD" --shard 1 --of 1 --out "$res"
  [ "$RC" -eq "$want" ] || { WHY="exit $RC, want $want"; return 1; }
  need "$res" || return 1
  [ "$(tail -n 1 "$res" |cut -f1)" = end ] || { WHY="the file has no end record"; return 1; }
}
truth "exit 0 when every mutation of the shard is caught" t_exit_run 0 0 all
truth "exit 1 when a mutation is not caught (gate exit 1), file written" \
  t_exit_run 1 1 some
truth "exit 1 when the gate exits 0 but prints no verdict for a mutation" \
  t_exit_run 1 0 some
truth "exit 1 when the gate exits 2 and prints no verdict, file written" \
  t_exit_run 1 2 none
truth "exit 1 when the gate exits 3 and prints no verdict, file written" \
  t_exit_run 1 3 none
truth "exit 1 when the gate exits 2, though every verdict is caught" \
  t_exit_run 1 2 all

t_exit_one_missing() {
  local res=$WORK/res/one.tsv
  rm -f "$res"
  newstub
  awk -F '|' 'NF && $1 != "alpha" { printf "%s\tcaught    %s\n", $1, $1 }' "$SL" \
    >"$SD/plan"
  senv "$SD/gate" "$SL"
  srun "$RSHARD" --shard 1 --of 1 --out "$res"
  [ "$RC" -eq 1 ] || { WHY="exit $RC, want 1"; return 1; }
  need "$res" || return 1
  [ "$(records "$res" |grep -c 'caught$')" -eq 13 ] || { WHY="not 13 caught"; return 1; }
  [ "$(records "$res" |grep -c -x "$(printf '%s\tnot-run' "${SLN[1]}")")" -eq 1 ] || {
    WHY="the mutation without a verdict is not not-run"
    return 1
  }
}
truth "exit 1 when only one mutation has no verdict, and it is the one \
not-run" t_exit_one_missing

t_gate_failed_records() {
  local gx=$1 res=$WORK/res/gf.tsv
  rm -f "$res"
  newstub
  echo "$gx" >"$SD/exit"
  senv "$SD/gate" "$S9"
  srun "$RSHARD" --shard 1 --of 1 --out "$res"
  [ "$RC" -eq 1 ] || { WHY="exit $RC, want 1"; return 1; }
  need "$res" || return 1
  [ "$(records "$res" |wc -l |tr -d ' ')" -eq "$S9COUNT" ] || {
    WHY="not one record for each mutation"
    return 1
  }
  [ "$(records "$res" |cut -f2 |sort -u)" = not-run ] || { WHY="not every record is not-run"; return 1; }
  [ "$(tail -n 1 "$res")" = "$(printf 'end\t%s' "$S9COUNT")" ] || {
    WHY="the end record is $(tail -n 1 "$res")"
    return 1
  }
}
truth "gate exit 2: every mutation is not-run, the end count is right" \
  t_gate_failed_records 2
truth "gate exit 3: every mutation is not-run, the end count is right" \
  t_gate_failed_records 3

# twin: a valid run of the shard script exits 0 and writes a result file, so a
# case of exit 2 cannot pass on a script that always exits 2
twin_run() {
  local res=$WORK/res/twin.tsv
  rm -f "$res"
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$SL"
  srun "$RSHARD" --shard 1 --of 3 --out "$res"
  [ "$RC" -eq 0 ] && [ -f "$res" ] && return 0
  WHY="the valid twin run: exit $RC: $(head -c 200 "$WORK/err" |tr '\n' '|')"
  return 1
}
# a usage error: exit 2, no result file, the gate not run
t_usage() {
  # t_usage <list: sl|none|missing> <args...>
  local kind=$1 res=$WORK/res/u.tsv
  shift
  twin_run || return 1
  rm -f "$res"
  newstub
  : >"$SD/allcaught"
  case $kind in
    sl) senv "$SD/gate" "$SL" ;;
    missing) senv "$SD/gate" "$WORK/no-such-list.txt" ;;
  esac
  srun "$RSHARD" "$@" --out "$res"
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2: $(head -c 200 "$WORK/err" |tr '\n' '|')"; return 1; }
  [ ! -e "$res" ] || { WHY="a result file was written"; return 1; }
  [ ! -e "$SD/args" ] || { WHY="the gate ran"; return 1; }
}
truth "usage: i = 0 exits 2, no result file" t_usage sl --shard 0 --of 3
truth "usage: i > N exits 2" t_usage sl --shard 4 --of 3
truth "usage: N = 0 exits 2" t_usage sl --shard 1 --of 0
truth "usage: N not a number exits 2" t_usage sl --shard 1 --of three
truth "usage: N with a fraction exits 2" t_usage sl --shard 1 --of 2.5
truth "usage: N negative exits 2" t_usage sl --shard 1 --of -3
truth "usage: i not a number exits 2" t_usage sl --shard one --of 3
truth "usage: i negative exits 2" t_usage sl --shard -1 --of 3
truth "usage: no --shard exits 2" t_usage sl --of 3
truth "usage: no --of exits 2" t_usage sl --shard 1
truth "usage: an unknown option exits 2" t_usage sl --shard 1 --of 3 --bogus
truth "usage: a missing list exits 2" t_usage missing --shard 1 --of 3

t_usage_noout() {
  twin_run || return 1
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$SL"
  srun "$RSHARD" --shard 1 --of 3
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2"; return 1; }
  [ ! -e "$SD/args" ] || { WHY="the gate ran"; return 1; }
}
truth "usage: no --out exits 2, the gate not run" t_usage_noout

t_usage_asg() {
  # t_usage_asg <list: sl|missing> <args...>
  local kind=$1
  shift
  asgn "$SL" 2 || return 1
  case $kind in
    sl) senv "" "$SL" ;;
    missing) senv "" "$WORK/no-such-list.txt" ;;
  esac
  srun "$SHARD" "$@"
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2"; return 1; }
  [ ! -s "$WORK/out" ] || { WHY="it printed on exit 2"; return 1; }
}
truth "usage: --assignment without --of exits 2" t_usage_asg sl --assignment
truth "usage: --assignment --of 0 exits 2" t_usage_asg sl --assignment --of 0
truth "usage: --assignment --of x exits 2" t_usage_asg sl --assignment --of x
truth "usage: --assignment with an unknown option exits 2" \
  t_usage_asg sl --assignment --of 2 --bogus
truth "usage: --assignment with a missing list exits 2" \
  t_usage_asg missing --assignment --of 2

t_no_head() {
  # t_no_head <empty repo|no repo>
  local root=$WORK/nohead-$1 res=$WORK/res/nh.tsv
  twin_run || return 1
  mkdir -p "$root/bin"
  cp "$SHARD" "$root/bin/mutation-shard.sh" 2>/dev/null
  [ "$1" = empty ] && git init -q "$root" 2>/dev/null
  rm -f "$res"
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$SL"
  srun "$root/bin/mutation-shard.sh" --shard 1 --of 2 --out "$res"
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2"; return 1; }
  [ ! -e "$res" ] || { WHY="a result file was written"; return 1; }
}
truth "usage: no git HEAD (a repository with no commit) exits 2" t_no_head empty
truth "usage: no git HEAD (no repository) exits 2" t_no_head none

# ---- the summary: the positive cases (14) ----

t_sum_good() {
  fresh
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  passes
}
truth "summary: a full, good set of 7 files passes" t_sum_good

t_sum_good_commit() {
  fresh
  sumrun --of 7 --list "$SL" --commit "$CA" "$D"/part-?.tsv
  passes
}
truth "summary: a good set passes with a matching --commit" t_sum_good_commit

t_sum_bad_commit() {
  fresh
  sumrun --of 7 --list "$SL" --commit "$CA" "$D"/part-?.tsv
  passes || return 1
  sumrun --of 7 --list "$SL" --commit "$CB" "$D"/part-?.tsv
  [ "$RC" -eq 1 ] || { WHY="exit $RC, want 1"; return 1; }
  [ -s "$WORK/sout.s" ] || { WHY="it printed nothing"; return 1; }
}
truth "summary: a --commit that differs fails" t_sum_bad_commit

t_sum_order() {
  fresh
  sumrun --of 7 --list "$SL" "$(part 7)" "$(part 3)" "$(part 1)" "$(part 6)" \
    "$(part 2)" "$(part 5)" "$(part 4)"
  passes
}
truth "summary: the order of the files does not matter" t_sum_order

t_sum_modes() {
  fresh
  setfield "$(part 2)" mode full-suite
  setfield "$(part 5)" mode full-suite
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  passes
}
truth "summary: it passes whichever mode each file has" t_sum_modes

t_sum_default_list() {
  fresh
  (cd "$WORK" && python3 -I "$RSUMMARY" --of 7 "$D"/part-?.tsv) >"$WORK/sout" 2>&1
  RC=$?
  sed "s|$WORK|W|g" "$WORK/sout" >"$WORK/sout.s"
  passes
}
truth "summary: the default list is the script's repository's list" t_sum_default_list

t_sum_one() {
  fresh
  local f=$D/only.tsv
  mkres "$f" 1 1 everyday "$CA" "$SLSHA" \
    "${SLN[1]} caught" "${SLN[2]} caught" "${SLN[3]} caught" "${SLN[4]} caught" \
    "${SLN[5]} caught" "${SLN[6]} caught" "${SLN[7]} caught" "${SLN[8]} caught" \
    "${SLN[9]} caught" "${SLN[10]} caught" "${SLN[11]} caught" "${SLN[12]} caught" \
    "${SLN[13]} caught" "${SLN[14]} caught"
  sumrun --of 1 --list "$SL" "$f"
  passes || return 1
  sumrun --of 1 --list "$SL" "$(part 1)"
  fails_naming "t:${SLN[2]}"
}
truth "summary: N = 1 passes with one full file, and fails on a part" t_sum_one

# ---- 1 to 5: the summary's refusals ----

t_sum_missing() {
  fresh
  rm -f "$(part 4)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:4"
}
truth "summary: a missing shard fails and is named" t_sum_missing

t_sum_missing_last() {
  fresh
  rm -f "$(part 6)" "$(part 2)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:6" "t:2"
}
truth "summary: two missing shards fail and are both named" t_sum_missing_last

t_sum_duplicate() {
  fresh
  cp "$(part 5)" "$D/extra.tsv"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv "$D/extra.tsv"
  fails_naming "t:5|f:extra"
}
truth "summary: a duplicate shard (8 files) fails and is named" t_sum_duplicate

t_sum_duplicate_swap() {
  fresh
  cp "$(part 5)" "$(part 6)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:5" "t:6"
}
truth "summary: shard 5 twice and shard 6 missing (7 files) fails, naming both" \
  t_sum_duplicate_swap

t_sum_other_commit() {
  fresh
  setfield "$(part 3)" commit "$CB"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:3|f:part-c|f:$CB"
}
truth "summary: a shard from another commit fails and is named" t_sum_other_commit

t_sum_other_list() {
  fresh
  setfield "$(part 6)" list-sha256 "$S9SHA"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:6|f:part-f|f:$S9SHA"
}
truth "summary: a shard from another list fails and is named" t_sum_other_list

t_sum_other_list_all() {
  fresh
  local s
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  passes || return 1
  for s in 1 2 3 4 5 6 7; do setfield "$(part "$s")" list-sha256 "$S9SHA"; done
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  [ "$RC" -eq 1 ]
}
truth "summary: every shard from another list than --list fails" t_sum_other_list_all

t_sum_other_n() {
  fresh
  setfield "$(part 4)" of 6
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:4|f:part-d"
}
truth "summary: a shard whose of is not N fails and is named" t_sum_other_n

t_sum_not_caught() {
  local o=$1
  fresh
  setout "$(part 4)" "${SLN[11]}" "$o"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  [ "$RC" -eq 1 ] || { WHY="exit $RC, want 1"; return 1; }
  line_with "${SLN[11]}" lambda "$o"
}
for o in survived ended broken timeout missed error not-run; do
  truth "summary: a mutation with outcome $o fails; its line number, name \
and outcome are named" t_sum_not_caught "$o"
done

t_sum_two_not_caught() {
  fresh
  setout "$(part 1)" "${SLN[1]}" survived
  setout "$(part 7)" "${SLN[14]}" error
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  [ "$RC" -eq 1 ] || { WHY="exit $RC, want 1"; return 1; }
  line_with "${SLN[1]}" alpha survived || return 1
  line_with "${SLN[14]}" xi error
}
truth "summary: two mutations not caught are both named" t_sum_two_not_caught

t_sum_no_end() {
  fresh
  sed '$d' "$(part 2)" >"$D/cut" && mv "$D/cut" "$(part 2)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:2|f:part-b"
}
truth "summary: a shard with no end record fails and is named" t_sum_no_end

t_sum_end_high() {
  fresh
  setfield "$(part 3)" end 9
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:3|f:part-c"
}
truth "summary: a shard whose end count is too high fails and is named" \
  t_sum_end_high

t_sum_end_low() {
  fresh
  setfield "$(part 5)" end 1
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:5|f:part-e"
}
truth "summary: a shard whose end count is too low fails and is named" \
  t_sum_end_low

t_sum_cut_mid() {
  fresh
  head -n 7 "$(part 4)" >"$D/cut" && mv "$D/cut" "$(part 4)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:4|f:part-d"
}
truth "summary: a shard cut after its first record (no end) fails and is named" \
  t_sum_cut_mid

t_sum_empty_file() {
  fresh
  : >"$(part 6)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:6|f:part-f"
}
truth "summary: an empty file fails and is named" t_sum_empty_file

t_sum_bad_format() {
  fresh
  awk -F '\t' -v OFS='\t' 'NR == 1 { $2 = "something-else 1" } { print }' \
    "$(part 6)" >"$D/cut" && mv "$D/cut" "$(part 6)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:6|f:part-f"
}
truth "summary: a file that does not start with the format line fails and is \
named" t_sum_bad_format

t_sum_unreadable() {
  fresh
  rm -f "$(part 5)"
  sumrun --of 7 --list "$SL" "$D"/part-[a-d].tsv "$D/nope.tsv" "$D"/part-[f-g].tsv
  fails_naming "f:nope|t:5"
}
truth "summary: a file that cannot be read fails and is named" t_sum_unreadable

t_sum_line_in_no_record() {
  fresh
  mkres "$(part 7)" 7 7 everyday "$CA" "$SLSHA" "${SLN[7]} caught"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:${SLN[14]}"
}
truth "summary: a list line in no record fails and is named" t_sum_line_in_no_record

t_sum_line_in_two() {
  fresh
  mkres "$(part 1)" 1 7 everyday "$CA" "$SLSHA" \
    "${SLN[1]} caught" "${SLN[8]} caught" "${SLN[2]} caught"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:${SLN[2]}"
}
truth "summary: a list line in two records fails and is named" t_sum_line_in_two

t_sum_line_twice_in_one() {
  fresh
  mkres "$(part 1)" 1 7 everyday "$CA" "$SLSHA" \
    "${SLN[1]} caught" "${SLN[1]} caught" "${SLN[8]} caught"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "t:${SLN[1]}"
}
truth "summary: a list line twice in one file fails and is named" t_sum_line_twice_in_one

t_sum_too_many_files() {
  fresh
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  passes || return 1
  cp "$(part 1)" "$D/extra.tsv"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv "$D/extra.tsv"
  [ "$RC" -eq 1 ]
}
truth "summary: eight files for N = 7 fail" t_sum_too_many_files

t_sum_too_few_files() {
  fresh
  sumrun --of 7 --list "$SL" "$(part 1)" "$(part 2)" "$(part 3)"
  fails_naming "t:4" "t:5" "t:6"
}
truth "summary: three files for N = 7 fail, naming the shards missing" \
  t_sum_too_few_files

t_sum_no_files() {
  fresh
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  passes || return 1
  sumrun --of 7 --list "$SL"
  [ "$RC" -eq 1 ] && return 0
  WHY="exit $RC, want 1"
  return 1
}
truth "summary: no files at all does not pass" t_sum_no_files

# ---- 6: the summary's usage errors, each paired with a good run ----

t_sum_usage() {
  # t_sum_usage <args before the files...>: the good twin passes, then the
  # bad run exits 2. the files are the good set.
  fresh
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  passes || return 1
  sumrun "$@" "$D"/part-?.tsv
  exits 2
}
truth "summary: N larger than the list's count exits 2" \
  t_sum_usage --of 15 --list "$SL"
truth "summary: no --of exits 2" t_sum_usage --list "$SL"
truth "summary: N = 0 exits 2" t_sum_usage --of 0 --list "$SL"
truth "summary: N not a number exits 2" t_sum_usage --of seven --list "$SL"
truth "summary: N with a fraction exits 2" t_sum_usage --of 7.5 --list "$SL"
truth "summary: N negative exits 2" t_sum_usage --of -7 --list "$SL"
truth "summary: a missing list exits 2" \
  t_sum_usage --of 7 --list "$WORK/no-such-list.txt"

t_sum_n_boundary() {
  fresh
  local f=$D/count.tsv
  mkres "$f" 1 14 everyday "$CA" "$SLSHA" "${SLN[1]} caught"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  passes || return 1
  sumrun --of 14 --list "$SL" "$f"
  exits 1
}
truth "summary: N equal to the list's count is not a usage error" t_sum_n_boundary

# ---- the shard script and the summary, together, on the real list ----

t_e2e() {
  local n=7 s res
  asgn "$LIST" "$n" || return 1
  rm -rf "$WORK/e2e"
  mkdir -p "$WORK/e2e"
  for s in $(seq 1 "$n"); do
    newstub
    : >"$SD/allcaught"
    senv "$SD/gate" "$LIST"
    srun "$RSHARD" --shard "$s" --of "$n" --out "$WORK/e2e/r$s.tsv"
    [ "$RC" -eq 0 ] || { WHY="shard $s: exit $RC"; return 1; }
  done
  sumrun --of "$n" --list "$LIST" --commit "$HEAD_SHA" "$WORK"/e2e/r?.tsv
  passes || return 1
  sumrun --of "$n" --list "$LIST" "$WORK"/e2e/r?.tsv
  passes || return 1
  # a shard left out, then a result of another list
  sumrun --of "$n" --list "$LIST" "$WORK"/e2e/r[1-4].tsv "$WORK"/e2e/r[6-7].tsv
  exits 1 || return 1
  sumrun --of "$n" --list "$S9" "$WORK"/e2e/r?.tsv
  exits 1
}
truth "the real list: 7 shards run by the shard script pass the summary, \
and fail with a shard left out or against another list" t_e2e

t_e2e_survivor() {
  local n=7 s
  asgn "$LIST" "$n" || return 1
  rm -rf "$WORK/e2e2"
  mkdir -p "$WORK/e2e2"
  for s in $(seq 1 "$n"); do
    newstub
    : >"$SD/allcaught"
    echo 0 >"$SD/exit"
    if [ "$s" -eq 3 ]; then
      # the first mutation of shard 3 is not caught
      first=$(shard_lines "$LIST" "$WORK/asg" 3 |head -n 1)
      rm -f "$SD/allcaught"
      name=${first%%|*}
      name=${name#\[first of [0-9]*\] }
      printf '%s\t%s\n' "$name" "$(verdict SURVIVED "$name: the suite stayed green")" \
        >"$SD/plan"
      echo 1 >"$SD/exit"
    fi
    senv "$SD/gate" "$LIST"
    srun "$RSHARD" --shard "$s" --of "$n" --out "$WORK/e2e2/r$s.tsv"
  done
  sumrun --of "$n" --list "$LIST" "$WORK"/e2e2/r?.tsv
  [ "$RC" -eq 1 ] || { WHY="exit $RC, want 1"; return 1; }
  grep -qiF 'survived' "$WORK/sout.s" || { WHY="the outcome is not named"; return 1; }
}
truth "the real list: a shard whose first mutation is not caught fails the \
summary" t_e2e_survivor

# additional refusal cases keep malformed input away from the gate.
t_options_refused() {
  local res=$WORK/res/refused.tsv
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$SL"
  rm -f "$res"
  srun "$RSHARD" --shard 1 --of 7 --out "$res" "$@"
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2"; return 1; }
  [ ! -e "$res" ] || { WHY="result written"; return 1; }
  [ ! -e "$SD/args" ] || { WHY="gate ran"; return 1; }
}
truth "usage: repeated option refuses before running" t_options_refused --of 7
truth "usage: unknown option refuses before running" t_options_refused --unknown x

t_missing_out() {
  local res=$WORK/res/missing.tsv
  newstub
  senv "$SD/gate" "$SL"
  rm -f "$res"
  srun "$RSHARD" --shard 1 --of 7 --out "$@"
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2"; return 1; }
  [ ! -e "$res" ] && [ ! -e "$REPO/--full-suite" ] &&
    [ ! -e "$SD/args" ]
}
truth "usage: terminal out without value exits 2" t_missing_out
truth "usage: out followed by an option exits 2" t_missing_out --full-suite

t_sha256_head() {
  local root=$WORK/sha256 res=$WORK/res/sha256.tsv
  mkdir -p "$root/bin"
  cp "$SHARD" "$root/bin/mutation-shard.sh"
  git init -q --object-format=sha256 "$root" 2>"$WORK/sha256.err" || {
    WHY="git cannot create a sha256 repository"; return 1;
  }
  git -C "$root" -c user.name=suite -c user.email=suite@example.invalid \
    commit -q --allow-empty -m scratch || return 1
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$SL"
  srun "$root/bin/mutation-shard.sh" --shard 1 --of 7 --out "$res"
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2"; return 1; }
  [ ! -e "$res" ] && [ ! -e "$SD/args" ]
}
truth "usage: sha256 HEAD refuses before running" t_sha256_head

t_sum_header_order() {
  fresh
  awk 'NR == 2 { hold=$0; next } NR == 3 { print; print hold; next }
    { print }' "$(part 1)" >"$D/swap"
  mv "$D/swap" "$(part 1)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "f:part-a"
}
truth "summary: swapped headers fail naming the file" t_sum_header_order

t_sum_invalid_mode() {
  fresh
  setfield "$(part 1)" mode weekly
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "f:part-a"
}
truth "summary: invalid mode fails naming the file" t_sum_invalid_mode

t_sum_unknown_line() {
  local number=$1
  fresh
  mkres "$(part 1)" 1 7 everyday "$CA" "$SLSHA" \
    "${SLN[1]} caught" "${SLN[8]} caught" "$number caught"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming "f:part-a" "t:$number"
}
truth "summary: line past the list fails naming it" t_sum_unknown_line 999
truth "summary: blank list line fails naming it" t_sum_unknown_line 1

# regression cases for partition coverage and boundary failures.
t_real_run_partition() {
  local n s
  for n in 4 8 16; do
    asgn "$LIST" "$n" || return 1
    mkdir -p "$WORK/partition$n"
    for s in $(seq 1 "$n"); do
      newstub
      : >"$SD/allcaught"
      senv "$SD/gate" "$LIST"
      srun "$RSHARD" --shard "$s" --of "$n" \
        --out "$WORK/partition$n/$s"
      [ "$RC" -eq 0 ] || return 1
    done
    if ! python3 -I - "$LIST" "$WORK/asg" "$WORK/partition$n" "$n" <<'PYTEST'
import sys
from pathlib import Path
lst, assignment, folder, n = sys.argv[1:]
want = [i for i, line in enumerate(Path(lst).read_bytes().split(b"\n"), 1)
        if line.strip()]
a = [tuple(map(int, row.split())) for row in Path(assignment).read_text().splitlines()]
all_lines = []
for shard in range(1, int(n) + 1):
    got = [int(row.split("\t")[1]) for row in
           Path(folder, str(shard)).read_text().splitlines()
           if row.startswith("mutation\t")]
    assert got == [line for line, owner in a if owner == shard]
    all_lines.extend(got)
assert sorted(all_lines) == want
PYTEST
    then
      return 1
    fi
  done
}
truth "run partition: real list at N=4, N=8 and N=16 exactly matches assignment" \
  t_real_run_partition

t_gate_start_error() {
  local kind=$1 res=$WORK/res/start.tsv
  newstub
  if [ "$kind" = missing ]; then rm "$SD/gate"; else chmod -x "$SD/gate"; fi
  senv "$SD/gate" "$SL"
  srun "$RSHARD" --shard 1 --of 1 --out "$res"
  [ "$RC" -eq 1 ] && need "$res" &&
    [ "$(records "$res" |wc -l |tr -d ' ')" -eq 14 ] &&
    ! records "$res" |grep -v 'not-run$' &&
    ! grep -q Traceback "$WORK/err"
}
truth "gate start: missing executable writes not-run without traceback" \
  t_gate_start_error missing
truth "gate start: permission denied writes not-run without traceback" \
  t_gate_start_error denied

t_result_write_error() {
  newstub
  : >"$SD/allcaught"
  senv "$SD/gate" "$SL"
  srun "$RSHARD" --shard 1 --of 1 --out "$WORK/absent/result"
  [ "$RC" -eq 2 ] && [ ! -e "$WORK/absent/result" ] &&
    grep -q 'cannot write result' "$WORK/err" &&
    ! grep -q Traceback "$WORK/err"
}
truth "result write: missing parent gives setup diagnostic" t_result_write_error

t_cdpath() {
  mkdir -p "$WORK/decoy/repo/bin" "$WORK/decoy/repo/handoff/tests"
  echo 'decoy|test|s/a/b/' >"$WORK/decoy/repo/handoff/tests/mutations.txt"
  if ! (cd "$WORK" && CDPATH="$WORK/decoy" bash repo/bin/mutation-shard.sh \
    --assignment --of 1) >"$WORK/cdpath.out" 2>"$WORK/err"
  then
    return 1
  fi
  [ "$(wc -l <"$WORK/cdpath.out")" -eq 14 ]
}
truth "repository: exported CDPATH cannot select a decoy" t_cdpath

t_python_isolation() {
  echo 'raise SystemExit(73)' >"$REPO/re.py"
  senv "" ""
  srun "$RSHARD" --assignment --of 1
  rm "$REPO/re.py"
  [ "$RC" -eq 0 ] && [ "$(wc -l <"$WORK/out")" -eq 14 ]
}
truth "repository: local re.py is not imported" t_python_isolation

t_sum_read_error() {
  local kind=$1
  fresh
  if [ "$kind" = missing ]; then
    rm "$(part 1)"
  else
    printf '\377\n' >"$(part 1)"
  fi
  sumrun --of 7 --list "$SL" "$(part 1)" "$D"/part-[b-g].tsv
  fails_naming 'f:part-a' 'f:cannot read file' &&
    ! grep -q Traceback "$WORK/sout"
}
truth "summary read: missing file has diagnostic without traceback" \
  t_sum_read_error missing
truth "summary read: invalid UTF-8 has diagnostic without traceback" \
  t_sum_read_error encoding

t_sum_extra_record() {
  local kind=$1
  fresh
  if [ "$kind" = unknown ]; then
    printf 'unknown\tvalue\n' >"$D/extra"
  else
    printf 'commit\t%s\n' "$CA" >"$D/extra"
  fi
  sed '$d' "$(part 1)" >"$D/new"
  cat "$D/extra" >>"$D/new"
  tail -n 1 "$(part 1)" >>"$D/new"
  mv "$D/new" "$(part 1)"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv
  fails_naming 'f:part-a'
}
truth "summary: unknown record in complete set fails" t_sum_extra_record unknown
truth "summary: identical repeated commit header fails" t_sum_extra_record duplicate

t_gate_output() {
  newstub
  cat >"$SD/gate" <<'GATE'
#!/usr/bin/env bash
printf 'CONTROL FAILED\nwall: 1\nraw: \377\000end'
exit 3
GATE
  senv "$SD/gate" "$SL"
  "$SD/gate" >"$WORK/expected-output"
  srun "$RSHARD" --shard 1 --of 1 --out "$WORK/res/log.tsv"
  [ "$RC" -eq 1 ] && cmp -s "$WORK/expected-output" "$WORK/out"
}
truth "gate output: stdout is copied byte for byte on failure" t_gate_output

t_gate_output_live() {
  newstub
  cat >"$SD/gate" <<'GATE'
#!/usr/bin/env bash
printf 'gate is waiting\n'
for ((attempt=0; attempt<1200; attempt++)); do
  if [ -f "$RELEASE" ]; then
    exit 0
  fi
  sleep 0.05
done
exit 3
GATE
  local pid attempt seen=0
  senv "$SD/gate" "$SL" "RELEASE=$SD/release"
  srun "$RSHARD" --shard 1 --of 1 --out "$WORK/res/live.tsv" &
  pid=$!
  for ((attempt=0; attempt<400; attempt++)); do
    if [ -f "$WORK/out" ] && grep -q '^gate is waiting$' "$WORK/out"; then
      seen=1
      break
    fi
    sleep 0.05
  done
  touch "$SD/release"
  wait "$pid"
  [ "$seen" -eq 1 ]
}
truth "gate output: stdout arrives while the gate waits" t_gate_output_live

t_ordered_verdicts() {
  local kind=$1 first=dup second=dup
  [ "$kind" = prefix ] && first='dup: detail'
  printf '%s|test|s/a/b/\n%s|test|s/a/b/\n' "$first" "$second" >"$WORK/pair"
  newstub
  cat >"$SD/gate" <<'GATE'
#!/usr/bin/env bash
printf 'caught    %s\n' "$PAIR_FIRST"
printf 'SURVIVED  %s: reason\n' "$PAIR_SECOND"
exit 1
GATE
  senv "$SD/gate" "$WORK/pair" "PAIR_FIRST=$first" "PAIR_SECOND=$second"
  srun "$RSHARD" --shard 1 --of 1 --out "$WORK/res/pair.tsv"
  printf '1\tcaught\n2\tsurvived\n' >"$WORK/pair.want"
  records "$WORK/res/pair.tsv" >"$WORK/pair.got"
  [ "$RC" -eq 1 ] && cmp -s "$WORK/pair.want" "$WORK/pair.got"
}
truth "verdict order: duplicate names use distinct verdict lines" \
  t_ordered_verdicts duplicate
truth "verdict order: colon prefix names use distinct verdict lines" \
  t_ordered_verdicts prefix

t_collision_outcomes() {
  local kind=$1 first=dup second=dup word=SURVIVED
  case $kind in
    prefix-long) first='dup: detail'; word=MISSED ;;
    prefix-short) second='dup: detail'; word=MISSED ;;
  esac
  printf '%s|test|s/a/b/\n%s|test|s/a/b/\n' "$first" "$second" >"$WORK/collision"
  if [ "$kind" = triple ]; then
    printf 'dup|test|s/a/b/\n' >>"$WORK/collision"
    printf '1\tcaught\n2\tsurvived\n3\tcaught\n' >"$WORK/collision.want"
  else
    printf '1\t%s\n2\tcaught\n' "$(printf '%s' "$word" |tr '[:upper:]' '[:lower:]')" >"$WORK/collision.want"
  fi
  newstub
  cat >"$SD/gate" <<'GATE'
#!/usr/bin/env bash
if [ "$COLLISION_KIND" = triple ]; then
  printf 'caught    dup\nSURVIVED  dup: reason\ncaught    dup\n'
else
  reason=reason
  [ "$COLLISION_KIND" = prefix-short ] && reason='detail: reason'
  printf '%-10s%s: %s\ncaught    %s\n' "$WORD" "$FIRST" "$reason" "$SECOND"
fi
exit 1
GATE
  senv "$SD/gate" "$WORK/collision" "COLLISION_KIND=$kind" \
    "WORD=$word" "FIRST=$first" "SECOND=$second"
  srun "$RSHARD" --shard 1 --of 1 --out "$WORK/res/collision.tsv"
  records "$WORK/res/collision.tsv" >"$WORK/collision.got"
  [ "$RC" -eq 1 ] && cmp -s "$WORK/collision.want" "$WORK/collision.got"
}
truth "verdict order: duplicate survivor then caught" \
  t_collision_outcomes duplicate
truth "verdict order: duplicate caught survivor caught" \
  t_collision_outcomes triple
truth "verdict order: longer prefix missed then caught" \
  t_collision_outcomes prefix-long
truth "verdict order: shorter prefix missed then caught" \
  t_collision_outcomes prefix-short

t_assignment_run_option() {
  local res=$WORK/res/assignment-option.tsv
  rm -f "$res"
  senv "" "$SL"
  case $1 in
    shard) srun "$SHARD" --assignment --of 3 --shard 1 ;;
    out) srun "$SHARD" --assignment --of 3 --out "$res" ;;
    full) srun "$SHARD" --assignment --of 3 --full-suite ;;
  esac
  [ "$RC" -eq 2 ] || { WHY="exit $RC, want 2"; return 1; }
  [ ! -s "$WORK/out" ] || { WHY="assignment printed output"; return 1; }
  [ ! -e "$res" ] || { WHY="result was written"; return 1; }
}
truth "assignment refuses --shard" t_assignment_run_option shard
truth "assignment refuses --out" t_assignment_run_option out
truth "assignment refuses --full-suite" t_assignment_run_option full

t_sum_extra_shard_range() {
  fresh
  local extra=$D/extra.tsv
  mkres "$extra" "$1" 7 everyday "$CA" "$SLSHA"
  sumrun --of 7 --list "$SL" "$D"/part-?.tsv "$extra"
  [ "$RC" -eq 1 ] || { WHY="exit $RC, want 1"; return 1; }
  grep -Fq "$extra: invalid shard" "$WORK/sout" || {
    WHY="missing named invalid shard diagnostic"; return 1;
  }
}
truth "summary: extra empty shard zero fails" t_sum_extra_shard_range 0
truth "summary: extra empty shard above N fails" t_sum_extra_shard_range 8


# combine colliding names with ignored output at every verdict boundary.
t_verdict_cursor_table() {
  local row=$1
  python3 -I - "$WORK" "$row" <<'TABLE'
import pathlib
import sys
root = pathlib.Path(sys.argv[1])
rows = {
    "triple": (["dup"] * 3,
               [("caught", "dup"), ("SURVIVED", "dup: reason"),
                ("ENDED", "dup: reason")], ["caught", "survived", "ended"]),
    "prefix-long": (["dup: detail", "dup"],
                    [("BROKEN", "dup: detail: reason"),
                     ("TIMEOUT", "dup: reason")], ["broken", "timeout"]),
    "prefix-short": (["dup", "dup: detail"],
                     [("MISSED", "dup: detail: reason"),
                      ("ERROR", "dup: detail: reason")], ["missed", "error"]),
    "missing-middle": (["dup", "absent", "dup", "dup"],
                       [("caught", "dup (by a timeout: slow)"),
                        ("BROKEN", "dup: reason"), ("ERROR", "dup: reason")],
                       ["caught", "not-run", "broken", "error"]),
}
names, verdicts, outcomes = rows[sys.argv[2]]
(root / "cursor.list").write_text("".join(n + "|test|s/a/b/\n" for n in names))
output = ["control: pass", "one-file controls: 3 pass"]
for index, (word, name) in enumerate(verdicts):
    if index:
        output.append("gate diagnostic")
    output.append(f"{word:<10}{name}")
output.extend(["wall: 1s", "mutations: 3"])
(root / "cursor.output").write_text("\n".join(output) + "\n")
(root / "cursor.want").write_text("".join(
    f"{i}\t{outcome}\n" for i, outcome in enumerate(outcomes, 1)))
TABLE
  newstub
  cat >"$SD/gate" <<'GATE'
#!/usr/bin/env bash
cat "$CURSOR_OUTPUT"
exit 1
GATE
  senv "$SD/gate" "$WORK/cursor.list" "CURSOR_OUTPUT=$WORK/cursor.output"
  srun "$RSHARD" --shard 1 --of 1 --out "$WORK/res/cursor.tsv"
  records "$WORK/res/cursor.tsv" >"$WORK/cursor.got"
  if [ "$RC" -ne 1 ] || ! cmp -s "$WORK/cursor.want" "$WORK/cursor.got"; then
    WHY="$row: wrong exit or ordered records"
    return 1
  fi
}
truth "verdict cursor table: triple" t_verdict_cursor_table triple
truth "verdict cursor table: prefix long first" t_verdict_cursor_table prefix-long
truth "verdict cursor table: prefix short first" t_verdict_cursor_table prefix-short
truth "verdict cursor table: missing middle" t_verdict_cursor_table missing-middle

echo
if [ "$fails" -eq 0 ]; then
  echo "all mutation shard checks pass"
else
  echo "$fails mutation shard check(s) failed"
fi
[ "$fails" -eq 0 ]
