#!/usr/bin/env bash
# tests for bin/ci-checks.sh, the checks a pull request and each new Claude
# Code version run. every case runs the script on a scratch tree (CI_ROOT)
# that holds stand-ins: a stand-in for each suite, for the docs check, the
# type check, its suite and the mutation gate, and, first on PATH, for
# claude and shellcheck. each stand-in records that it ran, with its
# arguments, in a log that the case reads. the script runs as
# "$BASH" <script>, so a /bin/bash run of this suite tests the script under
# bash 3.2 too.
#
# what is checked: the steps and their order; type-check and mutation-gate
# only with their flags; a failing step stops the run, exits 1, prints
# FAILED STEP: <name> on stderr and writes the name to CI_FAILED_STEP_FILE
# (replacing what was there); a failing suite names itself; the list is read
# by its rules (blank and # lines skipped, only listed suites run, in the
# list's order, the gate and the type check's suite never among them);
# the shellcheck call gets exactly the listed .sh files; --only runs one
# step and nothing else; a missing list, an unknown flag or step, and --only
# with no step name exit 2, and so does a CI_ROOT that is no folder; a listed
# folder that does not exist fails the shellcheck step; a relative CI_LIST
# and CI_FAILED_STEP_FILE mean the caller's folder; every step runs from
# CI_ROOT with the environment variable that turns off nonessential traffic
# set.
#
# no made-up script name is written here with its folder as one literal: a
# check over the published files refuses a published file that names a script
# that is not on the published list. the folder is a variable, and the names
# are joined at run time.

set -u
cd "$(dirname "$0")/.." || exit 1
SCRIPT=$PWD/bin/ci-checks.sh
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0
count=0
b=bin
unset T_FAIL T_FILE T_LIST

pass() { echo "ok    $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }
show() { sed 's/^/      /'; }
same() { # same <case> <want> <got>
  if [ "$2" = "$3" ]; then
    pass "$1"
  else
    fail "$1"
    printf 'want:\n%s\n' "$2" | show
    printf 'got:\n%s\n' "$3" | show
  fi
}

# standin <path> <tag>: records "<tag> <arguments>", the working folder and
# the traffic variable; exits 1 when CI_TEST_FAIL equals the recorded line.
standin() {
  mkdir -p "$(dirname "$1")" || exit 1
  cat >"$1" <<EOF
#!/usr/bin/env bash
line='$2'
for a in "\$@"; do line="\$line \$a"; done
printf '%s\n' "\$line" >>"\$CI_TEST_LOG"
printf '%s\n' "\$PWD" >>"\$CI_TEST_LOG.cwd"
printf '%s\n' "\${CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC-unset}" >>"\$CI_TEST_LOG.env"
[ "\${CI_TEST_FAIL:-}" = "\$line" ] && exit 1
exit 0
EOF
  chmod +x "$1"
}
# the docs check is run with python3, so its stand-in is a Python script.
pystandin() {
  cat >"$1" <<'PY' || exit 1
import os, sys
line = " ".join(["docs-check"] + sys.argv[1:])
log = os.environ["CI_TEST_LOG"]
for path, text in ((log, line), (log + ".cwd", os.getcwd()),
                   (log + ".env", os.environ.get("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "unset"))):
    with open(path, "a") as f:
        f.write(text + "\n")
sys.exit(1 if os.environ.get("CI_TEST_FAIL") == line else 0)
PY
  chmod +x "$1"
}

# mktree <name>: sets root to a scratch tree with every stand-in, two listed
# suites (aaa, bbb), one off the list (zzz), and a list of the two.
mktree() {
  root=$WORK/$1
  mkdir -p "$root/$b" "$root/fakebin" "$root/release" || exit 1
  standin "$root/fakebin/claude" claude
  standin "$root/fakebin/shellcheck" shellcheck
  standin "$root/$b/test-aaa.sh" suite-aaa
  standin "$root/$b/test-bbb.sh" suite-bbb
  standin "$root/$b/test-zzz.sh" suite-zzz
  standin "$root/$b/test-auto-handoff-mutations.sh" mutations
  standin "$root/$b/typecheck.sh" typecheck
  standin "$root/$b/test-typecheck.sh" test-typecheck
  pystandin "$root/$b/docs-check.py"
  printf '%s\n' '# the published files' '' "$b/test-aaa.sh" "$b/test-bbb.sh" >"$root/list.txt"
}
newtree() { count=$((count + 1)); mktree "case$count"; }

# run <root> [arguments]: runs the script on the tree from another folder; sets rc, and
# leaves the output in <root>/out and <root>/err and the stand-ins' log in
# <root>/log. T_LIST names the list ("-" for none: the default), T_FAIL the
# recorded line at which a stand-in fails, T_FILE the failed-step file.
run() {
  local r=$1
  shift
  : >"$r/log"
  : >"$r/log.cwd"
  : >"$r/log.env"
  unset CI_ROOT CI_LIST CI_FAILED_STEP_FILE CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC
  local list=${T_LIST:-$r/list.txt}
  [ "$list" = - ] && list=
  (
    cd "$WORK" || exit 1
    env "PATH=$r/fakebin:$PATH" "CI_ROOT=$r" ${list:+"CI_LIST=$list"} \
      ${T_FILE:+"CI_FAILED_STEP_FILE=$T_FILE"} \
      "CI_TEST_LOG=$r/log" "CI_TEST_FAIL=${T_FAIL:-}" \
      "$BASH" "$SCRIPT" "$@"
  ) >"$r/out" 2>"$r/err"
  rc=$?
}
log_is() { # log_is <case> [recorded lines]
  local name=$1 want got
  shift
  want=$(printf '%s\n' "$@")
  got=$(cat "$root/log")
  [ $# -gt 0 ] || want=
  same "$name" "$want" "$got"
}
rc_is() { # rc_is <case> <want>
  if [ "$rc" = "$2" ]; then pass "$1"; else fail "$1: exit $rc, want $2"; show <"$root/err"; fi
}
steps_are() { # steps_are <case> [STEP and SUITE lines]
  local name=$1 want got
  shift
  want=$(printf '%s\n' "$@")
  [ $# -gt 0 ] || want=
  got=$(grep -E '^(STEP|SUITE) ' "$root/out")
  same "$name" "$want" "$got"
}

V1='claude plugin validate --strict handoff'
V2='claude plugin validate --strict .'
UT='claude plugin test handoff'
ML='mutations --apply-only'
SCK="shellcheck $b/test-aaa.sh $b/test-bbb.sh"
SA="SUITE $b/test-aaa.sh"
SB="SUITE $b/test-bbb.sh"

# -- the steps, their order, and the two that need a flag --
newtree
run "$root"
rc_is 'a full run passes' 0
steps_are 'a full run: the steps in order, no type-check, no gate' \
  'STEP validate' 'STEP unit-tests' 'STEP mutation-list' 'STEP shell-suites' "$SA" "$SB" 'STEP docs-check' 'STEP shellcheck'
log_is 'a full run: what ran, with its arguments' \
  "$V1" "$V2" "$UT" "$ML" suite-aaa suite-bbb docs-check "$SCK"
newtree
run "$root" --type-check
rc_is '--type-check passes' 0
log_is '--type-check adds the type check and its suite, after shellcheck' \
  "$V1" "$V2" "$UT" "$ML" suite-aaa suite-bbb docs-check "$SCK" typecheck test-typecheck
newtree
run "$root" --mutation-gate
rc_is '--mutation-gate passes' 0
log_is '--mutation-gate adds the gate, with no argument, last' \
  "$V1" "$V2" "$UT" "$ML" suite-aaa suite-bbb docs-check "$SCK" mutations
steps_are '--mutation-gate: the gate is a step' \
  'STEP validate' 'STEP unit-tests' 'STEP mutation-list' 'STEP shell-suites' "$SA" "$SB" 'STEP docs-check' 'STEP shellcheck' 'STEP mutation-gate'
newtree
run "$root" --mutation-gate --type-check
rc_is 'both flags pass' 0
log_is 'both flags: the type check before the gate' \
  "$V1" "$V2" "$UT" "$ML" suite-aaa suite-bbb docs-check "$SCK" typecheck test-typecheck mutations
steps_are 'both flags: the step lines' \
  'STEP validate' 'STEP unit-tests' 'STEP mutation-list' 'STEP shell-suites' "$SA" "$SB" 'STEP docs-check' 'STEP shellcheck' 'STEP type-check' 'STEP mutation-gate'
same 'every stand-in ran with the traffic variable set' \
  "$(grep -c . "$root/log" | tr -d ' ')" "$(grep -cx 1 "$root/log.env" | tr -d ' ')"
# the stand-ins name their folder as the shell (logical) or Python (physical)
# does: compare the physical folder of each.
where=$(while IFS= read -r dir; do (cd "$dir" && pwd -P); done <"$root/log.cwd" | sort -u)
same 'every step ran from CI_ROOT' "$(cd "$root" && pwd -P)" "$where"

# -- a failing step stops the run --
# fails_at <case> <the recorded line that fails> <the name written>: a full
# run with both flags, so a later step would show; the file held other text.
fails_at() {
  newtree
  printf 'old\nlines\n' >"$root/failed"
  T_FAIL=$2 T_FILE=$root/failed run "$root" --type-check --mutation-gate
  rc_is "$1: exit 1" 1
  if grep -qxF "FAILED STEP: $3" "$root/err"; then pass "$1: FAILED STEP on stderr"; else fail "$1: FAILED STEP: $3 on stderr"; show <"$root/err"; fi
  if grep -q 'FAILED STEP' "$root/out"; then fail "$1: FAILED STEP stays off stdout"; else pass "$1: FAILED STEP stays off stdout"; fi
  same "$1: the file holds the name, replacing its text" "$3" "$(cat "$root/failed")"
  same "$1: the file holds one line" 1 "$(wc -l <"$root/failed" | tr -d ' ')"
  same "$1: the run stops at the failure" "$2" "$(tail -n 1 "$root/log")"
}
fails_at 'validate (the plugin)' "$V1" validate
fails_at 'validate (the marketplace)' "$V2" validate
fails_at 'unit-tests' "$UT" unit-tests
fails_at 'mutation-list' "$ML" mutation-list
fails_at 'shell-suites (first)' suite-aaa "shell-suites ($b/test-aaa.sh)"
fails_at 'shell-suites (second)' suite-bbb "shell-suites ($b/test-bbb.sh)"
fails_at 'docs-check' docs-check docs-check
fails_at 'shellcheck' "$SCK" shellcheck
fails_at 'type-check (the type check)' typecheck type-check
fails_at 'type-check (its suite)' test-typecheck type-check
fails_at 'mutation-gate' mutations mutation-gate
newtree
T_FAIL=$UT run "$root"
rc_is 'a failure with no CI_FAILED_STEP_FILE set still exits 1' 1
if grep -qxF 'FAILED STEP: unit-tests' "$root/err"; then pass 'a failure with no file set names the step on stderr'; else fail 'a failure with no file set names the step on stderr'; fi

# -- the list --
newtree
printf '%s\n' '# the checks' '' "$b/test-aaa.sh" "#$b/test-ccc.sh" "# $b/test-ddd.sh" '' "$b/test-bbb.sh" >"$root/list.txt"
run "$root" --only shell-suites
log_is 'a suite off the list does not run; the listed ones do' suite-aaa suite-bbb
run "$root" --only shellcheck
log_is 'a # line that ends in .sh is skipped, a blank line too' "$SCK"
newtree
printf '%s\n' "$b/test-bbb.sh" "$b/test-aaa.sh" >"$root/list.txt"
run "$root" --only shell-suites
log_is 'the listed suites run in the list order' suite-bbb suite-aaa
steps_are 'each suite is announced with its list entry' 'STEP shell-suites' "SUITE $b/test-bbb.sh" "SUITE $b/test-aaa.sh"
newtree
printf '%s\n' "$b/test-typecheck.sh" "$b/test-auto-handoff-mutations.sh" "$b/test-aaa.sh" >"$root/list.txt"
run "$root" --only shell-suites
rc_is 'the gate and the type check suite on the list: the step passes' 0
log_is 'the gate and the type check suite never run as suites' suite-aaa
steps_are 'the gate and the type check suite are not announced' 'STEP shell-suites' "$SA"
newtree
printf '%s\n' 'README.md' 'docs/' >"$root/list.txt"
run "$root" --only shell-suites
rc_is 'a list that names no suite passes shell-suites' 0
steps_are 'a list that names no suite: the step shows, no suite' 'STEP shell-suites'
log_is 'a list that names no suite runs nothing'

# -- shellcheck: exactly the listed .sh files, in one call --
newtree
mkdir -p "$root/pack/deep" "$root/tools" "$root/other"
: >"$root/pack/a.sh"
: >"$root/pack/deep/b.sh"
: >"$root/pack/c.txt"
: >"$root/tools/one.sh"
: >"$root/tools/notes.txt"
: >"$root/other/off.sh"
printf '%s\n' '# listed' 'tools/one.sh' 'tools/notes.txt' 'pack/' "$b/test-aaa.sh" 'LICENSE' '#tools/hidden.sh' '' >"$root/list.txt"
run "$root" --only shellcheck
rc_is 'shellcheck passes' 0
log_is 'shellcheck: one call, the listed .sh files and the folder'"'"'s, sorted, no other' \
  "shellcheck $b/test-aaa.sh pack/a.sh pack/deep/b.sh tools/one.sh"
newtree
printf '%s\n' 'README.md' >"$root/list.txt"
run "$root" --only shellcheck
rc_is 'a list with no .sh file: shellcheck passes' 0
log_is 'a list with no .sh file: shellcheck is not called'

# -- --only --
newtree
for step in validate unit-tests mutation-list shell-suites docs-check shellcheck type-check mutation-gate; do
  case $step in
    validate) want=("$V1" "$V2") ;;
    unit-tests) want=("$UT") ;;
    mutation-list) want=("$ML") ;;
    shell-suites) want=(suite-aaa suite-bbb) ;;
    docs-check) want=(docs-check) ;;
    shellcheck) want=("$SCK") ;;
    type-check) want=(typecheck test-typecheck) ;;
    mutation-gate) want=(mutations) ;;
  esac
  run "$root" --only "$step"
  rc_is "--only $step passes" 0
  log_is "--only $step runs that step alone, with no other flag" "${want[@]}"
  same "--only $step: one STEP line, its own" "STEP $step" "$(grep '^STEP ' "$root/out")"
done
run "$root" --only validate --mutation-gate --type-check
log_is '--only validate with the two flags runs no gate and no type check' "$V1" "$V2"
run "$root" --mutation-gate --type-check --only validate
log_is 'the flags before --only change nothing either' "$V1" "$V2"
run "$root" --only type-check --type-check
log_is '--only type-check with its flag runs the type check once' typecheck test-typecheck
run "$root" --only mutation-gate --mutation-gate
log_is '--only mutation-gate with its flag runs the gate once' mutations
newtree
T_FAIL=mutations T_FILE=$root/failed run "$root" --only mutation-gate
rc_is '--only mutation-gate failing exits 1' 1
same '--only mutation-gate failing writes its name' mutation-gate "$(cat "$root/failed")"
newtree
T_FAIL=suite-bbb T_FILE=$root/failed run "$root" --only shell-suites
same '--only shell-suites failing names the suite' "shell-suites ($b/test-bbb.sh)" "$(cat "$root/failed")"

# -- exit 2: nothing runs, no step is named as failed --
# usage_case <case> [arguments]
usage_case() {
  local name=$1
  shift
  newtree
  printf 'untouched\n' >"$root/failed"
  T_FILE=$root/failed run "$root" "$@"
  rc_is "$name: exit 2" 2
  log_is "$name: nothing ran"
  same "$name: no step is named as failed" untouched "$(cat "$root/failed")"
}
usage_case 'an unknown flag' --bogus
usage_case 'an unknown flag after --only' --only validate --bogus
usage_case 'an unknown step' --only nothing
usage_case 'an empty step name' --only ''
usage_case '--only with no step name' --only
usage_case '--only followed by a flag' --only --mutation-gate
usage_case 'a step name with no --only' validate
newtree
T_LIST=$root/nolist run "$root"
rc_is 'a missing list: exit 2' 2
log_is 'a missing list: nothing ran'
if grep -qxF "no published list at $root/nolist" "$root/err"; then pass 'a missing list: the message names the path'; else fail 'a missing list: the message names the path'; show <"$root/err"; fi
T_LIST=$root/nolist run "$root" --only validate
rc_is 'a missing list with --only validate: exit 2' 2
log_is 'a missing list with --only validate: nothing ran'
rm "$root/list.txt"
mkdir -p "$root/release"
T_LIST=- run "$root" --only validate
rc_is 'no list at the default place: exit 2' 2
if grep -qxF "no published list at $root/release/published-paths.txt" "$root/err"; then pass 'the default list is release/published-paths.txt under CI_ROOT'; else fail 'the default list is release/published-paths.txt under CI_ROOT'; show <"$root/err"; fi
printf '%s\n' "$b/test-aaa.sh" >"$root/release/published-paths.txt"
T_LIST=- run "$root" --only shell-suites
log_is 'the default list is read when CI_LIST is not set' suite-aaa

# -- a CI_ROOT that is no folder: exit 2, nothing runs --
newtree
printf 'untouched\n' >"$root/failed"
: >"$root/log"
for bad in "$WORK/no-such-folder" "$root/list.txt"; do
  (cd "$WORK" && env "PATH=$root/fakebin:$PATH" "CI_ROOT=$bad" "CI_FAILED_STEP_FILE=$root/failed" "CI_TEST_LOG=$root/log" "$BASH" "$SCRIPT" --only validate) >"$root/out" 2>"$root/err"
  rc=$?
  rc_is "a CI_ROOT that is not a folder (${bad#"$WORK"/}): exit 2" 2
  if grep -qxF "no folder at $bad" "$root/err"; then pass "a CI_ROOT that is not a folder (${bad#"$WORK"/}): the message names it"; else fail "a CI_ROOT that is not a folder (${bad#"$WORK"/}): the message names it"; show <"$root/err"; fi
  log_is "a CI_ROOT that is not a folder (${bad#"$WORK"/}): nothing ran"
  same "a CI_ROOT that is not a folder (${bad#"$WORK"/}): no step is named as failed" untouched "$(cat "$root/failed")"
done

# -- a listed folder that does not exist fails the shellcheck step --
newtree
printf '%s\n' "$b/test-aaa.sh" 'no-such-folder/' >"$root/list.txt"
run "$root" --only shellcheck
rc_is 'a listed folder that does not exist: shellcheck fails' 1
if grep -qxF 'no folder at no-such-folder/' "$root/err"; then pass 'a listed folder that does not exist: the message names it'; else fail 'a listed folder that does not exist: the message names it'; show <"$root/err"; fi
if grep -qxF 'FAILED STEP: shellcheck' "$root/err"; then pass 'a listed folder that does not exist: the step is named'; else fail 'a listed folder that does not exist: the step is named'; show <"$root/err"; fi
log_is 'a listed folder that does not exist: shellcheck is not called'

# -- a relative CI_LIST and CI_FAILED_STEP_FILE mean the caller's folder --
# the caller's folder is neither CI_ROOT nor the folder of the tree's list;
# CI_ROOT holds a list and a file of the same names, which must stay unread
# and unwritten.
newtree
caller=$WORK/caller$count
mkdir -p "$caller"
printf '%s\n' "$b/test-bbb.sh" >"$caller/mine.txt"
printf '%s\n' "$b/test-aaa.sh" >"$root/mine.txt"
printf 'in the tree\n' >"$root/name.txt"
: >"$root/log"
(cd "$caller" && env "PATH=$root/fakebin:$PATH" "CI_ROOT=$root" "CI_LIST=mine.txt" "CI_FAILED_STEP_FILE=name.txt" "CI_TEST_LOG=$root/log" "CI_TEST_FAIL=suite-bbb" "$BASH" "$SCRIPT" --only shell-suites) >"$root/out" 2>"$root/err"
rc=$?
rc_is 'a relative CI_LIST and CI_FAILED_STEP_FILE: the suite fails, exit 1' 1
log_is 'a relative CI_LIST is the caller'"'"'s list, not the tree'"'"'s' suite-bbb
same 'a relative CI_FAILED_STEP_FILE is written in the caller'"'"'s folder' "shell-suites ($b/test-bbb.sh)" "$(cat "$caller/name.txt" 2>/dev/null)"
same 'a relative CI_FAILED_STEP_FILE is not written under CI_ROOT' 'in the tree' "$(cat "$root/name.txt")"

# -- the defaults: CI_ROOT is the script's parent's parent --
newtree
mkdir -p "$root/$b"
cp "$SCRIPT" "$root/$b/ci-checks.sh"
printf '%s\n' "$b/test-bbb.sh" >"$root/release/published-paths.txt"
unset CI_ROOT CI_LIST CI_FAILED_STEP_FILE CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC
: >"$root/log"
(cd "$WORK" && env "PATH=$root/fakebin:$PATH" "CI_TEST_LOG=$root/log" "$BASH" "$root/$b/ci-checks.sh" --only shell-suites) >"$root/out" 2>"$root/err"
rc=$?
rc_is 'with no CI_ROOT the script'"'"'s own tree is the root: exit 0' 0
log_is 'with no CI_ROOT the script'"'"'s own tree and list are used' suite-bbb
# a relative CI_ROOT works from the caller's folder.
: >"$root/log"
(cd "$WORK" && env "PATH=$root/fakebin:$PATH" "CI_ROOT=${root#"$WORK"/}" "CI_LIST=$root/list.txt" "CI_TEST_LOG=$root/log" "$BASH" "$SCRIPT" --only docs-check) >"$root/out" 2>"$root/err"
rc=$?
rc_is 'a relative CI_ROOT: exit 0' 0
log_is 'a relative CI_ROOT: the step ran' docs-check

echo
if [ "$fails" -eq 0 ]; then echo "all ci-checks cases pass"; else echo "$fails ci-checks case(s) failed"; fi
[ "$fails" -eq 0 ]
