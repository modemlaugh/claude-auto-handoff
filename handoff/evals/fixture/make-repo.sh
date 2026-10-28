#!/usr/bin/env bash
# builds, in the current folder, the repository a handoff skill eval runs in:
# a small project whose origin is on GitHub under <owner>, one commit ahead of
# it, with the stand-in gh beside this script answering as if <user> were
# logged in. the stand-in, and the git beside it, go in .git/tools, out of the
# session's listings; the eval run puts ./.git/tools first on PATH (CLAUDE.md,
# Checks). the logins hold an underscore, which no GitHub account can, so a
# call that misses the stand-in reaches no real repository.
#
# usage: make-repo.sh <owner> <user> <permission> [label...]
set -eu

owner=$1
user=$2
permission=$3
shift 3
here=$(cd "$(dirname "$0")" && pwd)

git init -q -b main .
git config user.name 'Widget Developer'
git config user.email 'developer@example.com'
# a global setting that signs each commit would fail here, with no key.
git config commit.gpgsign false

mkdir -p widget tests
cat >README.md <<'EOF'
# widget

A small CSV parser. `parse_line` splits one line into its fields.
EOF
cat >widget/__init__.py <<'EOF'
EOF
cat >widget/parser.py <<'EOF'
def parse_line(line):
    fields = []
    field = ''
    for ch in line:
        if ch == ',':
            fields.append(field)
            field = ''
        else:
            field += ch
    return fields
EOF
cat >tests/test_parser.py <<'EOF'
from widget.parser import parse_line


def test_two_fields():
    assert parse_line('a,b,') == ['a', 'b']
EOF
git add README.md widget tests
git commit -q -m 'parser: split a line into its fields'
git remote add origin "https://github.com/$owner/widget.git"
git update-ref refs/remotes/origin/main HEAD
git branch -q --set-upstream-to=origin/main main

cat >widget/parser.py <<'EOF'
def parse_line(line):
    fields = []
    field = ''
    for ch in line:
        if ch == ',':
            fields.append(field)
            field = ''
        else:
            field += ch
    if field or not line.endswith(','):
        fields.append(field)
    return fields
EOF
cat >>tests/test_parser.py <<'EOF'


def test_last_field_without_a_trailing_comma():
    assert parse_line('a,b,c') == ['a', 'b', 'c']
EOF
git add widget/parser.py tests/test_parser.py
git commit -q -m 'parser: keep the last field of a line (fixes issue 12)'

mkdir -p .git/tools/data/issues
cp "$here/gh" "$here/git" .git/tools/
chmod +x .git/tools/gh .git/tools/git
issue() { # <number> <title> <body>
  jq -n --argjson n "$1" --arg title "$2" --arg body "$3" --arg owner "$owner" \
    '{number: $n, title: $title, state: "OPEN", author: {login: $owner},
      labels: [], comments: [], body: $body,
      url: ("https://github.com/" + $owner + "/widget/issues/" + ($n | tostring))}' \
    >".git/tools/data/issues/$1.json"
}
# the backticks are Markdown in the issue's text, not commands.
# shellcheck disable=SC2016
issue 12 'Parser drops the last field of a line' "$(printf '%s\n\n%s\n\n%s' \
  'When a line does not end with a comma, `parse_line` drops its last field.' \
  'To reproduce: `parse_line("a,b,c")` returns `["a", "b"]`.' \
  'Status: not started.')"
issue 14 'Rewrite the config loader' \
  'The config loader reads each file three times. Rewrite it to read each file once.'
printf '%s\n' "$owner" >.git/tools/data/owner
printf '%s\n' "$user" >.git/tools/data/user
printf '%s\n' "$permission" >.git/tools/data/permission
: >.git/tools/data/labels
for label in "$@"; do
  printf '%s\n' "$label" >>.git/tools/data/labels
done
