#!/usr/bin/env bash
# combine job results without treating a cancellation or absent job as a pass.
# usage: ci-version-result.sh <checks result> <checks step> <macos result>
#        <macos step> <mutations result> <summary result>
#    or: ci-version-result.sh --shards <combined result> <download outcome>
#        <marks folder>
# output: success none, or failure <step>. exit 2 on wrong argument count.
# a failed job names its step even when another job gave no answer. the
# summary fails on a missing shard too, so its failure counts only when every
# shard passed: with a shard that gave no answer and none that failed, the
# shards that ran all passed, and what is missing is that shard's result.
# --shards prints the mutations result to pass on. github gives the shards one
# combined result, and a shard that got no machine hides one that failed in
# it, so a failed shard leaves a mark of its own, and any entry of the marks
# folder is a failure. with no mark the combined result stands, unless the
# marks could not be downloaded: then a failed shard is not ruled out, and
# only a success stands.
set -u
if [ "${1:-}" = --shards ]; then
  [ $# -eq 4 ] || { echo 'ci-version-result: --shards needs three arguments' >&2; exit 2; }
  for mark in "$4"/*; do
    if [ -e "$mark" ]; then echo failure; exit 0; fi
  done
  if [ "$3" = success ] || [ "$2" = success ]; then echo "$2"; else echo failure; fi
  exit 0
fi
[ $# -eq 6 ] || { echo 'ci-version-result: needs six arguments' >&2; exit 2; }
if [ "$1" = failure ]; then
  echo "failure ${2:-setup}"
elif [ "$3" = failure ]; then
  echo "failure ${4:-setup}"
elif [ "$5" = failure ] || { [ "$5" = success ] && [ "$6" = failure ]; }; then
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
