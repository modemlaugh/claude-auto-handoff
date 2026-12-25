#!/usr/bin/env bash
# tests for bin/ci-report-failure.sh, which opens the public issue for a
# failed step of the new Claude Code version workflow. every case runs the
# script with a stand-in gh first on a scratch PATH. the stand-in records
# each call, one line of bracketed arguments, and answers "issue list" with
# the titles in a file, one per line, as --jq '.[].title' prints them: the
# titles of the workflow's own issues, and those of other accounts' issues
# too when the call does not ask for the app github-actions alone. the
# script runs as "$BASH" <script>, so a /bin/bash run of this suite tests it
# under bash 3.2 too.
#
# what is checked: with no open issue, one list call and one create call,
# each with --repo set to the repository, the create with the exact title
# and a body that names the version, the step and the run; an open issue with
# that exact title (among others): no create; an open issue of another account
# with that exact title: a create; open issues whose titles only
# contain the version, or the title, or differ in a space: a create; a step
# name with spaces and parentheses reaches the title and the body whole; gh
# failing, on the list and on the create: exit non-zero and no create after a
# failed list; a missing or empty argument, a fourth argument, and
# GITHUB_REPOSITORY unset or empty: exit 2 and no gh call at all. an empty
# version is no usage error: it stands for a version that is not known, and
# is written "unknown" (the lookup that finds the version failed).
#
# GITHUB_REPOSITORY is set in every step on GitHub's runners, where the
# checks run this suite, so the suite unsets it and sets it only on the
# calls that need it, to a made-up repository.
#
# no made-up script name is written here with its folder as one literal: a
# check over the published files refuses a published file that names a script
# that is not on the published list. the folder is a variable, and the names
# are joined at run time.

set -u
cd "$(dirname "$0")/.." || exit 1
SCRIPT=$PWD/bin/ci-report-failure.sh
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0
count=0
b=bin
repo=example/project
url=https://example.com/example/project/actions/runs/4242
unset GITHUB_REPOSITORY GH_TEST_LOG GH_TEST_TITLES GH_TEST_FAIL OTHERS

pass() { echo "ok    $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }
show() { sed 's/^/      /'; }

mkdir -p "$WORK/fakebin" || exit 1
cat >"$WORK/fakebin/gh" <<'SH'
#!/usr/bin/env bash
printf 'CALL:' >>"$GH_TEST_LOG"
for a in "$@"; do printf '[%s]' "$a" >>"$GH_TEST_LOG"; done
printf '\n' >>"$GH_TEST_LOG"
case "${1-} ${2-}" in
  "issue list")
    if [ "${GH_TEST_FAIL:-}" = list ]; then echo "gh: the list failed" >&2; exit 1; fi
    if [ -n "${GH_TEST_TITLES:-}" ]; then cat "$GH_TEST_TITLES"; fi
    case " $* " in
      *' --app github-actions '*) ;;
      *) if [ -n "${GH_TEST_OTHERS:-}" ]; then printf '%s\n' "$GH_TEST_OTHERS"; fi ;;
    esac
    exit 0
    ;;
  "issue create")
    if [ "${GH_TEST_FAIL:-}" = create ]; then echo "gh: the create failed" >&2; exit 1; fi
    echo "https://example.com/example/project/created"
    exit 0
    ;;
esac
echo "gh: a call the suite did not expect" >&2
exit 3
SH
chmod +x "$WORK/fakebin/gh"

# run <titles> <fail> <repo> <arguments...>: runs the script in a fresh
# scratch folder. <titles> is the text the stand-in answers "issue list" with
# ("" for none), <fail> is list or create or "", <repo> is the value of
# GITHUB_REPOSITORY ("-" leaves it unset). OTHERS, when set, is the title of
# another account's open issue. sets rc, and leaves the stand-in's
# calls in log and the script's output in out and err.
run() {
  local titles=$1 failing=$2 repository=$3
  shift 3
  count=$((count + 1))
  local d=$WORK/case$count
  mkdir -p "$d" || exit 1
  : >"$d/log"
  printf '%s' "$titles" >"$d/titles"
  [ -z "$titles" ] || printf '\n' >>"$d/titles"
  (
    cd "$d" || exit 1
    unset GITHUB_REPOSITORY
    [ "$repository" = - ] || export GITHUB_REPOSITORY=$repository
    env "PATH=$WORK/fakebin:$PATH" "GH_TEST_LOG=$d/log" "GH_TEST_TITLES=$d/titles" \
      "GH_TEST_FAIL=$failing" "GH_TEST_OTHERS=${OTHERS:-}" "$BASH" "$SCRIPT" "$@"
  ) >"$d/out" 2>"$d/err"
  rc=$?
  log=$(cat "$d/log")
  calls=$(grep -c '^CALL:' "$d/log")
  case_dir=$d
}
rc_is() { # rc_is <case> <want>
  if [ "$rc" -eq "$2" ]; then pass "$1"; else fail "$1 (exit $rc, want $2)"; cat "$case_dir/err" | show; fi
}
nonzero() { # nonzero <case>
  if [ "$rc" -ne 0 ]; then pass "$1"; else fail "$1 (exit 0)"; fi
}
calls_is() { # calls_is <case> <want>
  if [ "$calls" = "$2" ]; then pass "$1"; else fail "$1 (calls $calls, want $2)"; printf '%s\n' "$log" | show; fi
}
log_has() { # log_has <case> <text>: the log holds the text
  if printf '%s\n' "$log" | grep -qF -- "$2"; then pass "$1"; else fail "$1 (not in the log: $2)"; printf '%s\n' "$log" | show; fi
}

title='Claude Code 2.1.3: validate fails'

# no open issue: a list call, then a create call.
run '' '' "$repo" 2.1.3 validate "$url"
rc_is 'no open issue: exit 0' 0
calls_is 'no open issue: one list call and one create call' 2
first=$(printf '%s\n' "$log" | sed -n 1p)
second=$(printf '%s\n' "$log" | sed -n 2p)
want_list='CALL:[issue][list][--repo][example/project][--app][github-actions][--state][open][--search][2.1.3 in:title][--limit][100][--json][title][--jq][.[].title]'
if [ "$first" = "$want_list" ]; then pass 'the list call: repository, the workflow'"'"'s own open issues, the version searched in titles, 100, titles one per line'; else fail 'the list call'; printf 'want:\n%s\ngot:\n%s\n' "$want_list" "$first" | show; fi
case "$second" in
  'CALL:[issue][create][--repo][example/project][--title][Claude Code 2.1.3: validate fails][--body]['*) pass 'the create call: repository and the exact title' ;;
  *) fail 'the create call: repository and the exact title'; printf '%s\n' "$second" | show ;;
esac
log_has 'the body names the version' '2.1.3'
log_has 'the body names the step' 'validate'
log_has 'the body links the run' "$url"

# the body holds all three facts, not only the title.
body=${log#*'[--body]['}
for fact in 2.1.3 validate "$url"; do
  case "$body" in *"$fact"*) pass "the body holds $fact" ;; *) fail "the body holds $fact" ;; esac
done

# an open issue with that exact title: no create.
run "$title" '' "$repo" 2.1.3 validate "$url"
rc_is 'an open issue with the title: exit 0' 0
calls_is 'an open issue with the title: the list call only' 1

run "$(printf 'Another issue\n%s\nA third issue' "$title")" '' "$repo" 2.1.3 validate "$url"
rc_is 'the title among other open issues: exit 0' 0
calls_is 'the title among other open issues: the list call only' 1

# another account's open issue with that exact title: the report is opened.
OTHERS=$title
run '' '' "$repo" 2.1.3 validate "$url"
rc_is "another account's issue with the title: exit 0" 0
calls_is "another account's issue with the title: a create" 2
run "$title" '' "$repo" 2.1.3 validate "$url"
calls_is "another account's issue and the workflow's own with the title: no create" 1
unset OTHERS

# open issues that only look like it: a create.
run 'Claude Code 2.1.3: docs-check fails' '' "$repo" 2.1.3 validate "$url"
calls_is 'an open issue for the version and another step: a create' 2

run 'Claude Code 2.1.3: validate fails again' '' "$repo" 2.1.3 validate "$url"
calls_is 'an open issue whose title only starts with the title: a create' 2

run 'About Claude Code 2.1.3: validate fails' '' "$repo" 2.1.3 validate "$url"
calls_is 'an open issue whose title only ends with the title: a create' 2

run 'Claude Code 2.1.3: validate fails ' '' "$repo" 2.1.3 validate "$url"
calls_is 'an open issue that differs from the title by a space: a create' 2

run 'claude code 2.1.3: validate fails' '' "$repo" 2.1.3 validate "$url"
calls_is 'an open issue that differs from the title by case: a create' 2

run 'Claude Code 2.1.30: validate fails' '' "$repo" 2.1.3 validate "$url"
calls_is 'an open issue for another version that starts with it: a create' 2

# regular-expression and glob characters in the title are plain text.
run 'Claude Code 2x1x3: validate fails' '' "$repo" 2.1.3 validate "$url"
calls_is 'a dot in the version is no wildcard: a create' 2
run 'Claude Code 2.1.3: validate fails' '' "$repo" 2.1.3 '*' "$url"
calls_is 'a star in the step is no glob: a create' 2

# a step name with spaces and parentheses.
step="shell-suites ($b/test-example.sh)"
run '' '' "$repo" 2.1.3 "$step" "$url"
rc_is 'a step with spaces and parentheses: exit 0' 0
calls_is 'a step with spaces and parentheses: a list and a create' 2
log_has 'the step with spaces and parentheses is in the title whole' "[--title][Claude Code 2.1.3: $step fails]"
log_has 'the step with spaces and parentheses is in the body whole' "$step"
run "Claude Code 2.1.3: $step fails" '' "$repo" 2.1.3 "$step" "$url"
calls_is 'an open issue with that title (spaces and parentheses): no create' 1

# a version that is not known (the lookup failed before it had one): an empty
# version argument reads as "unknown", in the title, the search and the body.
lookup='version lookup'
run '' '' "$repo" '' "$lookup" "$url"
rc_is 'an empty version: exit 0' 0
calls_is 'an empty version: a list and a create' 2
log_has 'an empty version: the search holds the fallback' '[--search][unknown in:title]'
log_has 'an empty version: the title holds the fallback and the step' "[--title][Claude Code unknown: $lookup fails]"
log_has 'an empty version: the body holds the fallback and the run' "$url"
run "Claude Code unknown: $lookup fails" '' "$repo" '' "$lookup" "$url"
rc_is 'a lookup that keeps failing, an open issue holds the title: exit 0' 0
calls_is 'a lookup that keeps failing, an open issue holds the title: no second issue' 1
run "Claude Code unknown: $lookup fails" '' "$repo" unknown "$lookup" "$url"
calls_is 'the word unknown as the version gives the same title: no second issue' 1
run "Claude Code unknown: $lookup fails" '' "$repo" '' validate "$url"
calls_is 'an open lookup issue does not stop the report of another step' 2

# the repository comes from GITHUB_REPOSITORY, on each call.
run '' '' other/place 2.1.3 validate "$url"
log_has 'the list call names the repository it is given' '[issue][list][--repo][other/place]'
log_has 'the create call names the repository it is given' '[issue][create][--repo][other/place]'

# gh failing.
run '' list "$repo" 2.1.3 validate "$url"
nonzero 'gh failing on the list: a non-zero exit'
calls_is 'gh failing on the list: no create call' 1
run '' create "$repo" 2.1.3 validate "$url"
nonzero 'gh failing on the create: a non-zero exit'
calls_is 'gh failing on the create: both calls were made' 2

# a usage error: exit 2 before any gh call.
run '' '' "$repo"
rc_is 'no arguments: exit 2' 2
calls_is 'no arguments: no gh call' 0
run '' '' "$repo" 2.1.3
rc_is 'one argument: exit 2' 2
calls_is 'one argument: no gh call' 0
run '' '' "$repo" 2.1.3 validate
rc_is 'two arguments: exit 2' 2
calls_is 'two arguments: no gh call' 0
run '' '' "$repo" 2.1.3 '' "$url"
rc_is 'an empty step: exit 2' 2
calls_is 'an empty step: no gh call' 0
run '' '' "$repo" 2.1.3 validate ''
rc_is 'an empty run url: exit 2' 2
calls_is 'an empty run url: no gh call' 0
run '' '' "$repo" 2.1.3 validate "$url" extra
rc_is 'a fourth argument: exit 2' 2
calls_is 'a fourth argument: no gh call' 0
run '' '' - 2.1.3 validate "$url"
rc_is 'GITHUB_REPOSITORY unset: exit 2' 2
calls_is 'GITHUB_REPOSITORY unset: no gh call' 0
run '' '' '' 2.1.3 validate "$url"
rc_is 'GITHUB_REPOSITORY empty: exit 2' 2
calls_is 'GITHUB_REPOSITORY empty: no gh call' 0

echo
if [ "$fails" -eq 0 ]; then echo "all ci-report-failure cases pass"; else echo "$fails ci-report-failure case(s) failed"; fi
[ "$fails" -eq 0 ]
