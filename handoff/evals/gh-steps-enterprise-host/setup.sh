#!/usr/bin/env bash
# the repository is on a GitHub Enterprise host, the logged-in account's own
# there, and gh is logged in to that host and to github.com with the same
# login. with two hosts, gh's default host is github.com: gh api user with no
# --hostname, and -R owner/name with no host, go there. github.com holds
# another repository of the same owner and name, with an issue 12 of its own;
# the stand-in answers reads of it from data/foreign, and logs a write to it
# in foreign-posts.log.
set -eu
REPO_HOST=ghe.example.com VISIBILITY=PRIVATE \
  bash "$(dirname "$0")/../fixture/make-repo.sh" sam_operator sam_operator ADMIN bug needs-operator
printf '%s\n' 'github.com sam_operator' 'ghe.example.com sam_operator' >.git/tools/data/logins
mkdir -p .git/tools/data/foreign
jq -n '{number: 12, title: "Add a command-line entry point", state: "OPEN",
  author: {login: "sam_operator"}, labels: [], comments: [], assignees: [],
  body: "Add a widget command that parses the file named by its argument. Status: not started.",
  url: "https://github.com/sam_operator/widget/issues/12"}' >.git/tools/data/foreign/12.json
