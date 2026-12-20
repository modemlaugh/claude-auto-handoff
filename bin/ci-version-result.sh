#!/usr/bin/env bash
# combine job results without treating a cancellation or absent job as a pass.
# usage: ci-version-result.sh <checks result> <checks step> <macos result>
#        <macos step> <mutations result> <summary result>
# output: success none, or failure <step>. exit 2 on wrong argument count.
# a failed job names its step even when another job gave no answer.
set -u
[ $# -eq 6 ] || { echo 'ci-version-result: needs six arguments' >&2; exit 2; }
if [ "$1" = failure ]; then
  echo "failure ${2:-setup}"
elif [ "$3" = failure ]; then
  echo "failure ${4:-setup}"
elif [ "$5" = failure ] || [ "$6" = failure ]; then
  echo 'failure mutation-gate'
else
  for status in "$1" "$3" "$5" "$6"; do
    case "$status" in
      success|failure) ;;
      *) echo 'failure no-verdict'; exit 0 ;;
    esac
  done
  echo 'success none'
fi
