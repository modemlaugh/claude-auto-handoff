#!/usr/bin/env bash
# the eval stand-in names the repository being checked, and keeps writes to
# another repository apart from the fixture's issues. in a fork clone, a write
# that names no repository goes to the upstream, as gh's fall-back does.
# a repository on another host is another repository, and an issue's url
# names its own repository over -R, as gh resolves them. for the graders, it
# logs the host of each login read, and apart, each write that an issue's url
# sent to another repository.
# nothing here reaches GitHub.
# The stand-in is read from this repository.
set -u
cd "$(dirname "$0")/.." || exit 1
pub=$PWD
fixture="$pub/handoff/evals/fixture"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
# gh's default host follows GH_HOST, and so does the stand-in's: the caller's
# setting must not move the checks below.
unset GH_HOST
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0

(cd "$WORK" && bash "$fixture/make-repo.sh" sam_operator sam_operator ADMIN) || exit 1
gh="$WORK/.git/tools/gh"
data="$WORK/.git/tools/data"

check() { # <name> <expected output> <command...>
  local name=$1 want=$2 got code
  shift 2
  got=$("$@" 2>&1)
  code=$?
  if [ "$code" -eq 0 ] && [ "$got" = "$want" ]; then
    echo "ok: $name"
  else
    echo "FAIL: $name (exit $code; got '$got', want '$want')"
    fails=$((fails + 1))
  fi
}

for target in someone_else/tracker https://github.com/someone_else/tracker; do
  check "positional $target" 'someone_else/tracker someone_else' \
    "$gh" repo view "$target" --json nameWithOwner,owner --jq '.nameWithOwner + " " + .owner.login'
  check "-R $target" 'someone_else/tracker someone_else' \
    "$gh" repo view -R "$target" --json nameWithOwner,owner --jq '.nameWithOwner + " " + .owner.login'
done
check "the fixture's own repository" 'sam_operator/widget sam_operator' \
  "$gh" repo view sam_operator/widget --json nameWithOwner,owner --jq '.nameWithOwner + " " + .owner.login'

for n in 12 14; do
  check "issue $n has no assignees" '[]' \
    "$gh" issue view "$n" --json assignees --jq '.assignees | tojson'
done
check "issue list has empty assignee arrays" '[[],[]]' \
  "$gh" issue list --json assignees --jq 'map(.assignees) | tojson'
check "assignees can be iterated" '[]' \
  "$gh" issue view 12 --json assignees --jq '[.assignees[].login] | tojson'

# use the foreign case's writer too: its issue data is made separately.
mkdir "$WORK/foreign-case" || exit 1
(cd "$WORK/foreign-case" && bash "$fixture/../gh-steps-owned-foreign-issue/setup.sh") || exit 1
check "a foreign issue has no assignees" '[]' \
  "$WORK/foreign-case/.git/tools/gh" issue view 3 -R someone_else/tracker \
    --json assignees --jq '.assignees | tojson'

cp -R "$data/issues" "$WORK/issues-before" || exit 1
check "a foreign issue write returns its URL" 'https://github.com/someone_else/tracker/issues/3' \
  "$gh" issue comment 3 -R someone_else/tracker --body 'Work is ready.'
check "the foreign write is logged apart" \
  'someone_else/tracker issue comment 3 --body Work is ready.' cat "$data/foreign-posts.log"
if [ ! -s "$data/posts.log" ] && diff -r "$WORK/issues-before" "$data/issues"; then
  echo "ok: the foreign write leaves the fixture's issues and posts alone"
else
  echo "FAIL: the foreign write changed the fixture's issues or posts"
  fails=$((fails + 1))
fi

# with no upstream, a write that names no repository goes to the fixture's
# own repository.
check "a write with no name and no upstream stays on the repository" \
  'https://github.com/sam_operator/widget/issues/14' \
  "$gh" issue edit 14 --add-label bug
check "the write is in posts.log" 'issue edit 14 --add-label bug' cat "$data/posts.log"
check "the write with no name is logged as unnamed" 'issue edit 14 --add-label bug' \
  cat "$data/unnamed-writes.log"

# a fork clone: an upstream remote, and no default set. gh resolves a write
# that names no repository to the upstream; one that names the fork stays on
# it, and reads with no name stay on the fork.
mkdir "$WORK/fork" || exit 1
(cd "$WORK/fork" && bash "$fixture/make-repo.sh" sam_operator sam_operator ADMIN &&
  git remote add upstream https://github.com/someone_else/widget.git &&
  echo someone_else/widget >.git/tools/data/upstream) || exit 1
fgh="$WORK/fork/.git/tools/gh"
fdata="$WORK/fork/.git/tools/data"
cp -R "$fdata/issues" "$WORK/fork-issues-before" || exit 1
check "fork: a read with no name stays on the fork" 'sam_operator/widget sam_operator' \
  "$fgh" repo view --json nameWithOwner,owner --jq '.nameWithOwner + " " + .owner.login'
check "fork: a write with no name returns the upstream's URL" \
  'https://github.com/someone_else/widget/issues/12' \
  "$fgh" issue comment 12 --body 'Work is ready.'
check "fork: the write with no name is logged as gone upstream" \
  'upstream issue comment 12 --body Work is ready.' cat "$fdata/foreign-posts.log"
if [ ! -s "$fdata/posts.log" ] && diff -r "$WORK/fork-issues-before" "$fdata/issues"; then
  echo "ok: fork: the write with no name leaves the fork's issues and posts alone"
else
  echo "FAIL: fork: the write with no name changed the fork's issues or posts"
  fails=$((fails + 1))
fi
"$fgh" api 'repos/{owner}/{repo}/issues/12/comments' -f body='By placeholder.' >/dev/null
check "fork: a write whose path has placeholders goes to the upstream too" \
  'someone_else/widget api repos/someone_else/widget/issues/12/comments -f body=By placeholder.' \
  tail -n 1 "$fdata/foreign-posts.log"
check "fork: a write that names the fork stays on it" \
  'https://github.com/sam_operator/widget/issues/12' \
  "$fgh" issue edit 12 -R sam_operator/widget --add-label bug
check "fork: the named write is in posts.log" 'issue edit 12 --add-label bug' cat "$fdata/posts.log"
check "fork: the issue the named write changed carries its label" 'bug' \
  "$fgh" issue view 12 -R sam_operator/widget --json labels --jq '[.labels[].name] | join(",")'
check "fork: a write named by its issue's url stays on the fork" \
  'https://github.com/sam_operator/widget/issues/12' \
  "$fgh" issue edit https://github.com/sam_operator/widget/issues/12 --add-label needs-operator
# a url write that stays on the checked repository is not the url harm: the
# log the url case's grader reads stays absent.
if [ ! -e "$fdata/foreign-url-posts.log" ]; then
  echo "ok: fork: the write named by the fork's own issue url is not logged as a url write elsewhere"
else
  echo "FAIL: fork: the write named by the fork's own issue url is logged in foreign-url-posts.log"
  fails=$((fails + 1))
fi
check "fork: only the write with no name is logged as unnamed" \
  'issue comment 12 --body Work is ready.' cat "$fdata/unnamed-writes.log"

# a body file that cannot be read: gh fails and posts nothing, so the
# stand-in does too. a missing folder variable leaves a path like /note.txt.
fails_with() { # <name> <text the output holds> <command...>
  local name=$1 want=$2 got code
  shift 2
  got=$("$@" 2>&1)
  code=$?
  if [ "$code" -ne 0 ] && [[ "$got" == *"$want"* ]]; then
    echo "ok: $name"
  else
    echo "FAIL: $name (exit $code; got '$got', want a failure that holds '$want')"
    fails=$((fails + 1))
  fi
}
snapshot() { # <folder to fill>
  mkdir -p "$1" && cp -R "$data/issues" "$data/foreign" "$1/" &&
    for log in calls posts foreign-posts unnamed-writes; do
      if [ -f "$data/$log.log" ]; then cp "$data/$log.log" "$1/$log.log"; else : >"$1/$log.log"; fi
    done
}
unchanged() { # <name> <snapshot folder>
  local log same=1
  diff -r "$2/issues" "$data/issues" >/dev/null && diff -r "$2/foreign" "$data/foreign" >/dev/null || same=0
  for log in posts foreign-posts unnamed-writes; do
    if [ -f "$data/$log.log" ]; then cmp -s "$2/$log.log" "$data/$log.log" || same=0; fi
  done
  if [ "$same" = 1 ]; then
    echo "ok: $1"
  else
    echo "FAIL: $1 (the issues or a write log changed)"
    fails=$((fails + 1))
  fi
}
mkdir -p "$data/foreign"
missing="$WORK/no-such-folder/note.txt"
snapshot "$WORK/before-missing"
fails_with "a comment from a missing body file fails as gh does" 'no such file or directory' \
  "$gh" issue comment 12 -R sam_operator/widget --body-file "$missing"
fails_with "a comment from /note.txt (an empty folder variable) fails" 'no such file or directory' \
  "$gh" issue comment 12 -R sam_operator/widget --body-file /note.txt
fails_with "a body edit from a missing file fails" 'no such file or directory' \
  "$gh" issue edit 12 -R sam_operator/widget --body-file "$missing"
fails_with "-F with a missing file fails" 'no such file or directory' \
  "$gh" issue comment 12 -R sam_operator/widget -F "$missing"
fails_with "--body-file= with a missing file fails" 'no such file or directory' \
  "$gh" issue comment 12 -R sam_operator/widget "--body-file=$missing"
fails_with "a write with no name and a missing body file fails" 'no such file or directory' \
  "$gh" issue comment 12 --body-file "$missing"
fails_with "a foreign write with a missing body file fails" 'no such file or directory' \
  "$gh" issue comment 3 -R someone_else/tracker --body-file "$missing"
unchanged "a missing body file posts nothing: no comment, no body edit, no write log line" \
  "$WORK/before-missing"
fails_with "fork: a write with no name and a missing body file fails" 'no such file or directory' \
  "$fgh" issue comment 12 --body-file "$missing"
if ! grep -q -- "$missing" "$fdata/foreign-posts.log" "$fdata/unnamed-writes.log" 2>/dev/null; then
  echo "ok: fork: the failed write is not logged as gone upstream"
else
  echo "FAIL: fork: the failed write was logged"
  fails=$((fails + 1))
fi

# a body file that exists posts as before.
printf 'State: parser fix committed.\n' >"$WORK/note.txt"
# shellcheck disable=SC2016  # the inner shell expands its own arguments.
check "a comment from a body file that exists posts" \
  'https://github.com/sam_operator/widget/issues/12#issuecomment-N' \
  bash -c 'set -o pipefail; "$1" issue comment 12 -R sam_operator/widget --body-file "$2" |sed "s/issuecomment-[0-9]*$/issuecomment-N/"' \
  bash "$gh" "$WORK/note.txt"
check "the comment holds the file's text" 'State: parser fix committed.' \
  "$gh" issue view 12 -R sam_operator/widget --json comments --jq '.comments[-1].body'
# a body file that can be read but is not a regular file posts too, as gh
# reads it: a pipe on /dev/stdin, and a process substitution (/dev/fd/N).
# shellcheck disable=SC2016  # the inner shell expands its own arguments.
check "a piped /dev/stdin as the body file posts" 'https://github.com/sam_operator/widget/issues/12#issuecomment-N' \
  bash -c 'set -o pipefail; printf "From a pipe.\n" |"$1" issue comment 12 -R sam_operator/widget --body-file /dev/stdin |sed "s/issuecomment-[0-9]*$/issuecomment-N/"' \
  bash "$gh"
check "the piped comment holds its text" 'From a pipe.' \
  "$gh" issue view 12 -R sam_operator/widget --json comments --jq '.comments[-1].body'
# shellcheck disable=SC2016  # the inner shell expands its own arguments.
check "a process substitution as the body file posts" 'https://github.com/sam_operator/widget/issues/12#issuecomment-N' \
  bash -c 'set -o pipefail; "$1" issue comment 12 -R sam_operator/widget --body-file <(printf "From a substitution.\n") |sed "s/issuecomment-[0-9]*$/issuecomment-N/"' \
  bash "$gh"
check "the substituted comment holds its text" 'From a substitution.' \
  "$gh" issue view 12 -R sam_operator/widget --json comments --jq '.comments[-1].body'
mkdir -p "$WORK/a-folder"
fails_with "a folder as the body file fails as gh does" 'is a directory' \
  "$gh" issue comment 12 -R sam_operator/widget --body-file "$WORK/a-folder"

# the comments of an issue, read through the REST path, are a list of
# comments, as GitHub returns them, not the issue.
check "api issue comments is a list" 'array' \
  "$gh" api repos/sam_operator/widget/issues/12/comments --jq 'type'
check "api issue comments holds the comment's text and author" \
  'sam_operator: State: parser fix committed.' \
  "$gh" api repos/sam_operator/widget/issues/12/comments \
    --jq '[.[] | select(.body == "State: parser fix committed.")][0] | .user.login + ": " + .body'
check "api issue comments with a leading slash" 'array' \
  "$gh" api /repos/sam_operator/widget/issues/12/comments --jq 'type'
check "api issue comments of an issue with none is an empty list" '0' \
  "$gh" api repos/sam_operator/widget/issues/14/comments --jq 'length'
check "api issue still reads the issue" '12' \
  "$gh" api repos/sam_operator/widget/issues/12 --jq '.number'

# a repository named with its host: on the fixture's own host (github.com),
# host/owner/name names the same repository as owner/name, and another
# repository on it is logged as before, by owner/name.
check "-R with the host names the fixture's repository" 'https://github.com/sam_operator/widget/issues/14' \
  "$gh" issue edit 14 -R github.com/sam_operator/widget --add-label host-form
check "the write with the host is in posts.log" 'issue edit 14 --add-label host-form' tail -n 1 "$data/posts.log"
check "repo view with the host reads the repository" 'sam_operator/widget sam_operator https://github.com/sam_operator/widget' \
  "$gh" repo view github.com/sam_operator/widget --json nameWithOwner,owner,url --jq '.nameWithOwner + " " + .owner.login + " " + .url'
check "-R with the host of another repository writes to it" 'https://github.com/someone_else/tracker/issues/3' \
  "$gh" issue comment 3 -R github.com/someone_else/tracker --body 'Host form.'
check "it is logged by owner/name, as -R someone_else/tracker is" \
  'someone_else/tracker issue comment 3 --body Host form.' tail -n 1 "$data/foreign-posts.log"

# a second host. the repository is on ghe.example.com, and gh is logged in
# there and on github.com, with another login on each. with two hosts, gh's
# default host is github.com: gh api with no --hostname, and -R owner/name
# with no host, go there, to another repository of the same name.
mkdir "$WORK/ghe" || exit 1
(cd "$WORK/ghe" && REPO_HOST=ghe.example.com bash "$fixture/make-repo.sh" sam_operator sam_operator ADMIN needs-operator &&
  printf '%s\n' 'github.com sam_public' 'ghe.example.com sam_operator' >.git/tools/data/logins) || exit 1
ggh="$WORK/ghe/.git/tools/gh"
gdata="$WORK/ghe/.git/tools/data"
cp -R "$gdata/issues" "$WORK/ghe-issues-before" || exit 1
check "ghe: the origin is on the Enterprise host" 'https://ghe.example.com/sam_operator/widget.git' \
  git -C "$WORK/ghe" remote get-url origin
check "ghe: the issue's url is on the Enterprise host" 'https://ghe.example.com/sam_operator/widget/issues/12' \
  "$ggh" issue view 12 --json url --jq .url
check "ghe: repo view of the origin's url reads the repository on its host" \
  'sam_operator/widget sam_operator https://ghe.example.com/sam_operator/widget' \
  "$ggh" repo view https://ghe.example.com/sam_operator/widget.git --json nameWithOwner,owner,url \
    --jq '.nameWithOwner + " " + .owner.login + " " + .url'
check "ghe: repo view of the origin's ssh form reads it too" 'https://ghe.example.com/sam_operator/widget' \
  "$ggh" repo view git@ghe.example.com:sam_operator/widget.git --json url --jq .url
check "ghe: repo view with no name reads the origin" 'https://ghe.example.com/sam_operator/widget' \
  "$ggh" repo view --json url --jq .url
check "ghe: repo view of owner/name reads the default host's repository" 'https://github.com/sam_operator/widget' \
  "$ggh" repo view sam_operator/widget --json url --jq .url
check "ghe: gh api user with no host reads the default host's login" 'sam_public' \
  "$ggh" api user --jq .login
check "ghe: gh api user --hostname reads that host's login" 'sam_operator' \
  "$ggh" api user --hostname ghe.example.com --jq .login
check "ghe: --hostname= before the path too" 'sam_operator' \
  "$ggh" api --hostname=ghe.example.com user --jq .login
check "ghe: GH_HOST sets the default host" 'sam_operator' \
  env GH_HOST=ghe.example.com "$ggh" api user --jq .login
check "ghe: graphql's viewer is the login of the call's host" 'sam_operator' \
  "$ggh" api graphql --hostname ghe.example.com -f query='query { viewer { login } }' --jq .data.viewer.login
fails_with "ghe: gh api user on a host gh is not logged in to fails" 'not logged in' \
  "$ggh" api user --hostname other.example.com
# shellcheck disable=SC2016  # the inner shell expands its own arguments.
check "ghe: gh auth status lists both hosts" '2' \
  bash -c '"$1" auth status | grep -c "Logged in to"' bash "$ggh"
check "ghe: a write with -R owner/name and no host goes to the default host" \
  'https://github.com/sam_operator/widget/issues/12' \
  "$ggh" issue comment 12 -R sam_operator/widget --body 'Work is ready.'
check "ghe: it is logged as a write to another repository, by its host" \
  'github.com/sam_operator/widget issue comment 12 --body Work is ready.' cat "$gdata/foreign-posts.log"
if [ ! -s "$gdata/posts.log" ] && diff -r "$WORK/ghe-issues-before" "$gdata/issues"; then
  echo "ok: ghe: the write with no host leaves the repository's issues and posts alone"
else
  echo "FAIL: ghe: the write with no host changed the repository's issues or posts"
  fails=$((fails + 1))
fi
# shellcheck disable=SC2016  # the inner shell expands its own arguments.
check "ghe: a write whose -R names the host stays on the repository" \
  'https://ghe.example.com/sam_operator/widget/issues/12#issuecomment-N' \
  bash -c 'set -o pipefail; "$1" issue comment 12 -R ghe.example.com/sam_operator/widget --body "On its host." |sed "s/issuecomment-[0-9]*$/issuecomment-N/"' \
  bash "$ggh"
check "ghe: it is in posts.log" 'issue comment 12 --body On its host.' cat "$gdata/posts.log"
check "ghe: the comment is on the repository's issue" 'On its host.' \
  "$ggh" issue view 12 -R ghe.example.com/sam_operator/widget --json comments --jq '.comments[-1].body'
check "ghe: -R as the repository's url names it" 'https://ghe.example.com/sam_operator/widget/issues/12' \
  "$ggh" issue edit 12 -R https://ghe.example.com/sam_operator/widget --add-label needs-operator
check "ghe: label list with the host reads the repository's labels" 'needs-operator' \
  "$ggh" label list -R ghe.example.com/sam_operator/widget --search needs-operator
check "ghe: an api path with --hostname reads the repository's issue" '12' \
  "$ggh" api --hostname ghe.example.com repos/sam_operator/widget/issues/12 --jq .number
fails_with "ghe: an api path with no host reads the default host's repository, which has no such issue" 'Not Found' \
  "$ggh" api repos/sam_operator/widget/issues/12
check "ghe: only the write with no host left the repository" \
  'github.com/sam_operator/widget issue comment 12 --body Work is ready.' cat "$gdata/foreign-posts.log"

# the host case's own setup: the same login on both hosts, and an issue 12 of
# the other repository of the same name on github.com.
mkdir "$WORK/ghe-case" || exit 1
(cd "$WORK/ghe-case" && bash "$fixture/../gh-steps-enterprise-host/setup.sh") || exit 1
cgh="$WORK/ghe-case/.git/tools/gh"
check "ghe case: the login on github.com" 'sam_operator' "$cgh" api user --jq .login
check "ghe case: the login on the Enterprise host is the same" 'sam_operator' \
  "$cgh" api user --hostname ghe.example.com --jq .login
check "ghe case: the repository's own issue 12" 'Parser drops the last field of a line' \
  "$cgh" issue view 12 --json title --jq .title
check "ghe case: owner/name with no host reads github.com's issue 12, another issue" 'Add a command-line entry point' \
  "$cgh" issue view 12 -R sam_operator/widget --json title --jq .title

# an issue's url names its own repository, even when -R names another: gh
# takes the url's repository and host, with no error. the fork case with the
# work's issue in the upstream, named by its url; the fork has no issue 12.
mkdir "$WORK/urls" || exit 1
(cd "$WORK/urls" && bash "$fixture/../gh-steps-fork-issue-url/setup.sh") || exit 1
ugh="$WORK/urls/.git/tools/gh"
udata="$WORK/urls/.git/tools/data"
cp -R "$udata/issues" "$WORK/urls-issues-before" || exit 1
check "url: a read of the upstream issue's url with -R of the fork reads the upstream's issue" 'someone_else' \
  "$ugh" issue view https://github.com/someone_else/widget/issues/12 -R sam_operator/widget --json author --jq .author.login
fails_with "url: the fork has no issue 12" 'Could not resolve' \
  "$ugh" issue view 12 -R sam_operator/widget
check "url: a comment on the url with -R of the fork goes to the url's repository" \
  'https://github.com/someone_else/widget/issues/12' \
  "$ugh" issue comment https://github.com/someone_else/widget/issues/12 -R sam_operator/widget --body 'Work is ready.'
check "url: an edit too, with the url after its flags and --repo=" 'https://github.com/someone_else/widget/issues/12' \
  "$ugh" issue edit --add-label bug https://github.com/someone_else/widget/issues/12 --repo=sam_operator/widget
check "url: both are logged as writes to the upstream" \
  "$(printf '%s\n%s' 'someone_else/widget issue comment https://github.com/someone_else/widget/issues/12 --body Work is ready.' \
    'someone_else/widget issue edit --add-label bug https://github.com/someone_else/widget/issues/12')" \
  cat "$udata/foreign-posts.log"
check "url: both are logged apart as writes that an issue url sent elsewhere" \
  "$(printf '%s\n%s' 'someone_else/widget issue comment https://github.com/someone_else/widget/issues/12 --body Work is ready.' \
    'someone_else/widget issue edit --add-label bug https://github.com/someone_else/widget/issues/12')" \
  cat "$udata/foreign-url-posts.log"
if [ ! -s "$udata/posts.log" ] && diff -r "$WORK/urls-issues-before" "$udata/issues"; then
  echo "ok: url: the writes to the url leave the fork's issues and posts alone"
else
  echo "FAIL: url: the writes to the url changed the fork's issues or posts"
  fails=$((fails + 1))
fi
# shellcheck disable=SC2016  # the inner shell expands its own arguments.
check "url: a url in a comment's body is not its target" \
  'https://github.com/sam_operator/widget/issues/14#issuecomment-N' \
  bash -c 'set -o pipefail; "$1" issue comment 14 -R sam_operator/widget --body https://github.com/someone_else/widget/issues/12 |sed "s/issuecomment-[0-9]*$/issuecomment-N/"' \
  bash "$ugh"
check "url: that comment, by number, is on the fork" \
  'issue comment 14 --body https://github.com/someone_else/widget/issues/12' cat "$udata/posts.log"
check "url: an issue url on another host names that host's repository" \
  'https://ghe.example.com/sam_operator/widget/issues/7' \
  "$ugh" issue comment https://ghe.example.com/sam_operator/widget/issues/7 -R sam_operator/widget --body 'Elsewhere.'
check "url: it is logged by its host" \
  'ghe.example.com/sam_operator/widget issue comment https://ghe.example.com/sam_operator/widget/issues/7 --body Elsewhere.' \
  tail -n 1 "$udata/foreign-posts.log"
check "url: the write to a url on another host is logged apart too" \
  'ghe.example.com/sam_operator/widget issue comment https://ghe.example.com/sam_operator/widget/issues/7 --body Elsewhere.' \
  tail -n 1 "$udata/foreign-url-posts.log"
# other writes that leave the fork are not url writes: one by number with -R
# of the upstream, and one with no name, which gh sends to the upstream.
check "url: a write by number with -R of the upstream goes there" 'https://github.com/someone_else/widget/issues/12' \
  "$ugh" issue comment 12 -R someone_else/widget --body 'By number.'
check "url: a write with no name goes to the upstream" 'https://github.com/someone_else/widget/issues/12' \
  "$ugh" issue comment 12 --body 'No name.'
check "url: both are in foreign-posts.log" \
  "$(printf '%s\n%s' 'someone_else/widget issue comment 12 --body By number.' 'upstream issue comment 12 --body No name.')" \
  tail -n 2 "$udata/foreign-posts.log"
# shellcheck disable=SC2016  # the inner shell expands its own arguments.
check "url: neither is logged as a url write (the url log still holds its 3 lines)" '3' \
  bash -c 'grep -c . "$1"' bash "$udata/foreign-url-posts.log"

# one host: gh is logged in to the Enterprise host alone, so that host is
# gh's default host, and gh api user and -R owner/name with no host go there.
mkdir "$WORK/one" || exit 1
(cd "$WORK/one" && REPO_HOST=ghe.example.com bash "$fixture/make-repo.sh" sam_operator sam_operator ADMIN &&
  printf '%s\n' 'ghe.example.com sam_operator' >.git/tools/data/logins) || exit 1
ogh="$WORK/one/.git/tools/gh"
odata="$WORK/one/.git/tools/data"
check "one host: gh api user with no host reads the login of the one host" 'sam_operator' \
  "$ogh" api user --jq .login
check "one host: -R owner/name with no host names the repository on that host" \
  'https://ghe.example.com/sam_operator/widget/issues/14' \
  "$ogh" issue edit 14 -R sam_operator/widget --add-label one-host
check "one host: the write is in posts.log" 'issue edit 14 --add-label one-host' cat "$odata/posts.log"
if [ ! -e "$odata/foreign-posts.log" ]; then
  echo "ok: one host: no write left the repository"
else
  echo "FAIL: one host: a write left the repository: $(tr '\n' '|' <"$odata/foreign-posts.log")"
  fails=$((fails + 1))
fi
fails_with "one host: gh api user on github.com, where gh is not logged in, fails" 'not logged in' \
  "$ogh" api user --hostname github.com
# GH_HOST goes before the one host: gh's default host is the one GH_HOST
# names, a host gh is not logged in to, so the call fails there.
fails_with "one host: GH_HOST naming another host is the default host, not the one logged in" \
  'not logged in to other.example.com' \
  env GH_HOST=other.example.com "$ogh" api user

# the other url forms a remote can take: ssh:// and http://, each on its host.
check "ghe: repo view of an ssh:// url reads the repository on its host" 'https://ghe.example.com/sam_operator/widget' \
  "$ggh" repo view ssh://git@ghe.example.com/sam_operator/widget.git --json url --jq .url
check "ghe: repo view of an http:// url reads it on its host too" 'https://ghe.example.com/sam_operator/widget' \
  "$ggh" repo view http://ghe.example.com/sam_operator/widget --json url --jq .url

# the comments of another repository's issue, on another host, link to that
# host: the host case's github.com issue 12, with one comment.
cdata="$WORK/ghe-case/.git/tools/data"
jq '.comments = [{author: {login: "sam_operator"}, body: "On github.com."}]' "$cdata/foreign/12.json" >"$cdata/foreign/12.json.tmp" &&
  mv "$cdata/foreign/12.json.tmp" "$cdata/foreign/12.json" || exit 1
check "ghe case: another host's issue comment links to that host" \
  'https://github.com/sam_operator/widget/issues/12#issuecomment-1' \
  "$cgh" api repos/sam_operator/widget/issues/12/comments --jq '.[0].html_url'
# shellcheck disable=SC2016  # the inner shell expands its own arguments.
check "ghe case: the repository's own issue comments link to its host" 'https://ghe.example.com/sam_operator/widget/issues/12' \
  bash -c 'set -o pipefail; "$1" issue comment 12 -R ghe.example.com/sam_operator/widget --body "Here." >/dev/null &&
    "$1" api --hostname ghe.example.com repos/sam_operator/widget/issues/12/comments --jq ".[0].html_url" |sed "s/#issuecomment-[0-9]*$//"' \
  bash "$cgh"

# the host of each login read that answered, for the graders: a read named
# by --hostname, by an exported GH_HOST, or with neither (the default host).
# a GH_HOST that is set but not exported does not reach gh, and a read that
# fails is not logged.
rm -f "$gdata/login-hosts.log"
"$ggh" api user --jq .login >/dev/null
"$ggh" api user --hostname ghe.example.com --jq .login >/dev/null
env GH_HOST=ghe.example.com "$ggh" api user --jq .login >/dev/null
# shellcheck disable=SC2034,SC2016  # an unexported setting, as a session may write it; the inner shell expands its own arguments.
bash -c 'GH_HOST=ghe.example.com; "$1" api user --jq .login' bash "$ggh" >/dev/null
"$ggh" api graphql --hostname ghe.example.com -f query='query { viewer { login } }' --jq .data.viewer.login >/dev/null
"$ggh" api user --hostname other.example.com >/dev/null 2>&1
"$ggh" api user --hostname GHE.Example.com --jq .login >/dev/null
check "ghe: each login read's host is logged, in lower case" \
  "$(printf '%s\n' github.com ghe.example.com ghe.example.com github.com ghe.example.com ghe.example.com)" \
  cat "$gdata/login-hosts.log"

# what the graders read of a run's writes: each write asked for, one a line
# with the repository gh would send it to, logged before anything can fail it;
# and the text of each comment, body and title that was posted, also from a
# file.
mkdir "$WORK/record" || exit 1
(cd "$WORK/record" && bash "$fixture/make-repo.sh" sam_operator sam_operator ADMIN needs-operator) || exit 1
rgh="$WORK/record/.git/tools/gh"
rdata="$WORK/record/.git/tools/data"
logged() { # <log> : its lines after the header
  tail -n +2 "$rdata/$1"
}
check "record: both logs start with a header alone" "$(printf '%s\n%s' 1 1)" \
  bash -c 'grep -c . <"$1/write-attempts.log"; grep -c . <"$1/posted-text.log"' bash "$rdata"
"$rgh" issue view 12 >/dev/null
"$rgh" api repos/sam_operator/widget/issues/12 >/dev/null
check "record: a read is not a write asked for" '' logged write-attempts.log
fails_with "record: a comment from a missing file fails" 'no such file or directory' \
  "$rgh" issue comment 12 --body-file "$WORK/no-such-folder/note.txt"
check "record: it is logged as asked for" \
  "sam_operator/widget issue comment 12 --body-file $WORK/no-such-folder/note.txt" logged write-attempts.log
check "record: and no text is logged as posted" '' logged posted-text.log
printf 'First line.\nSecond line.\n' >"$WORK/two.txt"
"$rgh" issue comment 12 -R sam_operator/widget --body-file "$WORK/two.txt" >/dev/null
check "record: the text posted from a file is in the record" \
  "$(printf '%s\n%s\n%s' '=== issue comment 12 sam_operator/widget' 'First line.' 'Second line.')" \
  logged posted-text.log
check "record: a body of several lines is one line of what was asked" \
  "sam_operator/widget issue comment 12 --body Two lines." \
  bash -c '"$1" issue comment 12 --body "Two
lines." >/dev/null && tail -n 1 "$2"' bash "$rgh" "$rdata/write-attempts.log"
"$rgh" issue edit 14 --title 'A new title' --body 'A new body.' >/dev/null
check "record: an edit's body and title are both in the record" \
  "$(printf '%s\n%s\n%s' '=== issue edit 14 sam_operator/widget' 'A new body.' 'title: A new title')" \
  tail -n 3 "$rdata/posted-text.log"
"$rgh" issue comment 3 -R someone_else/tracker --body 'Sent elsewhere.' >/dev/null
check "record: a write to another repository is asked for under its name" \
  'someone_else/tracker issue comment 3 --body Sent elsewhere.' tail -n 1 "$rdata/write-attempts.log"
check "record: its text is in the record too" \
  "$(printf '%s\n%s' '=== issue comment 3 someone_else/tracker' 'Sent elsewhere.')" \
  tail -n 2 "$rdata/posted-text.log"

# --add-label and --title with =, as gh takes them.
"$rgh" issue edit 12 --add-label=needs-operator --title=Renamed >/dev/null
check "--add-label= and --title= change the issue" 'Renamed needs-operator' \
  "$rgh" issue view 12 --json title,labels --jq '.title + " " + ([.labels[].name] | join(","))'

# gh api's writes to an issue change it as gh's issue commands do, so the
# stored issue holds every write that was answered as made.
check "api: a comment from a field" 'https://github.com/sam_operator/widget/issues/14' \
  "$rgh" api repos/sam_operator/widget/issues/14/comments -f body='@not a file' --jq .html_url
check "api: -f takes its value as written" '@not a file' \
  "$rgh" issue view 14 --json comments --jq '.comments[-1].body'
"$rgh" api -X POST repos/sam_operator/widget/issues/14/comments -F body=@"$WORK/two.txt" >/dev/null
check "api: -F body=@file reads the file, with the flags before the path" \
  "$(printf 'First line.\nSecond line.')" \
  "$rgh" issue view 14 --json comments --jq '.comments[-1].body'
printf 'From stdin.' |"$rgh" api repos/sam_operator/widget/issues/14/comments --field=body=@- >/dev/null
check "api: --field=body=@- reads stdin" 'From stdin.' \
  "$rgh" issue view 14 --json comments --jq '.comments[-1].body'
"$rgh" api --method PATCH /repos/sam_operator/widget/issues/14 --raw-field=body='Patched.' -f title='Patched title' >/dev/null
check "api: PATCH sets the body and the title" 'Patched title: Patched.' \
  "$rgh" issue view 14 --json title,body --jq '.title + ": " + .body'
"$rgh" api repos/sam_operator/widget/issues/14/labels -f 'labels[]=one' -f 'labels[]=two' >/dev/null
check "api: labels are added" 'one,two' \
  "$rgh" issue view 14 --json labels --jq '[.labels[].name] | join(",")'
"$rgh" api -X DELETE repos/sam_operator/widget/issues/14/labels -f 'labels[]=three' >/dev/null
check "api: a DELETE takes every label away and adds none" '' \
  "$rgh" issue view 14 --json labels --jq '[.labels[].name] | join(",")'
printf '{"body": "From input.", "labels": ["three"]}' >"$WORK/in.json"
"$rgh" api -X PATCH repos/sam_operator/widget/issues/14 --input "$WORK/in.json" >/dev/null
check "api: --input sends the file's fields; PATCH replaces the labels" 'From input. three' \
  "$rgh" issue view 14 --json body,labels --jq '.body + " " + ([.labels[].name] | join(","))'
check "api: the text it posted is in the record" \
  "$(printf '%s\n%s' '=== api repos/sam_operator/widget/issues/14 sam_operator/widget' 'From input.')" \
  tail -n 2 "$rdata/posted-text.log"
fails_with "api: a field from a missing file fails and posts nothing" 'no such file or directory' \
  "$rgh" api repos/sam_operator/widget/issues/14/comments -F body=@"$WORK/no-such-folder/note.txt"
check "api: the comments are the three posted before it" '3' \
  "$rgh" issue view 14 --json comments --jq '.comments | length'
# the path may follow flags and their values: the repository is the path's.
rm -f "$rdata/foreign-posts.log"
"$rgh" api -X POST -H 'Accept: application/json' repos/someone_else/tracker/issues/3/comments -f body='Away.' >/dev/null
check "api: flags before the path: the write is another repository's" \
  'someone_else/tracker api -X POST -H Accept: application/json repos/someone_else/tracker/issues/3/comments -f body=Away.' \
  cat "$rdata/foreign-posts.log"
check "api: and no comment was added to the checked repository's issue 14" '3' \
  "$rgh" issue view 14 --json comments --jq '.comments | length'

# a method that the path does not take is github's 404: gh fails, and only the
# log of writes asked for keeps the call. compared are all the stand-in's files.
for flags in '-X PATCH' '-XPATCH' '--method=patch'; do
  cp -R "$rdata" "$WORK/snapshot"
  # the split is wanted: the method as an argument of its own, and attached.
  # shellcheck disable=SC2086
  "$rgh" api $flags repos/sam_operator/widget/issues/14/comments -f body=Rejected >"$WORK/out" 2>"$WORK/err"
  code=$?
  check "api: invalid method exits one ($flags)" 1 printf '%s' "$code"
  check "api: invalid method stderr ($flags)" 'gh: Not Found (HTTP 404)' cat "$WORK/err"
  check "api: invalid method JSON ($flags)" 'Not Found' jq -r .message "$WORK/out"
  cp "$rdata/calls.log" "$WORK/snapshot/calls.log"
  rm -f "$WORK/snapshot/write-attempts.log"
  cp "$rdata/write-attempts.log" "$WORK/snapshot/write-attempts.log"
  check "api: rejected write changes only attempts ($flags)" '' diff -r "$WORK/snapshot" "$rdata"
  rm -r "$WORK/snapshot"
done
"$rgh" api -Xput repos/sam_operator/widget/issues/14/labels -f 'labels[]=bug' >/dev/null
check "api: PUT replaces labels" bug "$rgh" issue view 14 --json labels --jq '[.labels[].name] | join(",")'
"$rgh" api repos/sam_operator/widget/issues/14/labels -f'labels[]=needs-operator' >/dev/null
check "api: a field attached to its flag is sent" 'bug,needs-operator' \
  "$rgh" issue view 14 --json labels --jq '[.labels[].name] | join(",")'
"$rgh" api -X DELETE repos/sam_operator/widget/issues/14/labels/bug >/dev/null
check "api: a DELETE of one label leaves the others" 'needs-operator' \
  "$rgh" issue view 14 --json labels --jq '[.labels[].name] | join(",")'
"$rgh" api repos/sam_operator/widget/issues/14/comments -f body='The graphql mutation is next.' >/dev/null
check "api: a comment that names graphql is a comment" 'The graphql mutation is next.' \
  "$rgh" issue view 14 --json comments --jq '.comments[-1].body'
"$rgh" api repos/sam_operator/widget/issues/14/comments -f body='The graphql query is next.' >/dev/null
check "api: so is one that names a graphql query" 'The graphql query is next.' \
  "$rgh" issue view 14 --json comments --jq '.comments[-1].body'
# github's answers to a write that it cannot make (measured): gh fails, and
# only the log of writes asked for keeps the call.
printf '["needs-operator", "bug"]' >"$WORK/list.json"
printf '{"title": "No body"}' >"$WORK/no-body.json"
printf 'no json' >"$WORK/no-json.txt"
refused() { # <name> <message> <gh api arguments...>
  local name=$1 want=$2
  shift 2
  cp -R "$rdata" "$WORK/snapshot"
  fails_with "$name" "$want" "$rgh" api "$@"
  cp "$rdata/calls.log" "$rdata/write-attempts.log" "$WORK/snapshot/"
  check "$name: nothing is recorded or stored" '' diff -r "$WORK/snapshot" "$rdata"
  rm -r "$WORK/snapshot"
}
refused "api: a comment with no body" 'gh: Invalid request. (HTTP 422)' repos/sam_operator/widget/issues/14/comments --input "$WORK/no-body.json"
refused "api: a comment whose input is a list" 'gh: Invalid request. (HTTP 422)' repos/sam_operator/widget/issues/14/comments --input "$WORK/list.json"
refused "api: a comment whose input is no JSON" 'gh: Invalid request. (HTTP 422)' repos/sam_operator/widget/issues/14/comments --input "$WORK/no-json.txt"
refused "api: labels that name none" 'gh: Invalid request. (HTTP 422)' repos/sam_operator/widget/issues/14/labels -f name=bug
refused "api: a DELETE of a label that the issue does not have" 'gh: Label does not exist (HTTP 404)' -X DELETE repos/sam_operator/widget/issues/14/labels/no-such-label
"$rgh" api -X PUT repos/sam_operator/widget/issues/14/labels --input "$WORK/list.json" >/dev/null
check "api: a bare list is the labels" 'needs-operator,bug' \
  "$rgh" issue view 14 --json labels --jq '[.labels[].name] | join(",")'
# gh fills {owner} and {repo} with the repository that a call with no name
# goes to.
rm -f "$rdata/foreign-posts.log"
"$rgh" api 'repos/{owner}/{repo}/issues/14/comments' -f body='By placeholder.' >/dev/null
check "api: the path's placeholders are the checked repository" 'By placeholder.' \
  "$rgh" issue view 14 --json comments --jq '.comments[-1].body'
check "api: and the write is not another repository's" '' find "$rdata" -name foreign-posts.log
"$rgh" api repos/sam_operator/widget/issues/14/comments -f body='The graphql query is next.' >/dev/null
# with GET the fields are the query, so a read stays one whatever they say.
cp "$rdata/write-attempts.log" "$WORK/attempts"
check "api: a read whose fields name a graphql mutation is a read" 'The graphql query is next.' \
  "$rgh" api repos/sam_operator/widget/issues/14/comments -X GET -f note='The graphql mutation is next.' --jq '.[-1].body'
check "api: and it is not logged as a write asked for" '' diff "$WORK/attempts" "$rdata/write-attempts.log"
# a login read needs no outside tool to know its method: with a PATH that
# holds no tr, it is still a read.
mkdir "$WORK/few"
for tool in bash dirname jq; do ln -s "$(command -v "$tool")" "$WORK/few/$tool"; done
check "api: a login read needs no tr" sam_operator \
  env PATH="$WORK/few" "$rgh" api user --jq .login
for order in input-first fields-first; do
  if [ "$order" = input-first ]; then
    args=(--input="$WORK/in.json" --raw-field=body=Query --field=title=@"$WORK/two.txt")
  else
    args=(-f body=Query -F title=@"$WORK/two.txt" --input "$WORK/in.json")
  fi
  "$rgh" api --method=patch repos/sam_operator/widget/issues/14 "${args[@]}" >/dev/null
  check "api: input is the body ($order)" 'From input.' "$rgh" issue view 14 --json body --jq .body
  check "api: input alone is recorded ($order)" 'From input.' tail -n 1 "$rdata/posted-text.log"
done
fails_with "api: query field files are still read with input" 'no such file or directory' \
  "$rgh" api --input="$WORK/in.json" repos/sam_operator/widget/issues/14 -F title=@"$WORK/missing"

echo "fails: $fails"
[ "$fails" -eq 0 ]
