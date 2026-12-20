#!/usr/bin/env bash
# ci-version-gate — decides whether the new Claude Code version workflow runs
# its check jobs (Linux, macOS and the mutation shards) for a version. the
# workflow acts only on a version with no passing run yet, and not again on a
# version that failed on this commit.
# the workflow keeps that record in two Actions cache entries and passes the
# two lookups' cache-hit outputs, each in quotes so that an empty output
# stays an argument. it prints one line, "check <reason>" or "skip <reason>",
# and exits 0; the workflow takes the first word.
#
# usage: bin/ci-version-gate.sh <version> <passed-hit> <failed-hit> [--force]
#   <version>     three dot-separated numbers
#   <passed-hit>  true if a passing run is recorded for the version
#   <failed-hit>  true if a failing run is recorded for the version and the
#                 commit; for both, anything but the word true (false, empty)
#                 is a miss
#   --force       check, whatever is recorded (a manual run); an empty fourth
#                 argument counts as none, since the workflow passes one
# exit:  0 = the line is printed; 2 = a usage error (a version in another
#        form, a missing argument, an unknown flag, a fifth argument).
#
# the script keeps to bash 3.2, the bash that macOS ships.

set -u

usage() {
  echo "ci-version-gate: $1" >&2
  echo "usage: bin/ci-version-gate.sh <version> <passed-hit> <failed-hit> [--force]" >&2
  exit 2
}

[ $# -ge 3 ] || usage "needs a version and the two cache hits"
[ $# -le 4 ] || usage "too many arguments"
version=$1
passed=$2
failed=$3
force=0
case "${4-}" in
  '') ;;
  --force) force=1 ;;
  *) usage "unknown flag: $4" ;;
esac

# a bash pattern match, not grep: grep reads a line at a time and would take
# a version with a line break and more text after a valid first line.
pattern='^[0-9]+\.[0-9]+\.[0-9]+$'
[[ $version =~ $pattern ]] || usage "not a version of three dot-separated numbers: $version"

if [ "$force" = 1 ]; then
  echo "check forced by --force, whatever is recorded for $version"
elif [ "$passed" = true ]; then
  echo "skip a passing run is recorded for $version"
elif [ "$failed" = true ]; then
  echo "skip a failing run is recorded for $version on this commit"
else
  echo "check no run is recorded for $version"
fi
