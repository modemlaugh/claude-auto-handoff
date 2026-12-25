#!/usr/bin/env bash
# ci-report-failure — opens one issue in this repository for a step of the
# new Claude Code version workflow that failed, with the workflow's token. the
# title is "Claude Code <version>: <failed step> fails". it opens none when an
# open issue that the workflow opened already holds exactly that title, so a
# failure that stays (the next version, or a fix still to come) is reported
# once. an issue of any other account does not count.
# an empty version stands for a version that is not known (the lookup that
# finds it failed): it is written "unknown", so a lookup that keeps failing
# keeps one title, and so one open issue.
#
# usage: bin/ci-report-failure.sh <version> <failed step> <run url>
#   the version may be an empty argument; the other two may not.
#   the workflow builds the run url as
#   $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID, and
#   quotes the failed step: a name such as "shell-suites (<list entry>)"
#   holds spaces and parentheses.
# env:   GITHUB_REPOSITORY (owner/name; GitHub sets it in every step),
#        GH_TOKEN (gh reads it).
# exit:  0 = an issue was opened, or an open one of its own holds the title; 2 = a
#        missing argument, an empty step or run url, a fourth argument, or an
#        unset or empty GITHUB_REPOSITORY, before any gh call; 1 = gh failed.
#
# the script keeps to bash 3.2, the bash that macOS ships.

set -u

usage() {
  echo "ci-report-failure: $1" >&2
  echo "usage: bin/ci-report-failure.sh <version> <failed step> <run url>" >&2
  exit 2
}

[ $# -eq 3 ] || usage "needs a version, a failed step and a run url"
version=$1
step=$2
run_url=$3
[ -n "$step" ] && [ -n "$run_url" ] || usage "the step or the run url is empty"
version=${version:-unknown}
[ -n "${GITHUB_REPOSITORY:-}" ] || usage "GITHUB_REPOSITORY is not set"

title="Claude Code $version: $step fails"
body="Claude Code $version: the step \"$step\" failed.

The run: $run_url"

# the search narrows the list to titles that hold the version; the exact title
# is checked here, line by line, since a search matches words, not a title.
# github-actions is the app that the workflow's token acts as.
titles=$(gh issue list --repo "$GITHUB_REPOSITORY" --app github-actions --state open --search "$version in:title" --limit 100 --json title --jq '.[].title') || {
  echo "ci-report-failure: gh could not list the open issues" >&2
  exit 1
}
while IFS= read -r line || [ -n "$line" ]; do
  if [ "$line" = "$title" ]; then
    echo "an open issue of this workflow already has the title: $title"
    exit 0
  fi
done <<END_OF_TITLES
$titles
END_OF_TITLES

gh issue create --repo "$GITHUB_REPOSITORY" --title "$title" --body "$body" || {
  echo "ci-report-failure: gh could not open the issue" >&2
  exit 1
}
