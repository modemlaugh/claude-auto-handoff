#!/usr/bin/env bash
# ci-checks — the checks that a pull request, and each new Claude Code
# version, must pass, in one script that the workflow in
# .github/workflows/checks.yml runs. before each step it prints "STEP <name>". on
# the first failure it prints "FAILED STEP: <name>" on stderr, writes <name>
# to the file CI_FAILED_STEP_FILE names (one line, replacing what the file
# held; only when that is set) and exits 1. the step names are an interface:
# a caller reads them from the file, so they do not change.
#
# steps, in order:
#   - validate: claude plugin validate --strict, on the plugin and on the
#     marketplace
#   - unit-tests: claude plugin test handoff
#   - mutation-list: the quick pass of the mutation gate (--apply-only)
#   - shell-suites: each shell suite on the published list, in the list's
#     order, except the gate and the type check's suite; a failure names
#     itself: "shell-suites (<list entry>)"
#   - docs-check: python3 bin/docs-check.py
#   - shellcheck: every published file whose name ends in .sh, in one call
#   - type-check: only with --type-check: the type check, then its suite. it
#     needs Claude Code's own declarations, which Claude Code writes only in
#     a session that has loaded its plugin-authoring skill, so a runner with
#     no login cannot run it
#   - mutation-gate: only with --mutation-gate: the mutation gate
#
# usage: bin/ci-checks.sh [--mutation-gate] [--type-check] [--only <step>]
#   --only <step> runs that step and nothing else, whichever step it is
#   (type-check and mutation-gate included, with no other flag); the two
#   flags then change nothing.
# env:   CI_ROOT (the tree to check; default: the repository this script is
#        in), CI_LIST (the published list; default
#        $CI_ROOT/release/published-paths.txt), CI_FAILED_STEP_FILE (above).
#        every step runs from CI_ROOT. a blank line and a line that starts
#        with # are skipped in the list, and a line that ends in / is a
#        folder.
# exit:  0 = every step passed; 1 = a step failed; 2 = a usage error, or no
#        published list.
#
# the script keeps to bash 3.2, the bash that macOS ships.

set -u
# cd looks a relative name up through an exported CDPATH, and prints the
# folder it found: this script's cds take each name as it is.
unset CDPATH
# no step opens a connection for telemetry or updates (measured: with this
# set, the plugin's tests open none).
export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1

usage() {
  [ $# -eq 0 ] || echo "ci-checks: $1" >&2
  echo "usage: bin/ci-checks.sh [--mutation-gate] [--type-check] [--only <step>]" >&2
  exit 2
}

all_steps="validate unit-tests mutation-list shell-suites docs-check shellcheck type-check mutation-gate"
mutation_gate=0
type_check=0
only_set=0
only=
while [ $# -gt 0 ]; do
  case "$1" in
    --mutation-gate) mutation_gate=1; shift ;;
    --type-check) type_check=1; shift ;;
    --only)
      [ $# -ge 2 ] || usage "--only needs a step name"
      only_set=1
      only=$2
      shift 2
      ;;
    *) usage "unknown argument: $1" ;;
  esac
done
if [ "$only_set" = 1 ]; then
  known=0
  for name in $all_steps; do
    if [ "$name" = "$only" ]; then known=1; fi
  done
  [ "$known" = 1 ] || usage "unknown step: $only"
fi

# the tree, the list and the failed-step file, as absolute paths: every step
# runs from the tree's folder, and a relative name means the caller's folder.
root=$(cd "${CI_ROOT:-$(dirname "$0")/..}" 2>/dev/null && pwd) || { echo "no folder at ${CI_ROOT:-$(dirname "$0")/..}" >&2; exit 2; }
list=${CI_LIST:-$root/release/published-paths.txt}
case "$list" in /*) ;; *) list=$PWD/$list ;; esac
failed_file=${CI_FAILED_STEP_FILE:-}
case "$failed_file" in '' | /*) ;; *) failed_file=$PWD/$failed_file ;; esac
[ -f "$list" ] || { echo "no published list at $list" >&2; exit 2; }
cd "$root" || exit 2

entries=()
while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in '' | '#'*) continue ;; esac
  entries+=("$line")
done <"$list"

failed=
fail_run() { # fail_run <name>: the name goes to stderr and to the file
  [ -z "$failed_file" ] || printf '%s\n' "$1" >"$failed_file"
  echo "FAILED STEP: $1" >&2; exit 1
}

step_validate() {
  claude plugin validate --strict handoff && claude plugin validate --strict .
}
step_unit_tests() {
  claude plugin test handoff
}
step_mutation_list() {
  bin/test-auto-handoff-mutations.sh --apply-only
}
step_shell_suites() {
  local suite
  for suite in ${entries[@]+"${entries[@]}"}; do
    case "$suite" in bin/test-*.sh) ;; *) continue ;; esac
    # the gate has its own step and flag, and the type check's suite needs
    # the declarations that only a signed-in session writes.
    case "$suite" in
      bin/test-auto-handoff-mutations.sh) continue ;;
      bin/test-typecheck.sh) continue ;;
    esac
    echo "SUITE $suite"
    if ! bash "$suite"; then
      failed="shell-suites ($suite)"
      return 1
    fi
  done
}
step_docs_check() {
  python3 bin/docs-check.py
}
step_shellcheck() {
  local item found sorted file
  local files=()
  found=
  for item in ${entries[@]+"${entries[@]}"}; do
    case "$item" in
      */)
        [ -d "$item" ] || { echo "no folder at $item" >&2; return 1; }
        found="$found
$(find "${item%/}" -type f -name '*.sh')"
        ;;
      *.sh) found="$found
$item" ;;
    esac
  done
  sorted=$(printf '%s\n' "$found" | grep . | LC_ALL=C sort -u)
  [ -n "$sorted" ] || return 0
  while IFS= read -r file; do
    files+=("$file")
  done <<EOF
$sorted
EOF
  shellcheck "${files[@]}"
}
step_type_check() {
  bin/typecheck.sh && bash bin/test-typecheck.sh
}
step_mutation_gate() {
  bin/test-auto-handoff-mutations.sh
}

selected="validate unit-tests mutation-list shell-suites docs-check shellcheck"
if [ "$type_check" = 1 ]; then selected="$selected type-check"; fi
if [ "$mutation_gate" = 1 ]; then selected="$selected mutation-gate"; fi
if [ "$only_set" = 1 ]; then selected=$only; fi

for step in $selected; do
  echo "STEP $step"
  failed=
  if ! "step_${step//-/_}"; then
    fail_run "${failed:-$step}"
  fi
done
echo "all steps passed"
