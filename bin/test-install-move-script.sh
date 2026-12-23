#!/usr/bin/env bash
# tests for the move script in INSTALL.md ("Move from a link install"), end
# to end. the script is the one fenced block of that section whose first
# line is #!/bin/bash, read whole from the doc, as a user copies it
# (INSTALL_MD names another copy of the doc, for a run against an older one),
# and it runs once per case in the case's own scratch HOME, never the real
# ~/.claude. stand-ins come first on PATH: claude (the plugin commands), ps
# (the process table), cp and jq (the failures the carry must catch), and
# date, mkdir, rm and shasum (the failures of the other guards). each
# stand-in answers as the real tool does: what it reads or makes on stdout,
# each failure's text on stderr, with the tool's exit code. the flags that
# stand for another process at work (cp-differs, cp-truncates, cp-reorders)
# or for a wider input (bare-lists, quiet) answer otherwise, on purpose,
# as their comments say. each run
# asserts its exit code, its whole stdout and its whole stderr, line by line
# with every path filled in, and the whole HOME it leaves. some lines are
# read more loosely, as their comments say: the next step of the stop at
# step 5 after a carry, the next step that sends the operator to a session
# with the output (ASK), the text of the stop that names both stores, and
# the lines of its own that the re-run which carries the link store again
# may add (each checked for what it must say, the first and the last for a
# claim they must not make, and the next steps of the first and of the
# stop that names both stores, where they hand the operator to the guide
# or a new session, for the guide's source). every case runs
# under /bin/bash (bash 3.2 on macOS) and under the bash on PATH.
# INSTALL_MOVE_FAIL_FAST=1 stops at the first failed assertion.
# INSTALL_MOVE_LOCALE is each run's locale (en_US.UTF-8 by default).
# INSTALL_MOVE_RUN_LIMIT is the time bound of each run of the script, in
# seconds (60 by default): a run past it is ended, its case fails, and the
# suite stops there.
set -u
# Pin fixture creation and every child, including all locale categories.
export LC_ALL=C LANG=C LC_COLLATE=C LC_CTYPE=C LC_MESSAGES=C
export LC_MONETARY=C LC_NUMERIC=C LC_TIME=C
export LC_ADDRESS=C LC_IDENTIFICATION=C LC_MEASUREMENT=C LC_NAME=C LC_PAPER=C LC_TELEPHONE=C
export TZ=UTC
umask 022
# en_US.UTF-8 is available on macOS and on Debian with locales generated.
ORDER_LOCALE=${INSTALL_MOVE_LOCALE:-en_US.UTF-8}
LIMIT=${INSTALL_MOVE_RUN_LIMIT:-60}
case "$LIMIT" in "" | 0* | *[!0-9]*) echo "FAIL: INSTALL_MOVE_RUN_LIMIT must be a whole number of seconds, 1 or more: $LIMIT"; exit 1 ;; esac
order_names='/p/a on
/p/a b off
/p/B on'
if ! locale -a | grep -Eiq '^en_US\.(UTF-8|utf8)$' ||
  [ "$(printf '%s\n' "$order_names" | LC_ALL=C sort)" = "$(printf '%s\n' "$order_names" | LC_ALL=en_US.UTF-8 sort)" ]; then
  echo 'FAIL: en_US.UTF-8 must be installed and collate the sort fixture differently from C'
  exit 1
fi
# a relative INSTALL_MD names a file from the folder the suite is called
# from, not from the repository root the next line moves to.
case "${INSTALL_MD:-}" in "" | /*) ;; *) INSTALL_MD="$PWD/$INSTALL_MD" ;; esac
cd "$(dirname "$0")/.." || exit 1
INSTALL_MD="${INSTALL_MD:-INSTALL.md}"
# shellcheck disable=SC2016 # backticks name literal document text.
grep -Fxq '     `~/.claude/plugins/store-backup-<date>-<time>-<01..99>`, and' "$INSTALL_MD" || {
  echo 'FAIL: backup name description differs'; exit 1;
}
ROOT=$(mktemp -d) || exit 1
trap 'rm -r "$ROOT"' EXIT
WORK="$ROOT/fixture space"
mkdir "$WORK" || exit 1
REAL_CP=$(command -v cp) || exit 1
REAL_JQ=$(command -v jq) || exit 1
LINKSTORE=auto-handoff_skills-dir-bfe6d6226dee.json
MARKSTORE=auto-handoff_claude-auto-handoff-ef85af157a73.json
OTHERSTORE=auto-handoff_inline-d5802a153026.json
PLUGIN=auto-handoff@claude-auto-handoff
AGAIN="with every Claude Code session closed, run this file again (a re-run skips what is done)"
RESTORE="before any Claude Code session starts, run the cp -p line above; then, $AGAIN"
# the next step that sends the operator to a new session with the output
# (an extended regular expression, after "Next: "): the session needs the
# guide too, and finds it by its URL, not a file of its own folder. The
# words around them are the script's to choose.
ASK=$'\001''change nothing by hand: .*start a (new )?Claude Code session.*(this output.*https://github\.com/modemlaugh/claude-auto-handoff|https://github\.com/modemlaugh/claude-auto-handoff.*this output).*\.$'
SIGNIN="run gh auth status; if it shows no sign-in, run gh auth login; then, $AGAIN"
SESSIONS='close every Claude Code session, then run this file again'
BACKUP_FAILED='a copy into the backup folder failed (its error is above); the folder is removed'
FIX='fix what the error names, then run this file again'
NOT_TARGET="the link's target has no .claude-plugin/plugin.json that names auto-handoff"
LATE_STOP='the link store changed after the backup, and a session may have loaded either copy, so the link and both stores are left in place'
LATE_HEAD='  the link store changed after the backup, and no session runs: carrying it again'
# the next step of the stop at step 5 when this run carried the link store
# (an extended regular expression, after "Next: "). Its re-run carries the
# link store again, or stops if the marketplace store changed too, so the
# words after the step are the script's to choose; late_claim_absent checks
# that they do not say the re-run keeps the marketplace store as it is, and
# next_names_source that a hand-off among them names the guide's source.
LATE_NEXT_CARRIED=$'\001''close every Claude Code session, then run this file again.*\.$'
# the guide the script's hand-offs name: a new session started anywhere
# finds it by this name, not a file of its own folder.
GUIDE='INSTALL.md in https://github.com/modemlaugh/claude-auto-handoff'
# the guide's sources, for a next step in the script's own words: its URL,
# and the marketplace's copy, once the marketplace is added.
GUIDE_URL=https://github.com/modemlaugh/claude-auto-handoff
GUIDE_COPY=.claude/plugins/marketplaces/claude-auto-handoff/INSTALL.md
NO_RECORDS_NEXT="start a Claude Code session and ask it to follow the \"Marketplace install\" subsection of $GUIDE, then step 2 again, as the Install section's opening says"
# the CLI's own lines, as the stand-in prints them: the add's and the
# install's success (indented, as the script shows them), their progress
# lines, and a warning it prints on stderr.
ADDED='  ✔ Successfully added marketplace: claude-auto-handoff (declared in user settings)'
INSTALLED="  ✔ Successfully installed plugin: $PLUGIN (scope: user)"
ADDING='Adding marketplace…'
INSTALLING="Installing plugin \"$PLUGIN\"..."
WARNING='⚠ Marketplace "claude-auto-handoff-old": its source in settings is not used'
HINT='move: the repository may need a GitHub sign-in; the next check: gh auth status'
SWITCH="$WORK/move.sh"
# extract_move DOC: the script block of DOC on stdout. the block ends where
# Markdown ends it: at a line of at least as many backticks as opened it,
# after at most three spaces and before nothing but spaces. any other line in
# it that starts like a fence (three backticks or tildes after at most three
# spaces) or with ## and a space fails, with its line number.
extract_move() {
awk '
  function reject(cause) {
    print "FAIL: line " NR ": " cause ": " $0 >"/dev/stderr"
    bad=1; exit 1
  }
  first && /^## / {first=0}
  /^## Move from a link install/ && !copying {section=1; next}
  copying {
    if ($0 ~ /^ *`+ *$/ && match($0, /`+/) <= 4 && RLENGTH >= open) {
      closed++; copying=0; fence=0; next
    }
    if ($0 ~ /^## /) reject("heading line inside the script block")
    if ($0 ~ /^ *~~~/ && match($0, /[^ ]/) <= 4) reject("tilde fence inside the script block")
    if ($0 ~ /^ *```/ && match($0, /[^ ]/) <= 4) reject("fence-like line inside the script block")
    print; next
  }
  section && /^## / {section=0}
  section && /^```/ {fence=!fence; first=fence; match($0, /`+/); open=RLENGTH; next}
  section && first {first=0; if ($0 == "#!/bin/bash") {blocks++; copying=1; print}}
  END {if (!bad && (blocks != 1 || closed != 1)) {
    print "FAIL: expected exactly one move script block, closed in its section; found " blocks+0 ", closed " closed+0 >"/dev/stderr"
    exit 1
  }}' "$1"
}
extract_move "$INSTALL_MD" >"$SWITCH" || exit 1
# the reader's self-tests. each reads a small document held here, never the
# document under test, and compares the reader's whole result with the one
# it must give: its exit code, the copy on stdout, the message on stderr.
# reader_doc OPEN CLOSE INSIDE AFTER: the script block opens with the line
# OPEN and closes with the line CLOSE; the lines INSIDE, if any, come before
# the script's last line, from line 37 of the document, and the lines AFTER,
# if any, follow the block in its section. the other lines are each a line that
# the reader must pass by: text, other blocks and lines of the script that
# are like a heading or a fence and are none.
reader_doc() {
  cat <<'EOF'
# Install

## Before

A line that names ## Move from a link install opens no section.

~~~
```
~~~

```
#!/bin/bash
echo before the section
```

## Move from a link install

``text`` with ``` and ## in it.

### The script

```sh
#!/bin/bash -e
#!/bin/bash
```
#!/bin/bash

EOF
  printf '%s\n' "$1"
  cat <<'EOF'
#!/bin/bash
# one hash
### three hashes
echo "a ## b ~~~ c ``` d"
~~ two tildes
`` two backticks
    ```
    ~~~
EOF
  if [ -n "${3:-}" ]; then printf '%s\n' "$3"; fi
  printf '%s\n' 'exit 0' "$2" ''
  if [ -n "${4:-}" ]; then printf '%s\n' "$4" ''; fi
  cat <<'EOF'
After the block.

## Next

```
#!/bin/bash
echo after the section
```
EOF
}
# reader_case NAME RC OUT ERR: on the document in $WORK/reader.md, the
# reader exits RC and prints exactly OUT on stdout, and the line ERR on
# stderr (nothing, if ERR is empty).
reader_case() {
  printf '%s' "$3" >"$WORK/reader-want-out"
  if [ -n "${4:-}" ]; then printf '%s\n' "$4"; fi >"$WORK/reader-want-err"
  reader_rc=0
  extract_move "$WORK/reader.md" >"$WORK/reader-out" 2>"$WORK/reader-err" || reader_rc=$?
  if [ "$reader_rc" != "$2" ] || ! cmp -s "$WORK/reader-want-out" "$WORK/reader-out" ||
    ! cmp -s "$WORK/reader-want-err" "$WORK/reader-err"; then
    echo "FAIL: reader self-test $1: exit $reader_rc, want $2; stdout and stderr, want (<) and got (>):"
    diff "$WORK/reader-want-out" "$WORK/reader-out"
    diff "$WORK/reader-want-err" "$WORK/reader-err"
    exit 1
  fi
}
reader_copied='#!/bin/bash
# one hash
### three hashes
echo "a ## b ~~~ c ``` d"
~~ two tildes
`` two backticks
    ```
    ~~~
'
reader_copy="${reader_copied}exit 0
"
reader_count='FAIL: expected exactly one move script block, closed in its section;'
reader_fence='FAIL: line 37: fence-like line inside the script block:'
reader_doc '```' '```' >"$WORK/reader.md"
reader_case three-backtick-block 0 "$reader_copy"
# A tab before a fence-like string is script text.
reader_tabs=$(printf '\t~~~\n\t```\n')
reader_doc '```' '```' "$reader_tabs" >"$WORK/reader.md"
reader_case tab-before-fence-like-text 0 "${reader_copied}${reader_tabs}
exit 0
"
reader_doc '```' '   ```  ' >"$WORK/reader.md"
reader_case closer-indented-three-with-trailing-spaces 0 "$reader_copy"
reader_doc '```' '`````' >"$WORK/reader.md"
reader_case closer-longer-than-opening 0 "$reader_copy"
reader_doc '````' '````' >"$WORK/reader.md"
reader_case four-backtick-block 0 "$reader_copy"
reader_doc '```' '```' '```true' >"$WORK/reader.md"
reader_case fence-with-text 1 "$reader_copied" "$reader_fence"' ```true'
# shellcheck disable=SC2016 # backticks and $ are the document's own text.
reader_doc '```' '```' '```true
`; rm -r "$BACKUP"' >"$WORK/reader.md"
reader_case fence-with-text-hiding-a-command 1 "$reader_copied" "$reader_fence"' ```true'
# shellcheck disable=SC2016 # backticks and $ are the document's own text.
reader_doc '```' '```' '``` true ```' >"$WORK/reader.md"
# shellcheck disable=SC2016 # backticks and $ are the document's own text.
reader_case fence-with-text-between-backticks 1 "$reader_copied" "$reader_fence"' ``` true ```'
reader_doc '```' '```' '   ```x' >"$WORK/reader.md"
reader_case fence-with-text-indented-three 1 "$reader_copied" "$reader_fence"'    ```x'
reader_doc '````' '````' '```' >"$WORK/reader.md"
reader_case three-backticks-in-four-backtick-block 1 "$reader_copied" "$reader_fence"' ```'
reader_doc '```' '```' '## inside' >"$WORK/reader.md"
reader_case heading 1 "$reader_copied" 'FAIL: line 37: heading line inside the script block: ## inside'
reader_doc '```' '```' '## Move from a link install' >"$WORK/reader.md"
reader_case section-heading 1 "$reader_copied" 'FAIL: line 37: heading line inside the script block: ## Move from a link install'
reader_doc '```' '```' '~~~' >"$WORK/reader.md"
reader_case tilde-fence 1 "$reader_copied" 'FAIL: line 37: tilde fence inside the script block: ~~~'
reader_doc '```' '```' '   ~~~' >"$WORK/reader.md"
reader_case tilde-fence-indented-three 1 "$reader_copied" 'FAIL: line 37: tilde fence inside the script block:    ~~~'
reader_doc '```' '```' | sed 's/^## Move from a link install$/## Move from a link instal/' >"$WORK/reader.md"
reader_case section-heading-cut-short 1 '' "$reader_count found 0, closed 0"
reader_doc '```' '```' | sed -n '1,37p' >"$WORK/reader.md"
reader_case block-unclosed-at-end 1 "$reader_copy" "$reader_count found 1, closed 0"
reader_doc '```' '```' '' '```
#!/bin/bash
echo second
```' >"$WORK/reader-two.md"
cp "$WORK/reader-two.md" "$WORK/reader.md"
reader_case two-blocks 1 "$reader_copy#!/bin/bash
echo second
" "$reader_count found 2, closed 2"
sed -n '1,41p' "$WORK/reader-two.md" >"$WORK/reader.md"
reader_case two-blocks-second-unclosed-at-end 1 "$reader_copy#!/bin/bash
" "$reader_count found 2, closed 1"

# A section heading cannot leave a block's first line pending.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
## A heading line
echo "a line before the script"
## Move from a link install
#!/bin/bash
echo script
```
EOF
reader_case heading-before-script-in-block 1 '' "$reader_count found 0, closed 0"

# The section's heading may repeat or carry a suffix.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install (from a clone)
```
#!/bin/bash
echo script
```
EOF
reader_case heading-with-suffix 0 '#!/bin/bash
echo script
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
Text.
## Move from a link install
```
#!/bin/bash
echo script
```
EOF
reader_case repeated-heading 0 '#!/bin/bash
echo script
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
## Move from a link install
#!/bin/bash
echo script
```
EOF
reader_case repeated-heading-after-opener 1 '' "$reader_count found 0, closed 0"

# Opening fences may carry language fields.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```bash
#!/bin/bash
echo script
```
EOF
reader_case opening-language 0 '#!/bin/bash
echo script
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```bash word
#!/bin/bash
echo script
```
EOF
reader_case opening-language-field 0 '#!/bin/bash
echo script
' ''

# A block's first line must be the exact shebang.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
echo #!/bin/bash
echo script
```
EOF
reader_case first-line-last-field 1 '' "$reader_count found 0, closed 0"

# Closing fences keep their width and whitespace rules.
{
  printf '%s\n' '## Move from a link install'
  printf '%s\n' '```'
  printf '%s\n' '#!/bin/bash'
  printf '%s\n' 'echo script'
  printf '%s\n' '``  '
  printf '%s\n' 'echo hidden'
  printf '%s\n' '```'
} >"$WORK/reader.md"
reader_case short-fence-with-spaces 0 '#!/bin/bash
echo script
`` '" "'
echo hidden
' ''
{
  printf '%s\n' '## Move from a link install'
  printf '%s\n' '```'
  printf '%s\n' '#!/bin/bash'
  printf '%s\n' 'echo script'
  printf '%s' '```'
  printf '\t'
  printf '\n'
} >"$WORK/reader.md"
reader_case closer-with-tab 1 '#!/bin/bash
echo script
' "$(printf '%s' 'FAIL: line 5: fence-like line inside the script block: ```'; printf '\t')"

# Headings and fence-like lines inside the script are refused.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
## 1. a step
```
EOF
reader_case heading-with-digit 1 '#!/bin/bash
' 'FAIL: line 4: heading line inside the script block: ## 1. a step'
{
  printf '%s\n' '## Move from a link install'
  printf '%s\n' '```'
  printf '%s\n' '#!/bin/bash'
  printf '%s\n' '## '
  printf '%s\n' '```'
} >"$WORK/reader.md"
reader_case heading-space-only 1 '#!/bin/bash
' 'FAIL: line 4: heading line inside the script block: ## '
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
~~~sh
```
EOF
reader_case tilde-with-text 1 '#!/bin/bash
' 'FAIL: line 4: tilde fence inside the script block: ~~~sh'

# Section boundaries require two hashes and a space.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
echo script
```
##x not a heading
```
#!/bin/bash
echo script
```
EOF
reader_case nonheading-between-blocks 1 '#!/bin/bash
echo script
#!/bin/bash
echo script
' "$reader_count found 2, closed 2"
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
##x text
```
EOF
reader_case nonheading-inside-block 0 '#!/bin/bash
##x text
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
## 1. next
```
#!/bin/bash
echo script
```
EOF
reader_case nonletter-heading-ends-section 1 '' "$reader_count found 0, closed 0"
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
##x text
```
#!/bin/bash
echo script
```
EOF
reader_case nonheading-before-block 0 '#!/bin/bash
echo script
' ''

# Opening and closing fences keep spaces and short lines.
{
  printf '%s\n' '## Move from a link install'
  printf '%s\n' '```  '
  printf '%s\n' '#!/bin/bash'
  printf '%s\n' 'echo script'
  printf '%s\n' '```'
} >"$WORK/reader.md"
reader_case opening-trailing-spaces 0 '#!/bin/bash
echo script
' ''
{
  printf '%s\n' '## Move from a link install'
  printf '%s\n' '````'
  printf '%s\n' '#!/bin/bash'
  printf '%s\n' '```  '
  printf '%s\n' '````'
} >"$WORK/reader.md"
reader_case four-fence-short-with-spaces 1 '#!/bin/bash
' 'FAIL: line 4: fence-like line inside the script block: ```  '
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```bash word
#!/bin/bash
``
echo after short text
```
EOF
reader_case language-block-short-text 0 '#!/bin/bash
``
echo after short text
' ''

# Empty documents and inexact first lines hold no script.
: >"$WORK/reader.md"
reader_case empty-document 1 '' "$reader_count found 0, closed 0"
{
  printf '%s\n' '## Move from a link install'
  printf '%s\n' '```'
  printf '%s\n' '#!/bin/bash '
  printf '%s\n' '```'
} >"$WORK/reader.md"
reader_case shebang-with-trailing-space 1 '' "$reader_count found 0, closed 0"
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```

#!/bin/bash
```
EOF
reader_case shebang-after-blank 1 '' "$reader_count found 0, closed 0"

# Headings end the section after or before a block.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
echo script
```
## End
```
#!/bin/bash
echo script
```
EOF
reader_case heading-after-close 0 '#!/bin/bash
echo script
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
## End
```
#!/bin/bash
echo script
```
EOF
reader_case heading-before-opening 1 '' "$reader_count found 0, closed 0"

# Fence widths and indentation determine which lines are copied.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
`````
#!/bin/bash
echo script
`````
EOF
reader_case five-backtick-block 0 '#!/bin/bash
echo script
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
echo script
 ```
EOF
reader_case one-space-closer 0 '#!/bin/bash
echo script
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
    ```text
```
EOF
reader_case four-space-fence-text 0 '#!/bin/bash
    ```text
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
    ~~~text
```
EOF
reader_case four-space-tilde-text 0 '#!/bin/bash
    ~~~text
' ''

# Repeated section headings and empty blocks can precede the script.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
text
## Move from a link install
```
```
#!/bin/bash
echo script
```
EOF
reader_case section-heading-in-other-block 0 '#!/bin/bash
echo script
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
```
```
#!/bin/bash
echo script
```
EOF
reader_case empty-block-before-script 0 '#!/bin/bash
echo script
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
EOF
reader_case document-ends-at-opening-fence 1 '' "$reader_count found 0, closed 0"

# A ## line inside another block ends the section, so no script is found and the document is refused.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
## Other
```
```
#!/bin/bash
echo script
```
EOF
reader_case other-heading-after-opener 1 '' "$reader_count found 0, closed 0"
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
text
## Other
```
```
#!/bin/bash
echo script
```
EOF
reader_case other-heading-in-other-block 1 '' "$reader_count found 0, closed 0"

# Headings and shebangs after blocks keep their section and first-line rules.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
## Move from a link install
```
#!/bin/bash
EOF
reader_case section-heading-between-fences 1 '' "$reader_count found 0, closed 0"
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
```
```
## Other
EOF
reader_case heading-after-empty-opener 0 '#!/bin/bash
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
```
## Move from a link install
EOF
reader_case section-heading-after-script 0 '#!/bin/bash
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
```
#!/bin/bash
EOF
reader_case shebang-after-script 0 '#!/bin/bash
' ''
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
## Other
## Move from a link install
```
#!/bin/bash
EOF
reader_case other-heading-between-blocks 1 '' "$reader_count found 0, closed 0"
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
## Other
## Move from a link install
```
#!/bin/bash
EOF
reader_case reopened-section-unclosed-script 1 '#!/bin/bash
' "$reader_count found 1, closed 0"

# Tabs in headings keep their literal meaning.
{
  printf '%s\t%s\n' '##' 'Move from a link install'
  printf '%s\n' '```' '#!/bin/bash' 'echo script' '```'
} >"$WORK/reader.md"
reader_case tab-in-section-heading 1 '' "$reader_count found 0, closed 0"

{
  printf '%s\n' '## Move from a link install' '```' '#!/bin/bash' 'echo script' '```'
  printf '%s\t%s\n' '##' 'Other'
  printf '%s\n' '```' '#!/bin/bash' 'echo other' '```'
} >"$WORK/reader.md"
reader_case tab-in-other-heading-after-script 1 '#!/bin/bash
echo script
#!/bin/bash
echo other
' "$reader_count found 2, closed 2"

# Opening fences and shebangs must match exactly.
cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
  ```
#!/bin/bash
echo script
```
EOF
reader_case opening-fence-indented-two 1 '' "$reader_count found 0, closed 0"

{
  printf '%s\n' '## Move from a link install' '```'
  printf '%s\r%s\n' '#!/bin/bash' ''
  printf '%s\n' 'echo script' '```'
} >"$WORK/reader.md"
reader_case carriage-return-after-shebang 1 '' "$reader_count found 0, closed 0"

# Closing fences reject extra characters and preserve indented text.
{
  printf '%s\n' '## Move from a link install' '```' '#!/bin/bash' 'echo script'
  printf '%s\r%s\n' '```' ''
} >"$WORK/reader.md"
reader_message=$(printf '%s\r' 'FAIL: line 5: fence-like line inside the script block: ```')
reader_case carriage-return-after-closing-backticks 1 '#!/bin/bash
echo script
' "$reader_message"

cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
```~
echo after
```
EOF
reader_case tilde-after-closing-backticks 1 '#!/bin/bash
' 'FAIL: line 4: fence-like line inside the script block: ```~'

cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
````
#!/bin/bash
    ````
echo after
````
EOF
reader_case four-spaces-before-four-backticks 0 '#!/bin/bash
    ````
echo after
' ''

# Script text can resemble headings or fences.
{
  printf '%s\n' '## Move from a link install' '```' '#!/bin/bash'
  printf '%s\t%s\n' '##' 'x'
  printf '%s\n' '```'
} >"$WORK/reader.md"
reader_text=$(printf '%s\t%s\n' '##' 'x')
reader_case tab-after-two-hashes-in-script 0 "#!/bin/bash
${reader_text}
" ''

cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
~~~ a b
```
EOF
reader_case tilde-fence-with-two-words 1 '#!/bin/bash
' 'FAIL: line 4: tilde fence inside the script block: ~~~ a b'

cat >"$WORK/reader.md" <<'EOF'
## Move from a link install
```
#!/bin/bash
``~x
```
EOF
reader_case two-backticks-and-tilde-in-script 0 '#!/bin/bash
``~x
' ''

# "Check the move" step 3's command for the newest backup folder, read from
# the doc: the first `...` span on the line after "Find the newest backup
# folder:".
# shellcheck disable=SC2016 # the backquotes are sed's text, not a command.
NEWEST=$(awk '/^### Check the move/ {s=1} s && /Find the newest backup folder:/ {getline; print; exit}' "$INSTALL_MD" |
  sed -n 's/^[^`]*`\([^`]*\)`.*$/\1/p')
[ -n "$NEWEST" ] || { echo 'FAIL: no command after "Find the newest backup folder:" in "Check the move"'; exit 1; }
fails=0
case=""
fail() { echo "FAIL: [$case] $*"; fails=$((fails + 1)); if [ "${INSTALL_MOVE_FAIL_FAST:-0}" = 1 ]; then exit 1; fi; }

mkdir -p "$WORK/stub"
cat >"$WORK/stub/claude" <<'EOF'
#!/usr/bin/env bash
s=$STUB_STATE
store="$HOME/.claude/plugins/store/auto-handoff_skills-dir-bfe6d6226dee.json"
printf '%s\n' "$*" >>"$s/calls"
# session-no-change: a session starts at the same point as change-link's,
# and writes nothing.
if [ -e "$s/session-no-change" ] && [ -e "$s/saw-mlist" ] && [ ! -e "$s/ps-extra" ]; then
  cat "$s/session-no-change" >"$s/ps-extra"
fi
if [ -e "$s/change-link" ] && [ -e "$s/saw-mlist" ] && [ ! -e "$s/changed" ]; then
  if [ -e "$s/change-link-to" ]; then
    cat "$s/change-link-to" >"$store" && : >"$s/changed"
  else
    jq '.["setting:/p/on"] = {"enabled": false} |.["calibration:/p/new"] = {"handoffs": 1}' "$store" >"$s/changed.json" &&
      cat "$s/changed.json" >"$store" && : >"$s/changed"
  fi
  touch -t 200101010101 "$store"
  [ -e "$s/session-after-change" ] && cat "$s/session-after-change" >"$s/ps-extra"
  [ -e "$s/ps-fails-after-change" ] && : >"$s/ps-fails"
  # something else deletes the backup folder along with the change.
  if [ -e "$s/remove-backup-on-change" ]; then
    for d in "$HOME/.claude/plugins"/store-backup-*; do
      [ ! -d "$d" ] || { printf '%s\n' "$d" >"$s/removed-backup" && rm -r "$d"; }
    done
  fi
fi
# the answers of Claude Code's CLI (2.1.325). a list, or a success, on
# stdout, exit 0. a failure: "✘ Failed to <what>: <reason>" on stderr,
# exit 1, as a real failed install showed; the other failures follow the
# CLI's code, and the wording of a failed list was not seen run. a failed
# install first draws its progress line on stdout, and the stand-in draws
# the add's the same way; whether a successful add or install draws one was
# not measured, and the script reads neither. the marketplace list and the
# install also print a warning about a marketplace they skip on stderr
# (warn), before their own output, and still succeed.
# bare-lists: each list is its entries alone, one line each, with no heading
# and no other entry.
# quiet: suppress the success lines to test an empty command response.
fail_with() { printf '✘ Failed to %s: ' "$1" >&2; cat "$2" >&2; exit 1; }
case "$*" in
  "plugin marketplace list")
    : >"$s/saw-mlist"
    [ -e "$s/mlist-fails" ] && { echo "✘ Failed to list marketplaces: something broke" >&2; exit 1; }
    [ ! -e "$s/warn" ] || echo '⚠ Marketplace "claude-auto-handoff-old": its source in settings is not used' >&2
    # something else installs, or removes, the plugin while the run goes on.
    [ ! -e "$s/install-between" ] || echo auto-handoff@claude-auto-handoff >>"$s/plugins"
    [ ! -e "$s/uninstall-between" ] || : >"$s/plugins"
    if [ -e "$s/bare-lists" ]; then
      while IFS= read -r m; do printf '❯ %s\n' "$m"; done <"$s/markets"
      exit 0
    fi
    printf 'Configured marketplaces:\n\n'
    printf '  ❯ anthropic-plugin-directory\n    Source: Built in (Anthropic Directory)\n\n'
    printf '  ❯ claude-auto-handoff-old\n    Source: GitHub (modemlaugh/claude-auto-handoff)\n\n'
    while IFS= read -r m; do
      printf '  ❯ %s\n    Source: GitHub (modemlaugh/claude-auto-handoff)\n\n' "$m"
    done <"$s/markets"
    ;;
  "plugin list")
    [ -e "$s/list-fails" ] && { echo "✘ Failed to list plugins: something broke" >&2; exit 1; }
    [ -e "$s/list-fails-second" ] && [ -e "$s/saw-list" ] && { echo "✘ Failed to list plugins: something broke" >&2; exit 1; }
    # something else deletes the link store while the run waits on the list.
    [ -e "$s/saw-list" ] || [ ! -e "$s/remove-store-on-list" ] || rm "$store"
    : >"$s/saw-list"
    if [ -e "$s/bare-lists" ]; then
      while IFS= read -r p; do printf '❯ %s\n' "$p"; done <"$s/plugins"
      exit 0
    fi
    printf 'Installed plugins:\n\n'
    printf '  ❯ auto-handoff@claude-auto-handoff-old\n    Version: 0.1.0\n    Scope: user\n    Status: ✔ enabled\n\n'
    while IFS= read -r p; do
      printf '  ❯ %s\n    Version: 0.3.0\n    Scope: user\n    Status: ✔ enabled\n\n' "$p"
    done <"$s/plugins"
    printf 'Skills-directory plugins (.claude/skills/*):\n\n'
    printf '  ❯ auto-handoff@skills-dir\n    Version: 0.3.0\n    Scope: user\n    Path: ~/.claude/skills/handoff\n    Status: ✔ loaded\n'
    ;;
  "plugin marketplace add modemlaugh/claude-auto-handoff")
    if [ -e "$s/add-fails" ]; then echo 'Adding marketplace…'; fail_with 'add marketplace' "$s/add-fails"; fi
    echo claude-auto-handoff >>"$s/markets"
    [ ! -e "$s/chatty" ] || echo 'Adding marketplace…'
    [ -e "$s/quiet" ] || echo "✔ Successfully added marketplace: claude-auto-handoff (declared in user settings)"
    ;;
  "plugin install auto-handoff@claude-auto-handoff")
    [ ! -e "$s/warn" ] || echo '⚠ Marketplace "claude-auto-handoff-old": its source in settings is not used' >&2
    [ ! -e "$s/remove-clone" ] || rm -r "$HOME/checkout/handoff"
    if [ -e "$s/install-fails" ]; then
      echo 'Installing plugin "auto-handoff@claude-auto-handoff"...'
      fail_with 'install plugin "auto-handoff@claude-auto-handoff"' "$s/install-fails"
    fi
    echo auto-handoff@claude-auto-handoff >>"$s/plugins"
    [ ! -e "$s/chatty" ] || echo 'Installing plugin "auto-handoff@claude-auto-handoff"...'
    [ -e "$s/quiet" ] || echo "✔ Successfully installed plugin: auto-handoff@claude-auto-handoff (scope: user)"
    ;;
  *) echo "claude stand-in: unexpected call: $*" >&2; exit 3 ;;
esac
exit 0
EOF
cat >"$WORK/stub/ps" <<'EOF'
#!/usr/bin/env bash
s=$STUB_STATE
[ "$*" = "-axo comm=" ] || { echo "ps stand-in: unexpected arguments: $*" >&2; exit 3; }
[ -e "$s/ps-fails" ] && { echo "ps: cannot read the process table" >&2; exit 1; }
# ps-only: the table is ps-extra's lines alone (none without it).
if [ ! -e "$s/ps-only" ]; then
  printf '%s\n' /sbin/launchd /usr/sbin/syslogd -zsh /bin/sleep \
    /Applications/Claude.app/Contents/MacOS/Claude /usr/local/bin/claude-helper claudex \
    /opt/x/claude.exe.old claude.EXE /opt/x/claudette
fi
[ -e "$s/ps-extra" ] && cat "$s/ps-extra"
exit 0
EOF
cat >"$WORK/stub/cp" <<'EOF'
#!/usr/bin/env bash
# a failed copy says so on stderr, as BSD cp does ("cp: <file>: <reason>"),
# and exits 1. cp-differs, cp-truncates and cp-reorders are copies that
# exit 0 with other bytes in place (something else wrote the file).
s=$STUB_STATE
plugins="$HOME/.claude/plugins"
for last; do :; done
printf '%s\n' "$*" >>"$s/cp-calls"
full() { echo "cp: $last: No space left on device" >&2; exit 1; }
case "$last" in
  "$plugins"/store-backup-*/auto-handoff_skills-dir-*.json) [ ! -e "$s/fail-first-backup" ] || full ;;
esac
case "$last" in
  *.final) [ ! -e "$s/fail-final" ] || full ;;
esac
case "$last" in
  "$plugins/store/auto-handoff_claude-auto-handoff-ef85af157a73.json")
    if [ -e "$s/cp-fails" ]; then
      # a failed copy that something else's write to the link store, or its
      # removal, comes with.
      [ ! -e "$s/damage-link" ] || cat "$s/damage-link" >"$plugins/store/auto-handoff_skills-dir-bfe6d6226dee.json"
      [ ! -e "$s/remove-link" ] || rm "$plugins/store/auto-handoff_skills-dir-bfe6d6226dee.json"
      : >"$last"; full
    fi
    if [ -e "$s/cp-reorders" ]; then
      "$STUB_CP" "$@" || exit; "$STUB_JQ" -S . "$2" >"$last"; exit
    fi
    if [ -e "$s/cp-differs" ]; then echo '{}' >"$last"; exit 0; fi
    if [ -e "$s/cp-truncates" ]; then "$STUB_CP" "$@" || exit; : >"$last"; exit 0; fi
    # the -second flags fail the second copy to the marketplace store alone:
    # the late carry's.
    if [ -e "$s/cp-truncates-second" ]; then
      if [ -e "$s/market-copied" ]; then "$STUB_CP" "$@" || exit; : >"$last"; exit 0; fi
      : >"$s/market-copied"
    fi
    if [ -e "$s/cp-fails-second" ]; then
      if [ -e "$s/market-copied" ]; then : >"$last"; full; fi
      : >"$s/market-copied"
    fi ;;
  "$plugins"/store-backup-*/auto-handoff_claude-auto-handoff-ef85af157a73.json)
    [ ! -e "$s/cp-fails-backup" ] || full ;;
esac
if [ -e "$s/fail-on-off" ]; then
  case "$last" in
    "$plugins"/store-backup-*/*.json) mkdir -p "${last%/*}/on-off.txt" ;;
  esac
fi
exec -a cp "$STUB_CP" "$@"
EOF
cat >"$WORK/stub/jq" <<'EOF'
#!/usr/bin/env bash
# a read that fails does as jq does with a file it cannot open: its error
# on stderr (jq 1.7 and later word it so), exit 2.
s=$STUB_STATE
for last; do :; done
cant_open() { echo "jq: error: Could not open file $last: Permission denied" >&2; exit 2; }
if [ "${1:-}" = -e ] && [ -e "$s/object-fails-at" ]; then
  tag=${last##*/}; counter="$s/object-count-$tag"
  count=0; [ ! -f "$counter" ] || count=$(cat "$counter")
  count=$((count+1)); echo "$count" >"$counter"
  if [ "$tag:$count" = "$(cat "$s/object-fails-at")" ]; then cant_open; fi
fi
if [ -e "$s/jq-filter-fails" ] && [ "${1:-}" = -r ]; then
  filter=${2:-}
  case "$(cat "$s/jq-filter-fails")" in
    roots) case "$filter" in *unique*) cant_open ;; esac ;;
    default) case "$filter" in *'flag)'*) case "$filter" in *unique*) ;; *) cant_open ;; esac ;; esac ;;
    counts-link|counts-market)
      # the store is told by the file's own name, not by its whole path, so
      # a scratch folder whose path holds a store's name changes nothing.
      case "$filter" in *'def n(f)'*)
        case "$(cat "$s/jq-filter-fails"):${last##*/}" in
          counts-link:auto-handoff_skills-dir-bfe6d6226dee.json|counts-market:auto-handoff_claude-auto-handoff-ef85af157a73.json) cant_open ;;
        esac ;;
      esac ;;
  esac
fi
if [ "${1:-}" = -S ] && [ -e "$s/jq-S-fails" ] && grep -qxF -- "$last" "$s/jq-S-fails"; then cant_open; fi
exec "$STUB_JQ" "$@"
EOF
# these stand-ins exercise failures of the remaining filesystem guards. each
# failure says so on stderr in the BSD tool's words, and exits 1.
for tool in date mkdir rm shasum; do
  command -v "$tool" >"$WORK/stub/$tool.real"
  cat >"$WORK/stub/$tool" <<'EOF'
#!/usr/bin/env bash
tool=${0##*/}
s=$STUB_STATE
if [ -e "$s/fail-$tool" ]; then
  for target; do :; done
  denied() { echo "rm: $target: Permission denied" >&2; exit 1; }
  case "$tool" in
    date) echo 'date: illegal time format' >&2; exit 1 ;;
    mkdir) echo attempt >>"$s/mkdir-calls"; echo "mkdir: $target: No space left on device" >&2; exit 1 ;;
    shasum) printf '%s\n' 'shasum: Unrecognized algorithm' 'Type shasum -h for help' >&2; exit 1 ;;
    rm)
      # each target is matched from the home folder down, so a scratch
      # folder whose path holds one of these names changes nothing.
      case "$target" in
        "$HOME/.claude/plugins"/store-backup-*) [ ! -e "$s/fail-backup-rm" ] || denied ;;
        "$HOME/.claude/skills/handoff") [ ! -e "$s/fail-link-rm" ] || denied ;;
        "$HOME/.claude/plugins/store"/auto-handoff_skills-dir-*) [ ! -e "$s/fail-store-rm" ] || denied ;;
      esac ;;
  esac
fi
real=$(cat "$0.real")
# date-at: date answers for that time (seconds since the epoch), in the
# format asked; BSD date takes it by -r, GNU date by -d @.
if [ "$tool" = date ] && [ -e "$s/date-at" ]; then
  at=$(cat "$s/date-at")
  if "$real" -r 0 >/dev/null 2>&1; then exec "$real" -r "$at" "$@"; fi
  exec "$real" -d "@$at" "$@"
fi
exec "$real" "$@"
EOF
  chmod +x "$WORK/stub/$tool"
done
chmod +x "$WORK/stub/claude" "$WORK/stub/ps" "$WORK/stub/cp" "$WORK/stub/jq"

# the seeds. the link store: a project set off, one set on, one whose
# enabled is no boolean (the default decides it), one with a space in its
# path, one with only a calibration, the operator's default (off), the
# goal-path record and the prices. the stale marketplace store: an earlier
# test's keys. the third store belongs to another install.
LINK_SEED='{
  "goal-path": {"verifiedOn": "2.1.291", "verifiedAt": 0},
  "prices": {"opus": {"input": 5}},
  "default-setting": {"enabled": false},
  "setting:/p/off": {"enabled": false},
  "setting:/p/on": {"enabled": true, "target": 300000},
  "setting:/p/odd": {"enabled": "true"},
  "setting:/p/with space": {"enabled": true},
  "calibration:/p/off": {"handoffs": 5},
  "calibration:/p/cal-only": {"handoffs": 2}
}'
LINK_ON_OFF='/p/cal-only off
/p/odd off
/p/off off
/p/on on
/p/with space on
(default) off'
LINK_COUNTS='setting: 4, calibration: 2, default-setting: 1, goal-path: 1, prices: 1'
# the same store after the stand-in's write (/p/on set off, a calibration
# added).
CHANGED_ON_OFF='/p/cal-only off
/p/new off
/p/odd off
/p/off off
/p/on off
/p/with space on
(default) off'
CHANGED_COUNTS='setting: 4, calibration: 3, default-setting: 1, goal-path: 1, prices: 1'
STALE_SEED='{
  "goal-path": {"verifiedOn": "2.1.291", "verifiedAt": 0},
  "setting:/s/old": {"enabled": false},
  "calibration:/s/old": {"handoffs": 1}
}'
STALE_ON_OFF='/s/old off
(default) on'
# a link store with no operator's default: a project set off still shows
# off, and one with only a calibration shows on.
NODEFAULT_SEED='{
  "setting:/p/off": {"enabled": false},
  "setting:/p/odd": {"enabled": 0},
  "calibration:/p/cal-only": {"handoffs": 2}
}'
NODEFAULT_ON_OFF='/p/cal-only on
/p/odd on
/p/off off
(default) on'
# a link store whose roots sort apart three ways: bytewise ("/p/b" first,
# then "/p/a b" before "/p/a"), in jq's key order ("/p/a" before "/p/a b"),
# and in an en_us collation ("/p/a b", "/p/a", then "/p/b").
SORT_SEED='{
  "setting:/p/a": {"enabled": true},
  "setting:/p/a b": {"enabled": false},
  "calibration:/p/B": {"handoffs": 1}
}'
SORT_ON_OFF='/p/B on
/p/a b off
/p/a on
(default) on'
# two earlier runs' link stores, each a valid store and each unlike the
# seed, so a pick of the wrong backup copy shows.
EARLY_ONE='{"setting:/p/early-one": {"enabled": true}}'
EARLY_TWO='{"setting:/p/early-two": {"enabled": false}}'
# a session of the marketplace install sets /p/off on in the marketplace
# store that a run carried (the seed's records): its on/off after.
MARKET_WRITE='.["setting:/p/off"] = {"enabled": true}'
MARKET_WRITE_ON_OFF='/p/cal-only off
/p/odd off
/p/off on
/p/on on
/p/with space on
(default) off'

# fresh <case> — a new home, state folder and seeds for one case. the link
# store's time is set in the past, so a copy that keeps it (cp -p) shows.
fresh() {
  pending_check
  [ -z "$case" ] || { [ "$fails" != "${case_fails:-0}" ] || echo "PASS: $ENGINE_TAG $case"; }
  case_fails=$fails
  case=$1
  fixture_id=$(( ${fixture_id:-0} + 1 ))
  C="$WORK/$ENGINE_TAG-$1-$fixture_id"; H="$C/home"; S="$C/state"; ST="$H/.claude/plugins/store"
  PL="$H/.claude/plugins"; LK="$H/.claude/skills/handoff"; LS="$ST/$LINKSTORE"; MS="$ST/$MARKSTORE"
  E1="$PL/store-backup-00000000-000000-old"; E2="$PL/store-backup-00000000-000001-old"
  mkdir -p "$S" "$ST" "$H/.claude/skills" "$H/checkout/handoff/.claude-plugin"
  echo '{"name": "auto-handoff", "version": "0.3.0"}' >"$H/checkout/handoff/.claude-plugin/plugin.json"
  ln -s "$H/checkout/handoff" "$LK"
  printf '%s\n' "$LINK_SEED" >"$LS"
  printf '%s\n' "$STALE_SEED" >"$MS"
  printf '{"setting:/i/x": {"enabled": true}}\n' >"$ST/$OTHERSTORE"
  chmod 600 "$ST"/*.json
  touch -t 202001011200 "$LS"
  touch -t 202002021200 "$MS"
  "$REAL_CP" -p "$LS" "$C/seed-link.json"
  "$REAL_CP" -p "$MS" "$C/seed-stale.json"
  : >"$S/calls"; : >"$S/markets"; : >"$S/plugins"; : >"$S/cp-calls"
  n=0
  B=""
  closed_stdout=0
}

# installed — the marketplace and the plugin are installed already.
installed() {
  echo claude-auto-handoff >"$S/markets"
  echo auto-handoff@claude-auto-handoff >"$S/plugins"
}

# watch_run: the time bound of one run. it reads the run's process id from
# the pipe that the run holds open, then waits for the pipe's end: the run's
# exit. a run still open after LIMIT seconds is sent TERM (then KILL, if the
# pipe stays open 5 seconds more), and watch_run returns 124. it starts no
# process, so nothing of it outlives the run. bash 3.2's read returns 1 at a
# timeout as at the pipe's end: the time taken tells them apart, since a
# timeout takes LIMIT seconds or more by the clock of SECONDS, and a pipe
# still open after 3 seconds more settles a run that ended near the bound.
watch_run() {
  local pid="" r t
  read -r pid || return 0
  t=$SECONDS; read -r -t "$LIMIT" _; r=$?
  if [ "$r" -le 128 ] && [ $((SECONDS - t)) -lt "$LIMIT" ]; then return 0; fi
  if [ "$r" -le 128 ]; then t=$SECONDS; read -r -t 3 _; r=$?; [ "$r" -gt 128 ] || [ $((SECONDS - t)) -ge 2 ] || return 0; fi
  kill -TERM "$pid" 2>/dev/null
  t=$SECONDS; read -r -t 5 _; r=$?
  if [ "$r" -gt 128 ] || [ $((SECONDS - t)) -ge 4 ]; then kill -KILL "$pid" 2>/dev/null; fi
  return 124
}

# run_switch [name=value ...]: runs the script in the case's
# home with the stand-ins first on path, within the time bound; sets rc, out
# and B (the backup folder this run made, or empty). closed_stdout=1: the
# script's stdout is closed, so it cannot write there. a /bin/sh writes its
# process id to fd 9 (the pipe to watch_run), then becomes the script, which
# holds fd 9 open until it ends. that shell closes the stdout, after env: the
# env of Ubuntu 26.04 (uutils, written in Rust) opens /dev/null in place of a
# closed stdout as it starts, and the script would then write there unseen.
run_switch() {
  local envs=() args=() t0 t1 d name stamp made=0 st
  pending_check
  pending=1; wo=""; we=""
  for a in "$@"; do
    case "$a" in *=*) envs+=("$a") ;; *) args+=("$a") ;; esac
  done
  # Snapshot the entire fixture, including earlier backups and the clone.
  mkdir -p "$C/before.$n"
  cp -pR "$H/." "$C/before.$n/"
  before=$(snap)
  n=$((n + 1))
  t0=$(date +%Y%m%d-%H%M%S)
  if [ -e "$S/date-at" ]; then t0=$(STUB_STATE="$S" "$WORK/stub/date" +%Y%m%d-%H%M%S); fi
  # shellcheck disable=SC2016 # the inner shell expands $$ and $@.
  if [ "$closed_stdout" = 1 ]; then
    : >"$C/stdout.$n"
    env -u CLAUDE_CONFIG_DIR LC_ALL="$ORDER_LOCALE" LANG="$ORDER_LOCALE" LC_COLLATE="$ORDER_LOCALE" HOME="$H" STUB_STATE="$S" STUB_CP="$REAL_CP" STUB_JQ="$REAL_JQ" PATH="$WORK/stub:$PATH" \
      ${envs[@]+"${envs[@]}"} /bin/sh -c 'echo "$$" >&9 && exec "$@" >&-' sh "$ENGINE" "$SWITCH" ${args[@]+"${args[@]}"} 9>&1 2>"$C/stderr.$n" | watch_run
    st=("${PIPESTATUS[@]}")
  else
    env -u CLAUDE_CONFIG_DIR LC_ALL="$ORDER_LOCALE" LANG="$ORDER_LOCALE" LC_COLLATE="$ORDER_LOCALE" HOME="$H" STUB_STATE="$S" STUB_CP="$REAL_CP" STUB_JQ="$REAL_JQ" PATH="$WORK/stub:$PATH" \
      ${envs[@]+"${envs[@]}"} /bin/sh -c 'echo "$$" >&9 && exec "$@"' sh "$ENGINE" "$SWITCH" ${args[@]+"${args[@]}"} 9>&1 >"$C/stdout.$n" 2>"$C/stderr.$n" | watch_run
    st=("${PIPESTATUS[@]}")
  fi
  rc=${st[0]}
  if [ "${st[1]}" = 124 ]; then
    fail "the run did not end within $LIMIT seconds, and was stopped; the suite stops here, as each later run could wait as long"
    echo "fails: $fails"
    exit 1
  fi
  t1=$(date +%Y%m%d-%H%M%S)
  if [ -e "$S/date-at" ]; then t1=$t0; fi
  out=$(cat "$C/stdout.$n" "$C/stderr.$n")
  printf '%s\n' "$out" >"$C/out.$n"
  # the folder this run made: its name is store-backup-<date +%Y%m%d-%H%M%S
  # at the run>-<two-digit sequence>, which sorts by time, and which
  # restore_text's newest rule and "Check the move" step 3 rely on.
  B=""
  for d in "$PL"/store-backup-*; do
    [ -d "$d" ] && [ ! -d "$C/before.$((n-1))/.claude/plugins/${d##*/}" ] || continue
    made=$((made + 1)); B=$d; name=${d##*/}
    printf '%s\n' "$name" | grep -Eqx 'store-backup-[0-9]{8}-[0-9]{6}-(0[1-9]|[1-9][0-9])' ||
      fail "backup folder $name is not named store-backup-YYYYmmdd-HHMMSS-01..99"
    stamp=${name#store-backup-}; stamp=${stamp%-*}
    if [[ "$stamp" < "$t0" || "$stamp" > "$t1" ]]; then fail "backup folder $name: its time is not the run's ($t0 to $t1)"; fi
  done
  [ "$made" -le 1 ] || fail "the run made $made backup folders"
  end_contents
}

# the expected streams of the last run, built line by line after it, with
# every path filled in: o adds a stdout line, e a stderr line, and e_re a
# stderr line that is another tool's own message (its wording differs across
# platforms and bash versions), as an extended regular expression. streams
# compares both, whole; every run must call it before the next one.
o() { local l; for l in "$@"; do wo+="$l"$'\n'; done; }
e() { local l; for l in "$@"; do we+="$l"$'\n'; done; }
e_re() { we+=$'\001'"$1"$'\n'; }
o_lines() { local l; while IFS= read -r l; do o "  $l"; done <<<"$1"; }
streams() {
  pending=0
  printf '%s' "$wo" >"$C/want-stdout.$n"
  printf '%s' "$we" >"$C/want-stderr.$n"
  same_lines "$C/want-stdout.$n" "$C/stdout.$n" stdout
  same_lines "$C/want-stderr.$n" "$C/stderr.$n" stderr
}
same_lines() {
  # with no pattern line, byte for byte (a missing last newline shows too).
  if ! grep -q $'\001' "$1"; then
    cmp -s "$1" "$2" || fail "$3 differs from the expected (- expected, + got): $(diff -u "$1" "$2" | tail -n +3)"
    return
  fi
  awk 'FILENAME == ARGV[1] {w[++nw] = $0; next} {g[++ng] = $0}
    END {
      if (nw != ng) exit 1
      for (i = 1; i <= nw; i++) {
        if (substr(w[i], 1, 1) == "\001") { if (g[i] !~ substr(w[i], 2)) exit 1 }
        else if (w[i] != g[i]) exit 1
      }
    }' "$1" "$2" || fail "$3 differs from the expected (- expected, + got): $(diff -u "$1" "$2" | tail -n +3)"
}
# streams_own: as streams, but the stdout may hold lines of the script's
# own, each indented, before "move: 4. install", where the expected lines
# are not: the re-run that carries the link store again may say why. None
# of them may say that the re-run skips the carry or keeps a store as it is.
streams_own() {
  pending=0
  printf '%s' "$wo" >"$C/want-stdout.$n"
  printf '%s' "$we" >"$C/want-stderr.$n"
  awk 'FILENAME == ARGV[1] {w[++nw] = $0; next} {g[++ng] = $0}
    END {
      i = 1
      for (j = 1; j <= ng; j++) {
        if (i <= nw && g[j] == w[i]) {if (g[j] == "move: 4. install") four = 1; i++; continue}
        if (four || g[j] !~ /^  / || g[j] ~ /skip|as it is/) exit 1
      }
      if (i <= nw) exit 1
    }' "$C/want-stdout.$n" "$C/stdout.$n" ||
    fail "stdout differs from the expected, beyond lines of its own before step 4 (- expected, + got): $(diff -u "$C/want-stdout.$n" "$C/stdout.$n" | tail -n +3)"
  same_lines "$C/want-stderr.$n" "$C/stderr.$n" stderr
}
pending_check() {
  if [ "${pending:-0}" = 1 ]; then pending=0; fail "a run's stdout and stderr were not asserted"; fi
}

# w_checks [k]: step 1's heading and its first k ok lines (all five by
# default).
w_checks() {
  local k=${1:-5} i=0 l
  o 'move: 1. checks'
  for l in "  ok: $LK links to a folder whose plugin.json names auto-handoff" \
    "  ok: the link store $LS exists" \
    "  ok: the marketplace store's name is $MARKSTORE" \
    '  ok: no Claude Code session runs' \
    '  ok: CLAUDE_CONFIG_DIR is unset'; do
    i=$((i + 1)); [ "$i" -le "$k" ] || break
    o "$l"
  done
}
# w_backup <0|1>: step 2's heading and the copies; 1: the marketplace store's
# too.
w_backup() {
  o 'move: 2. backup' "  copied into $B:" "    $LINKSTORE"
  [ "$1" = 0 ] || o "    $MARKSTORE"
}
# w_live <store|none> [on/off]: the on/off heading, then each line.
w_live() {
  if [ "$1" = none ]; then o "  each project's on/off, with no $LS, so every project is on, written to $B/on-off.txt:"
  else o "  each project's on/off, from $1, written to $B/on-off.txt:"; fi
  [ $# -lt 2 ] || o_lines "$2"
}
# w_carried [counts]: a carry's three lines, both stores holding [counts].
w_carried() {
  o "  carried $LS to $MS; the two compare equal" "  link store:        ${1:-$LINK_COUNTS}" "  marketplace store: ${1:-$LINK_COUNTS}"
}
# w_to_carry [on/off] [counts]: steps 1 to 3, with the carry done.
w_to_carry() { w_checks; w_backup 1; w_live "$LS" "${1:-$LINK_ON_OFF}"; o 'move: 3. carry'; w_carried "${2:-$LINK_COUNTS}"; }
# w_to_skip [on/off]: steps 1 to 3, with everything installed: the carry
# skipped, the on/off read from the marketplace store (the stale seed's by
# default).
w_to_skip() { w_checks; w_backup 1; w_live "$MS" "${1:-$STALE_ON_OFF}"; o 'move: 3. carry' "  skipped: $PLUGIN is installed already, so its store is kept as it is"; }
# w_cli_failed <add|install> <reason>: what a failed add or install printed,
# both streams, as the script passes it on to stderr: the progress line,
# then the error.
w_cli_failed() {
  if [ "$1" = add ]; then e "$ADDING" "✘ Failed to add marketplace: $2"
  else e "$INSTALLING" "✘ Failed to install plugin \"$PLUGIN\": $2"; fi
}
# e_cp_full <file>: the cp stand-in's failed copy into a backup folder that
# the run then removes (so its name is matched, not filled in).
e_cp_full() { e_re "^cp: .*/store-backup-[0-9]*-[0-9]*-[A-Za-z0-9]*/$1: No space left on device\$"; }
w_final() { o "  the changed link store is copied to $B/$LINKSTORE.final; on-off.txt is written again from it:"; o_lines "$CHANGED_ON_OFF"; }
w_removed() { o "  removed the link $LK (the clone it pointed to stays)" "  removed the link store $LS (its copy is in the backup folder)"; }
# w_done <carried> <added> <installed>: the closing lines of a move.
w_done() {
  o 'move: done' "  The backup folder is $B: the records' copies and on-off.txt."
  if [ "$1" = 1 ]; then o "  This run carried the link store to $MS."
  else o '  This run carried nothing: the marketplace install was there, and its store is kept.'; fi
  [ "$2" = 0 ] || o '  It added the marketplace claude-auto-handoff.'
  [ "$3" = 0 ] || o "  It installed $PLUGIN."
  o '  It removed the link and the link store.' "Next: start a new Claude Code session, and ask it to go on with $GUIDE at \"Move from a link install\", \"Check the move\"."
}
# w_clean [on/off] [counts]: the whole stdout of a move that carries, adds the
# marketplace and installs the plugin.
w_clean() { w_to_carry "$@"; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'; w_removed; w_done 1 1 1; }
# w_skip: the whole stdout of a move with everything installed already.
w_skip() {
  w_to_skip
  o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already" 'move: 5. remove the link'
  w_removed; w_done 0 0 0
}
# w_refused <what happened> <next step>: a stop before the backup folder.
# a next step that starts with \001 is an extended regular expression.
w_refused() {
  local soh=$'\001'
  e "move: stopped: $1" 'Nothing changed.'
  case "$2" in "$soh"*) e_re "^Next: ${2#"$soh"}" ;; *) e "Next: $2." ;; esac
}
# w_stopped <what happened> <carried 0|1|2> <the plugin's state> <next step>:
# a stop with the backup folder made. The link's and the link store's lines
# follow the HOME left, which end_contents checks whole.
w_stopped() {
  e "move: stopped: $1" 'What is left:' "  the backup folder $B"
  if [ -L "$LK" ]; then e "  the link $LK, in place"; else e "  the link $LK: removed"; fi
  if [ -e "$LS" ]; then e "  the link store $LS, in place"; else e "  the link store $LS: removed"; fi
  case "$2" in
    0) e '  this run carried nothing' ;;
    1) e "  this run carried the link store to $MS" ;;
    2) e "  this run did not finish carrying the link store to $MS: it may be empty or part-filled" ;;
  esac
  e "  the plugin $PLUGIN: $3"
  # a next step that starts with \001 is an extended regular expression.
  local soh=$'\001'
  case "$4" in "$soh"*) e_re "^Next: ${4#"$soh"}" ;; *) e "Next: $4." ;; esac
}
# late_claim_absent: the last run's next step does not say that the re-run
# keeps the marketplace store as it is. After this run carried, the re-run
# carries the link store again (or stops, if both stores changed), so the
# claim is false there.
late_claim_absent() {
  ! grep '^Next: ' "$C/stderr.$n" | grep -qF -e "keeps $MS as it is" -e 'keeps the marketplace store as it is' ||
    fail "the stop at step 5, after this run carried, says the re-run keeps $MS as it is"
}
# next_names_source: a next step of the last run whose words are the
# script's to choose (the stop at step 5 after a carry, and the stop that
# names both stores) names where the guide is, if it sends the operator to
# INSTALL.md or to a new session: the guide's URL, or the marketplace's copy
# of it, which is there at both stops. A session started anywhere finds a
# bare INSTALL.md in its own folder, not the guide.
next_names_source() {
  local l
  while IFS= read -r l; do
    printf '%s\n' "$l" | grep -Eq 'INSTALL\.md|([Ss]tart|[Oo]pen) an? ([^,.;:]* )?session|new ([^,.;:]* )?session' || continue
    case "$l" in
      *"$GUIDE_URL"* | *"$GUIDE_COPY"*) ;;
      *) fail "the stop's next step sends the operator to the guide or a new session, and does not say where the guide is ($GUIDE_URL): $l" ;;
    esac
  done <<<"$(grep '^Next: ' "$C/stderr.$n")"
}
# both_stop: the last run's streams, for a stop after the backup that names
# both stores and leaves them, and the link, in place, with nothing carried
# and the plugin there before the run. Its stdout is the expected one (o),
# whole. Its stderr opens with "move: stopped: " and a text that names the
# link store and the marketplace store (its words are the script's to
# choose), then "What is left:" and the lines after it, whole, to a next
# step, which names the guide's source if it hands the operator to the
# guide or a new session (next_names_source).
both_stop() {
  local text
  pending=0
  printf '%s' "$wo" >"$C/want-stdout.$n"
  same_lines "$C/want-stdout.$n" "$C/stdout.$n" stdout
  text=$(awk '/^What is left:$/ {exit} {print}' "$C/stderr.$n")
  case "$text" in "move: stopped: "*) ;; *) fail "the stop does not open with \"move: stopped: \": $(head -n 1 "$C/stderr.$n")" ;; esac
  case "$text" in *"$LS"*) ;; *) fail "the stop does not name the link store $LS" ;; esac
  case "$text" in *"$MS"*) ;; *) fail "the stop does not name the marketplace store $MS" ;; esac
  we=""
  e 'What is left:' "  the backup folder $B" "  the link $LK, in place" "  the link store $LS, in place" '  this run carried nothing' "  the plugin $PLUGIN: there before this run"
  e_re '^Next: .+\.$'
  awk '/^What is left:$/ {f=1} f' "$C/stderr.$n" >"$C/stderr-left.$n"
  printf '%s' "$we" >"$C/want-stderr-left.$n"
  same_lines "$C/want-stderr-left.$n" "$C/stderr-left.$n" 'stderr from "What is left:"'
  next_names_source
}
# restore <live|copy|none> <the file to put back> <its target> [<the first
# backup folder, when it holds a marketplace store file>]: sets rt, the lines
# a stop that leaves <target> in doubt ends with.
restore() {
  local from='the link store, still in place'
  rt=""
  if [ "$1" = none ]; then
    rt=$'\n''  no copy of the link store in a backup folder reads as a JSON object, and the link store does not: no file can be put back'
  else
    [ "$1" = live ] || from="the link store's copy in a backup folder"
    if [ "$3" = "$LS" ]; then rt=$'\n'"  $from: put the link store back from it before any session starts:"
    else rt=$'\n'"  $from: the records that belong in $3 are the link store's; put them there before any session starts:"; fi
    rt+=$'\n'"    cp -p $(printf %q "$2") $(printf %q "$3")"
  fi
  rt+=$'\n'"  do not restore the file named $MARKSTORE from a backup folder: it is the marketplace store as it stood when that folder was made"
  [ -z "${4:-}" ] || rt+=" (in the first folder, $4, the stale store from before the move)"
}

# Build the whole expected HOME from the fixture and the case transition.
# expected carry state is a property of the fixture, independent of output.
end_contents() {
  local pre="$C/before.$((n-1))" link market d f expected
  local want="$C/expected.$n" success=0 kase=$case
  # again-<kind>: the first run is <kind>'s; the re-run ends done with the
  # plugin and its store there (again). again-damaged-link-store: the first
  # run is guard-link-rm's; the re-run, with the link store no JSON object,
  # is again.
  # recarry-<kind>: the re-run after a first run that carried and stopped
  # (late: at step 5, a session's write to the link store; both: the same,
  # then a write to the marketplace store too; market: at the link's
  # removal, then a write to the marketplace store). The re-run is
  # recarry (carries the link store again and ends done), recarry-both
  # (stops before on-off.txt, and changes no store) or recarry-market (keeps
  # the marketplace store and ends done). recarry-both-keep: runs 1 and 2
  # are recarry-both's; run 3, after the copy that run 2's stop asks for, is
  # recarry-keep (keeps the marketplace store, the link store's records, and
  # ends done). recarry-read-<store>: run 1 is guard-link-rm's; the re-run
  # stops before on-off.txt and changes no store, as recarry-both's does.
  case "$case" in
    again-damaged-link-store) if [ "$n" = 1 ]; then kase=guard-link-rm; else kase=again; fi ;;
    again-*) if [ "$n" = 1 ]; then kase=${case#again-}; else kase=again; fi ;;
    recarry-late) if [ "$n" = 1 ]; then kase=late-session; else kase=recarry; fi ;;
    recarry-both) if [ "$n" = 1 ]; then kase=late-session; else kase=recarry-both; fi ;;
    recarry-both-keep)
      case "$n" in 1) kase=late-session ;; 2) kase=recarry-both ;; *) kase=recarry-keep ;; esac ;;
    recarry-market) if [ "$n" = 1 ]; then kase=guard-link-rm; else kase=recarry-market; fi ;;
    recarry-read-*) if [ "$n" = 1 ]; then kase=guard-link-rm; else kase=recarry-both; fi ;;
  esac
  mkdir -p "$want"
  cp -pR "$pre/." "$want/"
  case "$kase" in
    session-*|no-link|folder-link|wrong-target|no-store|ps|config|empty-config|backup|guard-sequence-99|guard-date|guard-mkdir|guard-shasum|failure-first-backup|refuse-*|target-*)
      same_tree "$H" "$want" 'HOME'
      [ "$(snap)" = "$before" ] || fail 'refusal changed file modes or contents'
      return ;;
    clean|late|no-default|sorted|scalar-flag|no-roots|reordered|installed|again|recarry|recarry-market|recarry-keep|ok-*|skip-*) success=1 ;;
    rerun) [ "$n" != 2 ] || success=1 ;;
  esac
  link="$pre/.claude/plugins/store/$LINKSTORE"; market="$pre/.claude/plugins/store/$MARKSTORE"
  [ ! -e "$S/damage-link" ] || link="$S/damage-link"
  if [ -e "$S/remove-link" ] || [ -e "$S/remove-store-on-list" ]; then link="$C/no-such-file"; fi
  case "$kase" in
    late|late-*|guard-final|rerun-session)
      if [ -f "$S/change-link-to" ]; then link="$S/change-link-to"
      else
        link="$C/expected-changed.json"
        "$REAL_JQ" ' .["setting:/p/on"] = {"enabled": false} |.["calibration:/p/new"] = {"handoffs": 1}' "$pre/.claude/plugins/store/$LINKSTORE" >"$link"
        chmod 600 "$link"
      fi ;;
  esac
  if [ "$kase" = rerun ] && [ "$n" = 1 ]; then
    link="$C/expected-changed.json"
    "$REAL_JQ" '.["setting:/p/on"] = {"enabled": false} |.["calibration:/p/new"] = {"handoffs": 1}' "$pre/.claude/plugins/store/$LINKSTORE" >"$link"
    chmod 600 "$link"
  fi
  case "$kase" in
    differs) echo '{}' >"$C/expected-market"; market="$C/expected-market" ;;
    copy-fails|copy-object|failure-installed-missing|late-copy-*) : >"$C/expected-market"; market="$C/expected-market" ;;
    sort-*|install|list-second|marketplace|late-object|late-gone-backup|late-session|late-exe|late-two|late-three|late-ps|guard-link-rm|guard-store-rm|guard-network|failure-counts-*|failure-add-*|newest-*) market="$pre/.claude/plugins/store/$LINKSTORE" ;;
    guard-final|late-stop) market="$link" ;;
  esac
  case "$market" in "$C"/expected-*) chmod 600 "$market" ;; esac
  local b on_off=$LINK_ON_OFF sorted_link sorted_market
  if [ "$success" = 1 ]; then
    case "$kase" in installed|rerun|again|recarry-market|recarry-keep|skip-*) ;; *) market="$link" ;; esac
  fi
  if [ "$kase" = reordered ]; then
    market="$C/expected-reordered.json"
    "$REAL_JQ" -S . "$link" >"$market"
    chmod 600 "$market"
  fi
  for f in "$LINKSTORE" "$MARKSTORE"; do
    if [ "$f" = "$LINKSTORE" ]; then expected=$link; else expected=$market; fi
    if [ -f "$expected" ]; then cp "$expected" "$want/.claude/plugins/store/$f"; chmod 600 "$want/.claude/plugins/store/$f"
    else rm -f "$want/.claude/plugins/store/$f"; fi
  done
  if [ "$kase" = failure-installed-missing ]; then chmod 644 "$want/.claude/plugins/store/$MARKSTORE"; fi
  if [ "$success" = 1 ]; then rm "$want/.claude/plugins/store/$LINKSTORE"; fi
  if [ "$success" = 1 ] || [ "$kase" = guard-store-rm ]; then
    rm "$want/.claude/skills/handoff"
  fi
  local new_count=0 want_count=1
  [ "$kase" != late-gone-backup ] || want_count=0
  for d in "$H/.claude/plugins"/store-backup-*; do
    [ -d "$d" ] || continue
    [ ! -d "$pre/.claude/plugins/${d##*/}" ] || continue
    new_count=$((new_count+1))
    b="$want/.claude/plugins/${d##*/}"; mkdir -p "$b"; chmod 700 "$b"
    for f in "$LINKSTORE" "$MARKSTORE"; do
      [ ! -f "$pre/.claude/plugins/store/$f" ] || cp -p "$pre/.claude/plugins/store/$f" "$b/$f"
    done
    case "$kase" in
      guard-backup-rm) rm -f "$b/$MARKSTORE" ;;
      guard-sequence-98|object|empty-store|restore-final|oldest-backup|oldest-no-market|list|failure-roots|failure-default|walk-*|bad-*|recarry-both) ;;
      guard-on-off) mkdir "$b/on-off.txt" ;;
      gone-link-store) printf '(default) on\n' >"$b/on-off.txt" ;;
      *)
        case "$kase" in
          rerun|installed|installed-stop|rerun-session|skip-*) on_off=$STALE_ON_OFF ;;
          late|late-stop|recarry|recarry-keep) on_off=$CHANGED_ON_OFF ;;
          recarry-market) on_off=$MARKET_WRITE_ON_OFF ;;
        esac
        printf '%s\n' "$on_off" >"$b/on-off.txt" ;;
    esac
    if [ "$success" = 1 ]; then
      case "$kase" in
        no-default) on_off=$NODEFAULT_ON_OFF ;;
        sorted) on_off=$SORT_ON_OFF ;;
        scalar-flag) on_off='/p/scalar on
(default) on' ;;
        no-roots) on_off='(default) on' ;;
      esac
      printf '%s\n' "$on_off" >"$b/on-off.txt"
    fi
    sorted_link="$pre/.claude/plugins/store/$LINKSTORE"; sorted_market="$sorted_link"
    case "$kase" in
      differs) sorted_market="$market" ;;
      late|guard-final|late-stop) sorted_link="$link"; sorted_market="$link" ;;
    esac
    case "$kase" in
      clean|late|no-default|sorted|scalar-flag|no-roots|reordered|differs|sort-*|install|list-second|marketplace|late-*|guard-link-rm|guard-store-rm|guard-network|guard-final|failure-counts-*|failure-add-*|ok-*|newest-*|recarry)
        if [ "$kase" = sort-link ]; then : >"$b/link.sorted.json"
        else "$REAL_JQ" -S . "$sorted_link" >"$b/link.sorted.json"; fi
        if [ "$kase" = sort-market ]; then : >"$b/marketplace.sorted.json"
        elif [ "$kase" != sort-link ]; then "$REAL_JQ" -S . "$sorted_market" >"$b/marketplace.sorted.json"; fi ;;
    esac
    if [ "$kase" = late-stop ] || [ "$kase" = late ]; then cp -p "$link" "$b/$LINKSTORE.final"; fi
  done
  [ "$new_count" = "$want_count" ] || fail "backup count $new_count, want $want_count"
  [ ! -e "$S/remove-clone" ] || rm -r "$want/checkout/handoff"
  same_tree "$H" "$want" HOME
}

# compare every relative path and its type, then every expected file's bytes.
tree_names() {
  find . |LC_ALL=C sort |while IFS= read -r f; do
    if [ -L "$f" ]; then printf 'L %s\n' "$f"
    elif [ -d "$f" ]; then printf 'D %s\n' "$f"
    else printf 'F %s\n' "$f"; fi
  done
}
# each listing goes to a file first: a process substitution's /dev/fd can
# fail under load ("Bad file descriptor"), and a loop reading it would then
# check nothing.
same_tree() {
  local actual=$1 expected=$2 label=$3 f
  (cd "$expected" && tree_modes) >"$C/modes.want"
  (cd "$actual" && tree_modes) >"$C/modes.got"
  diff -u "$C/modes.want" "$C/modes.got" >"$C/modes.diff" || fail "$label permissions differ: $(cat "$C/modes.diff")"
  if [ ! -d "$actual" ]; then fail "$label missing"; return; fi
  (cd "$expected" && tree_names) >"$C/names.want"
  (cd "$actual" && tree_names) >"$C/names.got"
  diff -u "$C/names.want" "$C/names.got" >"$C/tree.diff" || fail "$label file set differs: $(cat "$C/tree.diff")"
  (cd "$expected" && find . -type f) >"$C/files.want" || fail "$label: the expected files cannot be listed"
  while IFS= read -r f; do
    same "$actual/$f" "$expected/$f" "$label/$f differs"
  done <"$C/files.want"
  (cd "$expected" && find . -type l) >"$C/links.want" || fail "$label: the expected links cannot be listed"
  while IFS= read -r f; do
    [ -L "$actual/$f" ] && [ "$(readlink "$actual/$f")" = "$(readlink "$expected/$f")" ] || fail "$label/$f link target differs"
  done <"$C/links.want"
}

# snap — every path under the case's home, with its type, mode, link target
# or content digest: two equal snaps mean nothing changed.
# shellcheck disable=SC2012 # ls -ld reads one named path's mode, the same on macOS and Linux (stat's flags differ)
snap() {
  (cd "$H" && find . |LC_ALL=C sort |while IFS= read -r p; do
    if [ -L "$p" ]; then echo "L $p -> $(readlink "$p")"
    elif [ -f "$p" ]; then echo "F $p $(ls -ld "$p" |awk '{print $1}') $(shasum <"$p" |cut -c1-40)"
    else echo "D $p $(ls -ld "$p" |awk '{print $1}')"; fi
  done)
}

expect_rc() { [ "$rc" = "$1" ] || fail "exit $rc, want $1; output: $(tail -5 "$C/out.$n")"; }
called() { grep -qxF -- "$1" "$S/calls" || fail "claude was not called with: $1"; }
not_called() { ! grep -qxF -- "$1" "$S/calls" || fail "claude was called with: $1"; }
same() { cmp -s "$1" "$2" || fail "$3"; }
# same_time <a> <b> <why> — neither file is newer than the other.
same_time() { [ ! "$1" -nt "$2" ] && [ ! "$1" -ot "$2" ] || fail "$3"; }

# stat accepts all paths in one invocation; the flags differ across platforms.
tree_modes() {
  if stat -f '%Lp %N' . >/dev/null 2>&1; then
    find . -exec stat -f '%Lp %N' {} + | LC_ALL=C sort
  else
    find . -exec stat -c '%a %n' {} + | LC_ALL=C sort
  fi
}
# the backup folders, one per line.
backups() { find "$H/.claude/plugins" -maxdepth 1 -name 'store-backup-*' -type d; }
# one_backup — the run's backup folder is the only one.
one_backup() {
  [ "$(backups |wc -l |tr -d ' ')" = 1 ] && [ "$(backups)" = "$B" ] || fail "want one backup folder, the run's ($B); have: $(backups)"
}
# newest_is <folder> — "Check the move" step 3's command, run as the doc
# gives it, names <folder>.
newest_is() {
  local got
  got=$(HOME="$H" LC_ALL="$ORDER_LOCALE" bash -c "$NEWEST") || fail "the newest-folder command failed: $NEWEST"
  [ "$got" = "$1" ] || fail "\"Check the move\" step 3 names $got, not the newest folder $1"
}
# guard: the stand-ins answer in place of the real tools.
[ "$(PATH="$WORK/stub:$PATH" command -v claude)" = "$WORK/stub/claude" ] || { echo "the claude stand-in is not first on PATH"; exit 1; }

# refused <what happened> <next step> <k|backup>: exit 2 before the backup
# folder, after k ok lines of step 1 (backup: all of step 1, then step 2's
# heading), with nothing called.
refused() {
  expect_rc 2
  if [ "$3" = backup ]; then w_checks; o 'move: 2. backup'; else w_checks "$3"; fi
  w_refused "$1" "$2"
  streams
  [ ! -s "$S/calls" ] || fail 'claude called before refusal'
}
left() {
  [ -L "$LK" ] || fail 'link removed'
  [ -f "$LS" ] || fail 'link store removed'
}
for ENGINE in /bin/bash "$(command -v bash)"; do
  # shellcheck disable=SC2016 # the child shell expands its own version.
  ENGINE_TAG=$("$ENGINE" -c 'echo "$BASH_VERSION"')
  if [ "${seen:-}" = "$ENGINE_TAG" ]; then
    echo "PASS: /bin/bash and PATH bash have the same version; one run suffices"
    continue
  fi
  seen=$ENGINE_TAG
  echo "PASS: running cases with $ENGINE ($ENGINE_TAG)"
  case=''
  k=0
  for name in claude claude.exe /opt/bin/claude /opt/bin/claude.exe \
    '/opt/app space/claude' '/opt/app space/claude.exe'; do
    k=$((k+1)); fresh "session-$k"
    echo "$name" >"$S/ps-extra"
    run_switch
    refused 'a Claude Code session runs' "$SESSIONS" 3
  done
  for count in 2 3; do
    fresh "session-multiple-$count"
    printf '%s\n' claude '/opt/app space/claude.exe' >"$S/ps-extra"
    if [ "$count" = 3 ]; then echo claude.exe >>"$S/ps-extra"; fi
    run_switch
    refused 'a Claude Code session runs' "$SESSIONS" 3
  done
  # a stdout that cannot be written: set -e stops the run at its first line,
  # before any check, and nothing changes.
  fresh refuse-closed-stdout
  closed_stdout=1
  run_switch
  expect_rc 1
  [ -z "$(backups)" ] || fail 'backup made with stdout closed'
  e_re ': line [0-9]+: echo: write error: Bad file descriptor$'
  streams
  [ ! -s "$S/calls" ] || fail 'claude called with stdout closed'
  # the process table with one line, a session.
  fresh refuse-ps-one
  touch "$S/ps-only"; echo claude >"$S/ps-extra"
  run_switch
  refused 'a Claude Code session runs' "$SESSIONS" 3
  for kind in no-link wrong-target no-store ps config empty-config; do
    fresh "$kind"
    case "$kind" in
      no-link) rm "$LK"; text="$LK is not a link"; next=$ASK; oks=0 ;;
      wrong-target) echo '{"name":"other"}' >"$H/checkout/handoff/.claude-plugin/plugin.json"; text=$NOT_TARGET; next=$ASK; oks=0 ;;
      no-store) rm "$LS"; text="there is no $LS: the link install has no records to carry"; next=$NO_RECORDS_NEXT; oks=1 ;;
      ps) touch "$S/ps-fails"; text='ps -axo comm= failed, so the running Claude Code sessions cannot be counted'; next='close every Claude Code session, check that ps -axo comm= runs in this terminal, then run this file again'; oks=3 ;;
      *) text='CLAUDE_CONFIG_DIR is set, and this file works in ~/.claude'; next='run this file again from a terminal where CLAUDE_CONFIG_DIR is unset'; oks=4 ;;
    esac
    case "$kind" in config) run_switch CLAUDE_CONFIG_DIR="$H/config" ;; empty-config) run_switch CLAUDE_CONFIG_DIR= ;; *) run_switch ;; esac
    if [ "$kind" = ps ]; then e 'ps: cannot read the process table'; fi
    refused "$text" "$next" "$oks"
  done
  fresh folder-link
  rm "$LK"
  mkdir -p "$LK/.claude-plugin"
  echo '{"name":"auto-handoff"}' >"$LK/.claude-plugin/plugin.json"
  run_switch
  refused "$LK is not a link" "$ASK" 0
  fresh wrong-target
  rm "$LK"
  ln -s "$H/missing-checkout" "$LK"
  run_switch
  refused "$NOT_TARGET" "$ASK" 0
  # each state of the link's target's plugin.json that is not one naming
  # auto-handoff, and a link to a file.
  for kind in missing empty not-json array no-name file; do
    fresh "target-$kind"
    pj="$H/checkout/handoff/.claude-plugin/plugin.json"
    case "$kind" in
      missing) rm "$pj" ;;
      empty) : >"$pj" ;;
      not-json) echo '{"name": "auto-handoff"' >"$pj" ;;
      array) echo '["auto-handoff"]' >"$pj" ;;
      no-name) echo '{"version": "0.3.0"}' >"$pj" ;;
      file) rm "$LK"; echo '{"name": "auto-handoff"}' >"$H/checkout/plugin.json"; ln -s "$H/checkout/plugin.json" "$LK" ;;
    esac
    run_switch
    refused "$NOT_TARGET" "$ASK" 0
  done
  fresh no-store
  rm "$LS"
  mkdir "$LS"
  run_switch
  refused "there is no $LS: the link install has no records to carry" "$NO_RECORDS_NEXT" 1
  fresh install
  touch "$S/remove-clone"
  echo network >"$S/install-fails"
  run_switch; expect_rc 1; left; one_backup
  w_to_carry; o 'move: 4. install' "$ADDED"
  w_cli_failed install network
  w_stopped "claude plugin install $PLUGIN failed (its output is above)" 1 'not installed' "$AGAIN"
  streams
  fresh backup
  rm "$MS"
  mkdir "$MS"
  run_switch
  e_re '^cp: '
  refused "$BACKUP_FAILED" "$FIX" backup
  fresh clean
  : >"$MS"
  run_switch; expect_rc 0; one_backup
  w_clean; streams
  fresh clean
  run_switch; expect_rc 0
  w_clean; streams
  one_backup
  same "$B/$LINKSTORE" "$C/seed-link.json" 'link backup differs'
  same "$B/$MARKSTORE" "$C/seed-stale.json" 'stale backup differs'
  same "$MS" "$C/seed-link.json" 'carry differs'
  same_time "$MS" "$C/seed-link.json" 'carry lost timestamp'
  [ "$(cat "$B/on-off.txt")" = "$LINK_ON_OFF" ] || fail 'on/off differs'
  [ ! -L "$LK" ] || fail 'link remains'
  [ ! -e "$LS" ] || fail 'link store remains'
  same_time "$B/$LINKSTORE" "$C/seed-link.json" 'link backup lost time'
  same_time "$B/$MARKSTORE" "$C/seed-stale.json" 'market backup lost time'
  called 'plugin marketplace add modemlaugh/claude-auto-handoff'
  called "plugin install $PLUGIN"
  # moves that end done, each on one changed input: the marketplace store
  # missing, not JSON or no object (not installed: the carry replaces it);
  # the other install's store missing, empty, not JSON or no object (never
  # read, and left as it is); a process table with no line, or one that is
  # no session; lists that are entries alone, with none; add and install
  # outputs of two lines and of none; the marketplace list and the install
  # warning on stderr as they succeed; a plugin.json whose first value names
  # auto-handoff, with a broken tail after it (the check reads the value jq
  # prints, and drops jq's error); and the pairs the install step tests: the
  # plugin installed by something else between the two lists, the
  # marketplace known with the plugin not installed, and the plugin
  # installed with no marketplace store.
  for kind in market-missing market-not-json market-array other-missing other-empty other-not-json other-array \
    ps-empty ps-one bare-empty chatty quiet warn target-tail install-between market-only installed-no-store; do
    fresh "ok-$kind"
    case "$kind" in
      market-missing) rm "$MS" ;;
      market-not-json) echo '{"setting:/s/old":' >"$MS" ;;
      market-array) echo '[]' >"$MS" ;;
      other-missing) rm "$ST/$OTHERSTORE" ;;
      other-empty) : >"$ST/$OTHERSTORE" ;;
      other-not-json) echo '{"setting:/i/x":' >"$ST/$OTHERSTORE" ;;
      other-array) echo '[]' >"$ST/$OTHERSTORE" ;;
      ps-empty) touch "$S/ps-only" ;;
      ps-one) touch "$S/ps-only"; echo /sbin/launchd >"$S/ps-extra" ;;
      bare-empty) touch "$S/bare-lists" ;;
      chatty|quiet|warn|install-between) touch "$S/$kind" ;;
      target-tail) printf '{"name": "auto-handoff"}\n}\n' >"$H/checkout/handoff/.claude-plugin/plugin.json" ;;
      market-only) echo claude-auto-handoff >"$S/markets" ;;
      installed-no-store) installed; rm "$MS" ;;
    esac
    run_switch; expect_rc 0; one_backup
    case "$kind" in
      market-missing)
        w_checks; w_backup 0; w_live "$LS" "$LINK_ON_OFF"; o 'move: 3. carry'; w_carried
        o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'; w_removed; w_done 1 1 1 ;;
      chatty)
        w_to_carry; o 'move: 4. install' "  $ADDING" "$ADDED" "  $INSTALLING" "$INSTALLED"
        o 'move: 5. remove the link'; w_removed; w_done 1 1 1 ;;
      quiet)
        w_to_carry; o 'move: 4. install' '  ' '  ' 'move: 5. remove the link'; w_removed; w_done 1 1 1 ;;
      warn)
        # the list's warning is read with the list, and never shown; the
        # install's is part of its output.
        w_to_carry; o 'move: 4. install' "$ADDED" "  $WARNING" "$INSTALLED" 'move: 5. remove the link'
        w_removed; w_done 1 1 1 ;;
      install-between)
        w_to_carry; o 'move: 4. install' "$ADDED" "  $PLUGIN is installed already" 'move: 5. remove the link'
        w_removed; w_done 1 1 0 ;;
      market-only)
        w_to_carry; o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "$INSTALLED"
        o 'move: 5. remove the link'; w_removed; w_done 1 0 1 ;;
      installed-no-store)
        w_checks; w_backup 0; w_live "$LS" "$LINK_ON_OFF"; o 'move: 3. carry'; w_carried
        o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already"
        o 'move: 5. remove the link'; w_removed; w_done 1 0 0 ;;
      *) w_clean ;;
    esac
    streams
    same "$MS" "$C/seed-link.json" 'carry differs'
  done
  # moves that skip the carry and end done: the plugin listed with the
  # marketplace not known, the plugin removed by something else between the
  # two lists, and bare lists of one entry each.
  for kind in plugin-only uninstall-between bare-one; do
    fresh "skip-$kind"
    case "$kind" in
      plugin-only) echo "$PLUGIN" >"$S/plugins" ;;
      uninstall-between) installed; touch "$S/uninstall-between" ;;
      bare-one) installed; touch "$S/bare-lists" ;;
    esac
    run_switch; expect_rc 0; one_backup
    case "$kind" in
      plugin-only)
        w_to_skip; o 'move: 4. install' "$ADDED" "  $PLUGIN is installed already" 'move: 5. remove the link'
        w_removed; w_done 0 1 0 ;;
      uninstall-between)
        w_to_skip; o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "$INSTALLED" 'move: 5. remove the link'
        w_removed; w_done 0 0 1 ;;
      bare-one) w_skip ;;
    esac
    streams
    same "$MS" "$C/seed-stale.json" 'skipped carry changed the store'
  done
  for kind in backup differs copy-fails copy-object object sort-link sort-market install list list-second marketplace; do
    fresh "$kind"
    case "$kind" in
      backup) touch "$S/cp-fails-backup" ;;
      copy-fails) touch "$S/cp-fails" ;;
      copy-object) touch "$S/cp-truncates" ;;
      differs) touch "$S/cp-differs" ;;
      object) echo '[]' >"$LS" ;;
      sort-link) echo "$LS" >"$S/jq-S-fails" ;;
      sort-market) echo "$MS" >"$S/jq-S-fails" ;;
      install) echo 'HTTP 403' >"$S/install-fails" ;;
      list) touch "$S/list-fails" ;;
      list-second) touch "$S/list-fails-second" ;;
      marketplace) touch "$S/mlist-fails" ;;
    esac
    run_switch
    if [ "$kind" = backup ]; then
      e_cp_full "$MARKSTORE"
      refused "$BACKUP_FAILED" "$FIX" backup
      [ -z "$(backups)" ] || fail 'backup remains'
      continue
    fi
    expect_rc 1; left; one_backup
    case "$kind" in
      differs|copy-*|sort-*)
        w_checks; w_backup 1; w_live "$LS" "$LINK_ON_OFF"; o 'move: 3. carry'
        case "$kind" in
          copy-fails) reason="could not copy $LS to $MS"; e "cp: $MS: No space left on device" ;;
          copy-object) reason="the copy at $MS is not a JSON object" ;;
          differs) reason="the copy at $MS differs from the link store" ;;
          sort-link) reason="could not read $LS with jq"; e "jq: error: Could not open file $LS: Permission denied" ;;
          sort-market) reason="could not read $MS with jq"; e "jq: error: Could not open file $MS: Permission denied" ;;
        esac
        restore live "$LS" "$MS" "$B"
        w_stopped "$reason; nothing was installed$rt" 2 'not installed' "$RESTORE" ;;
      object)
        w_checks; w_backup 1; w_live "$LS"
        restore none "" "$LS" "$B"
        w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$ASK"
        [ ! -e "$B/on-off.txt" ] || fail 'invalid object wrote on-off.txt' ;;
      install)
        w_to_carry; o 'move: 4. install' "$ADDED"
        w_cli_failed install 'HTTP 403'; e "$HINT"
        w_stopped "claude plugin install $PLUGIN failed" 1 'not installed' "$SIGNIN" ;;
      list)
        w_checks; w_backup 1
        e '✘ Failed to list plugins: something broke'
        w_stopped 'claude plugin list failed (its output is above)' 0 'not read yet' "$AGAIN"
        same "$B/$LINKSTORE" "$C/seed-link.json" 'backup changed'
        same "$MS" "$C/seed-stale.json" 'store changed before carry' ;;
      list-second)
        w_to_carry; o 'move: 4. install' "$ADDED"
        e '✘ Failed to list plugins: something broke'
        w_stopped 'claude plugin list failed (its output is above)' 1 'not installed' "$AGAIN"
        same "$MS" "$C/seed-link.json" 'first carry missing' ;;
      marketplace)
        w_to_carry; o 'move: 4. install'
        e '✘ Failed to list marketplaces: something broke'
        w_stopped 'claude plugin marketplace list failed (its output is above)' 1 'not installed' "$AGAIN" ;;
    esac
    streams
  done
  for message in 'Authentication required' 'authentication required' 'Permission denied' 'permission denied' 'HTTP 404'; do
    fresh install
    printf '%s\n' "$message" >"$S/install-fails"
    run_switch; expect_rc 1; left; one_backup
    w_to_carry; o 'move: 4. install' "$ADDED"
    w_cli_failed install "$message"; e "$HINT"
    w_stopped "claude plugin install $PLUGIN failed" 1 'not installed' "$SIGNIN"
    streams
  done
  # the link store changes after the backup (at the first claude call after
  # the marketplace list), with and without sessions; the late carry that
  # fails or truncates its copy; and a change with the carry skipped.
  for kind in late late-object late-gone-backup late-session late-exe late-two late-three late-ps late-copy-fails late-copy-truncates rerun rerun-session; do
    fresh "$kind"
    touch "$S/change-link"
    case "$kind" in
      late-object) echo '[]' >"$S/change-link-to" ;;
      late-gone-backup) echo '[]' >"$S/change-link-to"; touch "$S/remove-backup-on-change" ;;
      late-session) echo claude >"$S/session-after-change" ;;
      late-exe) echo '/opt/app space/claude.exe' >"$S/session-after-change" ;;
      late-two|late-three)
        printf '%s\n' claude '/opt/app space/claude.exe' >"$S/session-after-change"
        if [ "$kind" = late-three ]; then echo claude.exe >>"$S/session-after-change"; fi ;;
      late-ps) touch "$S/ps-fails-after-change" ;;
      late-copy-fails) touch "$S/cp-fails-second" ;;
      late-copy-truncates) touch "$S/cp-truncates-second" ;;
      # both runs in the same second: each makes its own folder.
      rerun) installed; echo 1700000000 >"$S/date-at" ;;
      rerun-session) installed; echo claude >"$S/session-after-change" ;;
    esac
    run_switch
    if [ "$kind" = late-gone-backup ]; then
      [ -z "$B" ] && [ -z "$(backups)" ] || fail "a backup folder is left: $(backups)"
      B=$(cat "$S/removed-backup")
    fi
    late_next="close every Claude Code session, then run this file again: the re-run skips the carry and keeps $MS as it is"
    case "$kind" in
      rerun|rerun-session)
        expect_rc 1; left; one_backup
        w_to_skip
        o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already" 'move: 5. remove the link'
        w_stopped "$LATE_STOP" 0 'there before this run' "$late_next"
        streams
        same "$MS" "$C/seed-stale.json" 'skipped carry overwrote store'
        if [ "$kind" = rerun ]; then
          # the first run in a second that holds no backup folder takes the
          # first number, and the next run in that second the second one.
          [ "${B##*/}" = store-backup-20231114-221320-01 ] || fail "the first folder of the second is ${B##*/}, not store-backup-20231114-221320-01"
          rm "$S/change-link"; run_switch; expect_rc 0
          [ "${B##*/}" = store-backup-20231114-221320-02 ] || fail "the second folder of the second is ${B##*/}, not store-backup-20231114-221320-02"
          w_skip; streams
          same "$MS" "$C/seed-stale.json" 'rerun overwrote store'
        fi
        continue ;;
    esac
    w_to_carry; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'
    case "$kind" in
      late)
        expect_rc 0; one_backup
        o "$LATE_HEAD"; w_carried "$CHANGED_COUNTS"; w_final; w_removed; w_done 1 1 1
        same "$S/changed.json" "$MS" 'late carry differs'
        same "$S/changed.json" "$B/$LINKSTORE.final" 'final backup differs'
        same_time "$MS" "$B/$LINKSTORE.final" 'final backup lost timestamp'
        [ "$(cat "$B/on-off.txt")" = "$CHANGED_ON_OFF" ] || fail 'late on/off differs'
        ;;
      late-object)
        expect_rc 1; left; one_backup
        o "$LATE_HEAD"
        restore copy "$B/$LINKSTORE" "$LS" "$B"
        w_stopped "could not read $LS as a JSON object with jq$rt" 1 'installed by this run' "$RESTORE"
        same "$LS" "$S/change-link-to" 'late invalid link store changed'
        same "$MS" "$C/seed-link.json" 'invalid late store overwrote first carry'
        ;;
      late-gone-backup)
        # with no backup folder left, no file can be named to put back.
        expect_rc 1; left
        o "$LATE_HEAD"
        w_stopped "could not read $LS as a JSON object with jq" 1 'installed by this run' "$ASK"
        ;;
      late-copy-*)
        expect_rc 1; left; one_backup
        o "$LATE_HEAD"
        if [ "$kind" = late-copy-fails ]; then
          e "cp: $MS: No space left on device"; reason="could not copy $LS to $MS"
        else reason="the copy at $MS is not a JSON object"; fi
        restore live "$LS" "$MS" "$B"
        w_stopped "$reason; the install is in place, and $MS may not hold the link store's records$rt" 2 'installed by this run' "$RESTORE"
        ;;
      *)
        # this run carried: its re-run does not keep the marketplace store
        # as it is (the recarry cases below run it).
        expect_rc 1; left; one_backup
        if [ "$kind" = late-ps ]; then e 'ps: cannot read the process table'; fi
        w_stopped "$LATE_STOP" 1 'installed by this run' "$LATE_NEXT_CARRIED"
        streams; late_claim_absent; next_names_source
        continue ;;
    esac
    streams
  done
  for kind in no-default sorted; do
    fresh "$kind"
    if [ "$kind" = sorted ]; then seed=$SORT_SEED; expected=$SORT_ON_OFF
    else seed=$NODEFAULT_SEED; expected=$NODEFAULT_ON_OFF; fi
    echo "$seed" >"$LS"
    run_switch; expect_rc 0; one_backup
    w_clean "$expected" 'setting: 2, calibration: 1, default-setting: 0, goal-path: 0, prices: 0'; streams
    [ "$(cat "$B/on-off.txt")" = "$expected" ] || fail 'on/off differs'
  done
  for kind in date mkdir shasum backup-rm link-rm store-rm final on-off network; do
    fresh "guard-$kind"
    case "$kind" in
      date|mkdir|shasum) touch "$S/fail-$kind" ;;
      backup-rm) touch "$S/fail-rm" "$S/fail-backup-rm" "$S/cp-fails-backup" ;;
      link-rm|store-rm) touch "$S/fail-rm" "$S/fail-$kind" ;;
      final) touch "$S/fail-final" "$S/change-link" ;;
      on-off) touch "$S/fail-on-off" ;;
      network) echo 'network unavailable' >"$S/install-fails" ;;
    esac
    run_switch
    case "$kind" in
      date) e 'date: illegal time format'; refused 'date failed' 'run this file again' backup ;;
      mkdir)
        [ "$(wc -l <"$S/mkdir-calls" | tr -d ' ')" = 1 ] || fail 'retried a failed mkdir'
        refused "could not make a backup folder in $PL" "make room in $PL, then run this file again" backup ;;
      shasum)
        e 'shasum: Unrecognized algorithm' 'Type shasum -h for help'
        refused "the SHA-256 rule does not give the marketplace store's name $MARKSTORE" "$ASK" 2 ;;
      backup-rm)
        expect_rc 2; left; one_backup
        w_checks; o 'move: 2. backup'
        e "cp: $B/$MARKSTORE: No space left on device" "rm: $B: Permission denied"
        w_stopped 'a copy into the backup folder failed, and the folder could not be removed' 0 'not read yet' "remove $B, then run this file again"
        streams ;;
      on-off)
        expect_rc 1; left; one_backup
        w_checks; w_backup 1; w_live "$LS"
        e_re ": line [0-9]+: .*/on-off\\.txt: Is a directory\$"
        w_stopped "could not write $B/on-off.txt" 0 'not installed' "$AGAIN"
        streams ;;
      network)
        expect_rc 1; left; one_backup
        w_to_carry; o 'move: 4. install' "$ADDED"
        w_cli_failed install 'network unavailable'
        w_stopped "claude plugin install $PLUGIN failed (its output is above)" 1 'not installed' "$AGAIN"
        streams ;;
      *)
        expect_rc 1; one_backup
        w_to_carry; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'
        case "$kind" in
          link-rm)
            left
            e "rm: $LK: Permission denied"
            w_stopped "could not remove the link $LK" 1 'installed by this run' "$AGAIN" ;;
          store-rm)
            o "  removed the link $LK (the clone it pointed to stays)"
            e "rm: $LS: Permission denied"
            w_stopped "could not remove the link store $LS" 1 'installed by this run' "remove $LS by hand (its copy is in $B), then go on with $GUIDE at \"Move from a link install\", \"Check the move\""
            [ ! -L "$LK" ] || fail 'link remains'
            [ -f "$LS" ] || fail 'store removed' ;;
          final)
            left
            o "$LATE_HEAD"; w_carried "$CHANGED_COUNTS"
            e "cp: $B/$LINKSTORE.final: No space left on device"
            w_stopped "could not copy $LS to $B/$LINKSTORE.final" 1 'installed by this run' "$AGAIN" ;;
        esac
        streams ;;
    esac
  done
  for kind in roots default counts-link counts-market add-auth add-network first-backup installed-missing counts-object-link counts-object-market; do
    fresh "failure-$kind"
    case "$kind" in
      counts-object-link) echo "$LINKSTORE:3" >"$S/object-fails-at" ;;
      counts-object-market) echo "$MARKSTORE:2" >"$S/object-fails-at" ;;
      roots|default|counts-*) echo "$kind" >"$S/jq-filter-fails" ;;
      add-auth) echo 'Authentication required' >"$S/add-fails" ;;
      add-network) echo 'network unavailable' >"$S/add-fails" ;;
      first-backup) touch "$S/fail-first-backup" ;;
      installed-missing) installed; rm "$MS"; touch "$S/cp-fails" ;;
    esac
    run_switch
    if [ "$kind" = first-backup ]; then
      e_cp_full "$LINKSTORE"
      refused "$BACKUP_FAILED" "$FIX" backup
      continue
    fi
    expect_rc 1; left; one_backup
    same "$B/$LINKSTORE" "$C/seed-link.json" 'backup differs'
    case "$kind" in
      roots|default)
        w_checks; w_backup 1; w_live "$LS"
        e "jq: error: Could not open file $LS: Permission denied"
        restore copy "$B/$LINKSTORE" "$LS" "$B"
        w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$RESTORE" ;;
      counts-link|counts-object-link)
        w_checks; w_backup 1; w_live "$LS" "$LINK_ON_OFF"; o 'move: 3. carry' "  carried $LS to $MS; the two compare equal"
        # is_object hides its own read's error; counts' read shows it.
        [ "$kind" != counts-link ] || e "jq: error: Could not open file $LS: Permission denied"
        restore copy "$B/$LINKSTORE" "$LS" "$B"
        w_stopped "could not read $LS as a JSON object with jq$rt" 1 'not installed' "$RESTORE" ;;
      counts-market|counts-object-market)
        w_checks; w_backup 1; w_live "$LS" "$LINK_ON_OFF"; o 'move: 3. carry' "  carried $LS to $MS; the two compare equal" "  link store:        $LINK_COUNTS"
        [ "$kind" != counts-market ] || e "jq: error: Could not open file $MS: Permission denied"
        restore live "$LS" "$MS" "$B"
        w_stopped "could not read $MS as a JSON object with jq$rt" 1 'not installed' "$RESTORE" ;;
      installed-missing)
        w_checks; w_backup 0; w_live "$LS" "$LINK_ON_OFF"; o 'move: 3. carry'
        e "cp: $MS: No space left on device"
        restore live "$LS" "$MS"
        w_stopped "could not copy $LS to $MS; $PLUGIN was installed before this run, and $MS may not hold the link store's records$rt" 2 'there before this run' "$RESTORE" ;;
      add-auth)
        w_to_carry; o 'move: 4. install'
        w_cli_failed add 'Authentication required'; e "$HINT"
        w_stopped 'claude plugin marketplace add modemlaugh/claude-auto-handoff failed' 1 'not installed' "$SIGNIN" ;;
      add-network)
        w_to_carry; o 'move: 4. install'
        w_cli_failed add 'network unavailable'
        w_stopped 'claude plugin marketplace add modemlaugh/claude-auto-handoff failed (its output is above)' 1 'not installed' "$AGAIN" ;;
    esac
    streams
  done
  # the link store's copy fails with no marketplace store to back up: still
  # refused, with the folder removed.
  fresh refuse-first-backup-no-store
  touch "$S/fail-first-backup"; rm "$MS"
  run_switch
  e_cp_full "$LINKSTORE"
  refused "$BACKUP_FAILED" "$FIX" backup
  for kind in installed-stop late-stop; do
    fresh "$kind"
    touch "$S/fail-rm" "$S/fail-link-rm"
    if [ "$kind" = installed-stop ]; then installed
    else touch "$S/change-link"; fi
    run_switch; expect_rc 1; left; one_backup
    if [ "$kind" = installed-stop ]; then
      w_to_skip
      o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already" 'move: 5. remove the link'
      e "rm: $LK: Permission denied"
      w_stopped "could not remove the link $LK" 0 'there before this run' "$AGAIN"
    else
      w_to_carry; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link' "$LATE_HEAD"
      w_carried "$CHANGED_COUNTS"; w_final
      e "rm: $LK: Permission denied"
      w_stopped "could not remove the link $LK" 1 'installed by this run' "$AGAIN"
    fi
    streams
  done
  # a first run that installs the plugin and stops (the link cannot be
  # removed), then a re-run with that cleared: it finds the plugin and the
  # store the first run carried, with neither store changed since, so it
  # skips the carry, keeps that store, and ends done. (A first run that
  # stops at step 5, after a session wrote the link store, is the recarry
  # cases' below.)
  fresh again-guard-link-rm
  touch "$S/fail-rm" "$S/fail-link-rm"
  run_switch; expect_rc 1; left; one_backup
  w_to_carry; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'
  e "rm: $LK: Permission denied"
  w_stopped "could not remove the link $LK" 1 'installed by this run' "$AGAIN"
  streams
  first_folder=$B
  rm -f "$S/fail-rm" "$S/fail-link-rm" "$S/ps-extra"
  run_switch; expect_rc 0
  [ -n "$B" ] && [ "$B" != "$first_folder" ] && [ -d "$first_folder" ] || fail "the re-run's backup folder ($B) is not a second one beside $first_folder"
  w_to_skip "$LINK_ON_OFF"
  o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already" 'move: 5. remove the link'
  w_removed; w_done 0 0 0
  streams
  same "$MS" "$C/seed-link.json" 'the re-run changed the store the first run carried'
  called "plugin install $PLUGIN"
  [ "$(grep -cxF "plugin install $PLUGIN" "$S/calls")" = 1 ] || fail 'the re-run installed the plugin again'
  # the same first run, then a re-run with the link store damaged since: it
  # is a file that is not a JSON object, so there is no store to compare
  # with the carry's copy. The re-run does what it does for an installed
  # plugin with a store of its own: it skips the carry, keeps the
  # marketplace store the first run carried, removes the link and the link
  # store (its copy is in the backup folder), and ends done.
  fresh again-damaged-link-store
  touch "$S/fail-rm" "$S/fail-link-rm"
  run_switch; expect_rc 1; left; one_backup
  w_to_carry; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'
  e "rm: $LK: Permission denied"
  w_stopped "could not remove the link $LK" 1 'installed by this run' "$AGAIN"
  streams
  first_folder=$B
  rm -f "$S/fail-rm" "$S/fail-link-rm" "$S/ps-extra"
  printf '[]\n' >"$LS"
  "$REAL_CP" -p "$LS" "$C/damaged-link.json"
  run_switch; expect_rc 0
  [ -n "$B" ] && [ "$B" != "$first_folder" ] && [ -d "$first_folder" ] || fail "the re-run's backup folder ($B) is not a second one beside $first_folder"
  w_to_skip "$LINK_ON_OFF"
  o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already" 'move: 5. remove the link'
  w_removed; w_done 0 0 0
  streams
  same "$MS" "$C/seed-link.json" 'the re-run changed the store the first run carried'
  same "$B/$LINKSTORE" "$C/damaged-link.json" "the re-run's backup folder does not hold the link store as it was"
  [ ! -e "$LS" ] && [ ! -L "$LK" ] || fail 'the re-run did not remove the link and the link store'
  [ "$(grep -cxF "plugin install $PLUGIN" "$S/calls")" = 1 ] || fail 'the re-run installed the plugin again'
  # the re-run after the stop at step 5. Run 1 carries the link store,
  # installs the plugin, and stops there: a session that loaded the link
  # copy wrote the link store after the backup (a setting, a calibration
  # record), and still runs. The operator closes every session and runs the
  # file again, as the stop says.
  # recarry-late: the marketplace store is as run 1 carried it, so the
  #   session's write is only in the link store: the re-run carries the
  #   link store again, and the marketplace store and on-off.txt hold the
  #   write.
  # recarry-both: a session of the marketplace copy wrote the marketplace
  #   store too, after run 1: each store holds a record the other lacks, so
  #   the re-run stops, names both files, and changes neither.
  # recarry-market (a control): run 1 stops at the link's removal instead,
  #   with the link store as it carried it, and a session writes the
  #   marketplace store: the re-run keeps that store, and its write.
  for kind in late both market; do
    fresh "recarry-$kind"
    if [ "$kind" = market ]; then touch "$S/fail-rm" "$S/fail-link-rm"
    else touch "$S/change-link"; echo claude >"$S/session-after-change"; fi
    run_switch; expect_rc 1; left; one_backup
    w_to_carry; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'
    if [ "$kind" = market ]; then
      e "rm: $LK: Permission denied"
      w_stopped "could not remove the link $LK" 1 'installed by this run' "$AGAIN"
      streams
    else
      w_stopped "$LATE_STOP" 1 'installed by this run' "$LATE_NEXT_CARRIED"
      streams; late_claim_absent; next_names_source
      same "$LS" "$S/changed.json" "run 1 changed the session's write to the link store"
    fi
    same "$MS" "$C/seed-link.json" 'run 1 did not carry the link store as it stood at the backup'
    first_folder=$B
    rm -f "$S/fail-rm" "$S/fail-link-rm" "$S/ps-extra"
    if [ "$kind" != late ]; then
      { "$REAL_JQ" "$MARKET_WRITE" "$MS" >"$C/market-written.json" && cat "$C/market-written.json" >"$MS"; } ||
        fail 'the stand-in session could not write the marketplace store'
    fi
    run_switch
    [ -n "$B" ] && [ "$B" != "$first_folder" ] && [ -d "$first_folder" ] || fail "the re-run's backup folder ($B) is not a second one beside $first_folder"
    case "$kind" in
      late)
        expect_rc 0
        w_checks; w_backup 1; w_live "$LS" "$CHANGED_ON_OFF"; o 'move: 3. carry'; w_carried "$CHANGED_COUNTS"
        o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already" 'move: 5. remove the link'
        w_removed; w_done 1 0 0
        streams_own
        same "$MS" "$S/changed.json" "the re-run did not keep the session's write: $MS is not the link store the session wrote"
        [ "$(cat "$B/on-off.txt")" = "$CHANGED_ON_OFF" ] || fail "the re-run's on-off.txt does not show the session's write"
        ;;
      both)
        expect_rc 1; left
        w_checks; w_backup 1
        both_stop
        same "$MS" "$C/market-written.json" 'the re-run changed the marketplace store'
        same "$LS" "$S/changed.json" 'the re-run changed the link store'
        ;;
      market)
        expect_rc 0
        w_to_skip "$MARKET_WRITE_ON_OFF"
        o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already" 'move: 5. remove the link'
        w_removed; w_done 0 0 0
        streams
        same "$MS" "$C/market-written.json" "the re-run did not keep the marketplace store's own write"
        ;;
    esac
    [ "$(grep -cxF "plugin install $PLUGIN" "$S/calls")" = 1 ] || fail 'the re-run installed the plugin again'
  done
  # the copy that the stop naming both stores asks for ends the re-run.
  # Runs 1 and 2 are recarry-both's. The operator then keeps the link
  # store's records: the first cp -p line of run 2's next step, taken from
  # its output as it printed the line, copies the link store over the
  # marketplace store. The two stores are equal, so neither holds a record
  # the other lacks: run 3 carries nothing, keeps the marketplace store (the
  # link store as the session wrote it), removes the link and the link
  # store, and ends done.
  fresh recarry-both-keep
  touch "$S/change-link"; echo claude >"$S/session-after-change"
  run_switch; expect_rc 1; left; one_backup
  w_to_carry; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'
  w_stopped "$LATE_STOP" 1 'installed by this run' "$LATE_NEXT_CARRIED"
  streams
  rm -f "$S/ps-extra"
  { "$REAL_JQ" "$MARKET_WRITE" "$MS" >"$C/market-written.json" && cat "$C/market-written.json" >"$MS"; } ||
    fail 'the stand-in session could not write the marketplace store'
  run_switch; expect_rc 1; left
  w_checks; w_backup 1
  both_stop
  # the first "cp -p" and its two words, each word as printf %q writes it
  # (a backslash before a space or another character the shell would read).
  keep=$(grep '^Next: ' "$C/stderr.$n" | grep -oE 'cp -p ([^ \\),;]|\\.)+ ([^ \\),;]|\\.)+' | head -n 1)
  if [ -z "$keep" ]; then
    fail "the stop's next step holds no cp -p line: $(grep '^Next: ' "$C/stderr.$n")"
  else
    eval "$keep" || fail "the stop's first cp -p line failed: $keep"
  fi
  run_switch; expect_rc 0
  w_to_skip "$CHANGED_ON_OFF"
  o 'move: 4. install' '  the marketplace claude-auto-handoff is there already' "  $PLUGIN is installed already" 'move: 5. remove the link'
  w_removed; w_done 0 0 0
  streams
  same "$MS" "$S/changed.json" "the re-run did not end with $MS as the link store the session wrote"
  [ ! -e "$LS" ] && [ ! -L "$LK" ] || fail 'the re-run did not remove the link and the link store'
  [ "$(grep -cxF "plugin install $PLUGIN" "$S/calls")" = 1 ] || fail 'the re-run installed the plugin again'
  # a re-run after a carry that cannot read a store for its comparison with
  # the carry's copies stops as a failed read of a store does: exit 1, the
  # store named, the file to put back, and nothing carried or removed. Run 1
  # is again-guard-link-rm's (it carries, installs, and stops at the link's
  # removal). recarry-read-link: the re-run's read of the link store fails;
  # recarry-read-market: its read of the marketplace store.
  for kind in link market; do
    fresh "recarry-read-$kind"
    touch "$S/fail-rm" "$S/fail-link-rm"
    run_switch; expect_rc 1; left; one_backup
    w_to_carry; o 'move: 4. install' "$ADDED" "$INSTALLED" 'move: 5. remove the link'
    e "rm: $LK: Permission denied"
    w_stopped "could not remove the link $LK" 1 'installed by this run' "$AGAIN"
    streams
    first_folder=$B
    rm -f "$S/fail-rm" "$S/fail-link-rm"
    if [ "$kind" = link ]; then echo "$LS" >"$S/jq-S-fails"; else echo "$MS" >"$S/jq-S-fails"; fi
    run_switch; expect_rc 1; left
    [ -n "$B" ] && [ "$B" != "$first_folder" ] && [ -d "$first_folder" ] || fail "the re-run's backup folder ($B) is not a second one beside $first_folder"
    w_checks; w_backup 1
    if [ "$kind" = link ]; then
      e "jq: error: Could not open file $LS: Permission denied"
      restore copy "$B/$LINKSTORE" "$LS" "$first_folder"
      w_stopped "could not read $LS as a JSON object with jq$rt" 0 'there before this run' "$RESTORE"
    else
      e "jq: error: Could not open file $MS: Permission denied"
      restore live "$LS" "$MS" "$first_folder"
      w_stopped "could not read $MS as a JSON object with jq$rt" 0 'there before this run' "$RESTORE"
    fi
    streams
    same "$MS" "$C/seed-link.json" 'the re-run changed the marketplace store'
    same "$LS" "$C/seed-link.json" 'the re-run changed the link store'
    [ "$(grep -cxF "plugin install $PLUGIN" "$S/calls")" = 1 ] || fail 'the re-run installed the plugin again'
  done
  # a control for the cases above: a session starts at the same point and
  # writes nothing, so the link store is as at the backup: the run carries
  # every record, and ends done.
  fresh ok-late-no-write
  echo claude >"$S/session-no-change"
  run_switch; expect_rc 0; one_backup
  w_clean; streams
  same "$MS" "$C/seed-link.json" 'the carry differs from the link store'
  [ "$(cat "$B/on-off.txt")" = "$LINK_ON_OFF" ] || fail 'on/off differs'
  # a failed copy that leaves the link store no store (no object, empty, or
  # removed): the backup copy is the one to put back.
  for damage in invalid empty removed; do
    fresh copy-fails
    touch "$S/cp-fails"
    case "$damage" in
      invalid) echo '[]' >"$S/damage-link" ;;
      empty) : >"$S/damage-link" ;;
      removed) touch "$S/remove-link" ;;
    esac
    run_switch; expect_rc 1; one_backup
    [ -L "$LK" ] || fail 'link removed'
    w_checks; w_backup 1; w_live "$LS" "$LINK_ON_OFF"; o 'move: 3. carry'
    e "cp: $MS: No space left on device"
    restore copy "$B/$LINKSTORE" "$MS" "$B"
    w_stopped "could not copy $LS to $MS; nothing was installed$rt" 2 'not installed' "$RESTORE"
    streams
  done
  # the link store deleted by something else while the run waits on the
  # plugin list: the on/off falls back to the plugin's rule, and the carry
  # finds no store.
  fresh gone-link-store
  touch "$S/remove-store-on-list"
  run_switch; expect_rc 1; one_backup
  w_checks; w_backup 1; w_live none '(default) on'; o 'move: 3. carry'
  restore copy "$B/$LINKSTORE" "$LS" "$B"
  w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$RESTORE"
  streams
  fresh object
  installed
  : >"$MS"
  run_switch; expect_rc 1; left; one_backup
  w_checks; w_backup 1; w_live "$MS"
  restore live "$LS" "$MS" "$B"
  w_stopped "could not read $MS as a JSON object with jq$rt" 0 'there before this run' "$RESTORE"
  streams
  fresh empty-store
  : >"$LS"
  run_switch; expect_rc 1; left; one_backup
  w_checks; w_backup 1; w_live "$LS"
  restore none "" "$LS" "$B"
  w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$ASK"
  streams
  [ ! -e "$B/on-off.txt" ] || fail 'empty store wrote on-off.txt'
  same "$MS" "$C/seed-stale.json" 'market store changed'
  # the link store not JSON, or JSON null; the marketplace store, with the
  # plugin installed (so it is the live store), not JSON or no object. Each
  # read's jq error stays hidden.
  for kind in link-not-json link-null market-not-json market-array; do
    fresh "bad-$kind"
    case "$kind" in
      link-not-json) echo '{"setting:/p/off": {"enabled": false}' >"$LS" ;;
      link-null) echo null >"$LS" ;;
      market-not-json) installed; echo '{"setting:/s/old":' >"$MS" ;;
      market-array) installed; echo '[]' >"$MS" ;;
    esac
    run_switch; expect_rc 1; left; one_backup
    w_checks; w_backup 1
    case "$kind" in
      link-*)
        w_live "$LS"
        restore none "" "$LS" "$B"
        w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$ASK" ;;
      market-*)
        w_live "$MS"
        restore live "$LS" "$MS" "$B"
        w_stopped "could not read $MS as a JSON object with jq$rt" 0 'there before this run' "$RESTORE" ;;
    esac
    streams
  done
  fresh scalar-flag
  echo '{"setting:/p/scalar":true}' >"$LS"
  run_switch; expect_rc 0; one_backup
  w_clean '/p/scalar on
(default) on' 'setting: 1, calibration: 0, default-setting: 0, goal-path: 0, prices: 0'
  streams
  fresh restore-final
  mkdir -p "$E1"
  echo preserved >"$E1/extra.txt"
  printf '%s\n' "$STALE_ON_OFF" >"$E1/on-off.txt"
  cp "$C/seed-stale.json" "$E1/$LINKSTORE"
  cp "$C/seed-link.json" "$E1/$LINKSTORE.final"
  echo '[]' >"$LS"
  run_switch; expect_rc 1; left; newest_is "$B"
  w_checks; w_backup 1; w_live "$LS"
  restore copy "$E1/$LINKSTORE.final" "$LS"
  w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$RESTORE"
  streams
  same "$E1/$LINKSTORE.final" "$C/seed-link.json" 'final backup changed'
  same "$MS" "$C/seed-stale.json" 'market store changed'
  # the walk over the backup folders, with this run's copy of the link store
  # no object (so an earlier folder's copy is the one to put back, if any):
  # an earlier valid copy; two earlier valid copies that differ (the newest
  # wins); a copy with an invalid .final; an invalid copy with a valid
  # .final; a copy that is a folder, empty, or not JSON (none to put back);
  # and a first folder whose marketplace store file is not JSON or no object
  # (still named stale).
  for kind in valid two-earlier final-invalid final-valid copy-folder copy-empty copy-not-json first-not-json first-array; do
    fresh "walk-$kind"
    mkdir -p "$E1"
    src=""; first=""
    case "$kind" in
      valid) echo "$EARLY_ONE" >"$E1/$LINKSTORE"; src="$E1/$LINKSTORE" ;;
      two-earlier) mkdir "$E2"; echo "$EARLY_ONE" >"$E1/$LINKSTORE"; echo "$EARLY_TWO" >"$E2/$LINKSTORE"; src="$E2/$LINKSTORE" ;;
      final-invalid) echo "$EARLY_ONE" >"$E1/$LINKSTORE"; echo '[]' >"$E1/$LINKSTORE.final"; src="$E1/$LINKSTORE" ;;
      final-valid) echo '[]' >"$E1/$LINKSTORE"; echo "$EARLY_ONE" >"$E1/$LINKSTORE.final"; src="$E1/$LINKSTORE.final" ;;
      copy-folder) mkdir "$E1/$LINKSTORE" ;;
      copy-empty) : >"$E1/$LINKSTORE" ;;
      copy-not-json) echo '{"setting:/p/x":' >"$E1/$LINKSTORE" ;;
      first-not-json) echo '{"setting:/s/old":' >"$E1/$MARKSTORE"; first=$E1 ;;
      first-array) echo '[]' >"$E1/$MARKSTORE"; first=$E1 ;;
    esac
    echo '[]' >"$LS"
    run_switch; expect_rc 1; left; newest_is "$B"
    w_checks; w_backup 1; w_live "$LS"
    if [ -n "$src" ]; then
      restore copy "$src" "$LS" "$first"
      w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$RESTORE"
    else
      restore none "" "$LS" "$first"
      w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$ASK"
    fi
    streams
  done
  # this run's copy of the link store valid (the third read of the live one
  # fails): it is the newest, over an earlier folder's valid copy that
  # differs, or its invalid one.
  for kind in two-valid invalid-valid; do
    fresh "newest-$kind"
    echo 1700000000 >"$S/date-at"
    E1="$PL/store-backup-20231114-221320-01"
    mkdir -p "$E1"
    if [ "$kind" = two-valid ]; then echo "$EARLY_ONE" >"$E1/$LINKSTORE"; else echo '[]' >"$E1/$LINKSTORE"; fi
    echo "$LINKSTORE:3" >"$S/object-fails-at"
    run_switch; expect_rc 1; left; newest_is "$B"
    [ "${B##*/}" = store-backup-20231114-221320-02 ] || fail "same-second sequence differs"
    w_checks; w_backup 1; w_live "$LS" "$LINK_ON_OFF"; o 'move: 3. carry' "  carried $LS to $MS; the two compare equal"
    restore copy "$B/$LINKSTORE" "$LS"
    w_stopped "could not read $LS as a JSON object with jq$rt" 1 'not installed' "$RESTORE"
    streams
  done
  # full and obstructed sequences keep every pre-existing entry intact.
  for limit in 98 99; do
    fresh "guard-sequence-$limit"
    echo 1700000000 >"$S/date-at"
    for ((i=1; i<=limit; i++)); do
      d=$(printf '%s/store-backup-20231114-221320-%02d' "$PL" "$i")
      if [ "$i" = 1 ]; then echo occupied >"$d"
      elif [ "$i" = 2 ]; then ln -s missing "$d"
      else mkdir -m 700 "$d"; fi
    done
    if [ "$limit" = 99 ]; then
      run_switch
      refused "could not make a backup folder in $PL" "make room in $PL, then run this file again" backup
    else
      echo '[]' >"$LS"
      run_switch; expect_rc 1; left
      [ "${B##*/}" = store-backup-20231114-221320-99 ] || fail 'last sequence missing'
      w_checks; w_backup 1; w_live "$LS"
      restore none "" "$LS"
      w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$ASK"
      streams
    fi
  done
  fresh no-roots
  echo '{}' >"$LS"
  run_switch; expect_rc 0; one_backup
  w_clean '(default) on' 'setting: 0, calibration: 0, default-setting: 0, goal-path: 0, prices: 0'
  streams
  fresh oldest-no-market
  mkdir -p "$E1"
  echo '[]' >"$LS"
  run_switch; expect_rc 1; newest_is "$B"
  w_checks; w_backup 1; w_live "$LS"
  restore none "" "$LS"
  w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$ASK"
  streams
  fresh oldest-no-market
  mkdir -p "$E1/$MARKSTORE"
  echo '[]' >"$LS"
  run_switch; expect_rc 1; newest_is "$B"
  w_checks; w_backup 1; w_live "$LS"
  restore none "" "$LS"
  w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$ASK"
  streams
  for stale in seed empty; do
    fresh oldest-backup
    mkdir -p "$E1"
    if [ "$stale" = seed ]; then cp "$C/seed-link.json" "$E1/$MARKSTORE"; else : >"$E1/$MARKSTORE"; fi
    echo not-a-folder >"$PL/store-backup-00000000-000000-file"
    chmod +x "$PL/store-backup-00000000-000000-file"
    echo '[]' >"$LS"
    run_switch; expect_rc 1; newest_is "$B"
    w_checks; w_backup 1; w_live "$LS"
    restore none "" "$LS" "$E1"
    w_stopped "could not read $LS as a JSON object with jq$rt" 0 'not installed' "$ASK"
    streams
  done
  fresh reordered
  touch "$S/cp-reorders"
  run_switch; expect_rc 0
  w_clean; streams
  fresh installed
  installed; run_switch; expect_rc 0
  w_skip; streams
  same "$MS" "$C/seed-stale.json" 'installed store overwritten'
  one_backup
  [ "$(cat "$B/on-off.txt")" = "$STALE_ON_OFF" ] || fail 'live on/off differs'
  not_called 'plugin marketplace add modemlaugh/claude-auto-handoff'
  not_called "plugin install $PLUGIN"
  pending_check
[ "$fails" != "$case_fails" ] || echo "PASS: $ENGINE_TAG $case"
done
echo "fails: $fails"
[ "$fails" = 0 ]
