#!/usr/bin/env bash
# shellcheck disable=SC2016 # the cases plant literal backticks and ${ in copies of the docs and the code
# tests for bin/docs-check.py, the check each pull request runs on the docs:
# every name the README and the process diagram cite (a file of the tree, a
# tool, a command's word, a file the plugin writes, an environment variable,
# a marker the plugin prints) must be in the code, and the diagram's SVG must
# record the digest of the .dot it was drawn from.
#
# each failing case breaks one thing in a copy of the tree and requires the
# check to fail and name it. the tree as it is, and the copy before any
# break, must pass. hermetic: every file is in one mktemp folder.
# env: DOCS_CHECK (default bin/docs-check.py) is the check under test.

set -u
cd "$(dirname "$0")/.." || exit 1
CHECK="${DOCS_CHECK:-bin/docs-check.py}"
[ -f "$CHECK" ] || { echo "FAIL: no check at $CHECK"; exit 1; }
PY=$(command -v python3) || { echo "FAIL: python3 is not on PATH"; exit 1; }
DOT=docs/diagrams/auto-handoff-process.dot
SVG=docs/diagrams/auto-handoff-process.svg
LIST=release/published-paths.txt
fails=0

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; fails=$((fails + 1)); }

T=$(mktemp -d "${TMPDIR:-/tmp}/test-docs-check.XXXXXX") || exit 1
trap 'rm -rf "$T"' EXIT

# a copy of the tree's files, without .git: in a checkout, the files git
# tracks and the new ones it does not ignore; in a copy of one, every file.
# where the tree has a published list, only the list and the files on it, as
# the public repository holds them.
if [ "$(git rev-parse --show-toplevel 2>/dev/null)" = "$(pwd -P)" ]; then
  git ls-files -z --cached --others --exclude-standard >"$T/files" || { echo "FAIL: git ls-files failed"; exit 1; }
else
  : >"$T/files"
fi
base="$T/base"
mkdir -p "$base"
"$PY" -I - "$T/files" "$base" "$LIST" <<'PY' || { echo "FAIL: could not copy the tree"; exit 1; }
import os, shutil, sys
files, dest_root, listed = sys.argv[1:4]
names = [os.fsdecode(raw) for raw in open(files, 'rb').read().split(b'\0') if raw]
if not names:  # not a checkout: every file, .git left out
    for folder, dirs, found in os.walk('.'):
        dirs[:] = [d for d in dirs if d != '.git']
        names += [os.path.relpath(os.path.join(folder, n)) for n in found]
entries = None
if os.path.isfile(listed):
    entries = [line.strip() for line in open(listed, encoding='utf-8')]
    entries = [e for e in entries if e and not e.startswith('#')]
def wanted(name):
    if entries is None or name == listed:
        return True
    return any(name == e or (e.endswith('/') and name.startswith(e)) for e in entries)
for name in names:
    if os.path.isfile(name) and wanted(name):  # a file deleted in the tree is left out
        dest = os.path.join(dest_root, name)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copyfile(name, dest)
PY

# run <dir> [args]: the check on a tree; its output in $out, its exit in $rc.
run() { out=$("$PY" -I "$CHECK" --root "$@" 2>&1); rc=$?; }

# fails_naming <case> <text>...: the check exited 1, and its output holds
# each text.
fails_naming() {
  local name=$1 text
  shift
  if [ "$rc" != 1 ]; then
    fail "$name (exit $rc, wanted 1: $(head -c 400 <<<"$out" | tr '\n' '|'))"
    return
  fi
  for text in "$@"; do
    if ! grep -qF -- "$text" <<<"$out"; then
      fail "$name (the output does not name '$text': $(head -c 400 <<<"$out" | tr '\n' '|'))"
      return
    fi
  done
  pass "$name"
}

passes() {
  if [ "$rc" = 0 ]; then pass "$1"; else fail "$1 (exit $rc: $(head -c 400 <<<"$out" | tr '\n' '|'))"; fi
}

# fresh <name>: a new copy of the tree, in $c.
fresh() { c="$T/$1"; cp -R "$base" "$c"; }

# append <file> <line>: a line at the end of a file of the copy.
append() { printf '%s\n' "$2" >>"$c/$1"; }

# replace <file> <old> <new>: every <old> in a file of the copy.
replace() {
  "$PY" -I - "$c/$1" "$2" "$3" <<'PY' || fail "setup: $1 holds no '$2'"
import sys
path, old, new = sys.argv[1:4]
s = open(path, encoding='utf-8').read()
if old not in s:
    sys.exit(1)
open(path, 'w', encoding='utf-8').write(s.replace(old, new))
PY
}

# rename <old> <new>: the code renames a name: every file under handoff/,
# examples/ and .claude-plugin/ of the copy; the README and the diagram keep
# the old name.
rename() {
  "$PY" -I - "$c" "$1" "$2" <<'PY' || fail "setup: the code holds no '$1'"
import os, sys
root, old, new = sys.argv[1:4]
hits = 0
for top in ('handoff', 'examples', '.claude-plugin'):
    for folder, _, names in os.walk(os.path.join(root, top)):
        for name in names:
            path = os.path.join(folder, name)
            try:
                s = open(path, encoding='utf-8').read()
            except (OSError, UnicodeDecodeError):
                continue
            if old in s:
                hits += 1
                open(path, 'w', encoding='utf-8').write(s.replace(old, new))
sys.exit(0 if hits else 1)
PY
}

# redigest: record the copy's .dot digest in its SVG, as render does, so a
# case that edits the .dot fails on the name it plants, not on the digest.
redigest() {
  "$PY" -I - "$c/$DOT" "$c/$SVG" <<'PY' || fail "setup: the SVG records no digest"
import hashlib, re, sys
digest = hashlib.sha256(open(sys.argv[1], 'rb').read()).hexdigest()
s = open(sys.argv[2], encoding='utf-8').read()
t, n = re.subn(r'<!-- source sha256 [0-9a-f]{64} -->', f'<!-- source sha256 {digest} -->', s)
if n != 1:
    sys.exit(1)
open(sys.argv[2], 'w', encoding='utf-8').write(t)
PY
}

# recorded <dir>: whether the SVG there records the digest of the .dot there.
recorded() {
  "$PY" -I - "$1/$DOT" "$1/$SVG" <<'PY'
import hashlib, sys
digest = hashlib.sha256(open(sys.argv[1], 'rb').read()).hexdigest()
sys.exit(0 if f'<!-- source sha256 {digest} -->' in open(sys.argv[2], encoding='utf-8').read() else 1)
PY
}

# -- the tree passes --

run "$PWD"
passes "the tree as it is passes"
run "$base"
passes "a copy of the tree passes, before any break"
fresh claude-code-names
append README.md 'Claude Code keeps its own `settings.json`, reads `CLAUDE_CODE_SOME_SETTING` itself, and `/clear` is its own command.'
run "$c"
passes "Claude Code's own names in the README pass"

# -- a file of the tree that the README cites --

fresh link-missing
append README.md 'See [the guide](docs/no-such-guide.md#start).'
run "$c"
fails_naming "a link to a file the tree lacks fails" 'README.md cites `docs/no-such-guide.md`, a file the tree does not have'

fresh path-missing
append README.md 'Run `examples/no-such.sh` for it.'
run "$c"
fails_naming "a cited path the tree lacks fails" 'README.md cites `examples/no-such.sh`, a file the tree does not have'

fresh top-doc-missing
append README.md 'See `NOSUCH.md` for it.'
run "$c"
fails_naming "a cited top-level doc the tree lacks fails" 'README.md cites `NOSUCH.md`, a file the tree does not have'

if [ -f "$base/$LIST" ]; then
  fresh off-list
  # the name is built here, so this published file does not cite a file
  # the tree lacks.
  t=unlisted-tool
  printf 'echo private\n' >"$c/bin/$t.sh"
  append README.md "Run \`bin/$t.sh\` first."
  run "$c"
  fails_naming "a cited file that is not on the published list fails" "bin/$t.sh" 'published list'
else
  echo "SKIP: a cited file off the published list (the tree has no $LIST)"
fi

# -- a name the code dropped --

fresh tool
rename mcp__auto-handoff__handoff mcp__auto-handoff__pass
run "$c"
fails_naming "a tool the code renamed fails" 'README.md cites the tool `mcp__auto-handoff__handoff`' 'auto-handoff-process.dot cites the tool `mcp__auto-handoff__handoff`'

fresh command-word
rename '|metrics [refresh]' '|stats [refresh]'
run "$c"
fails_naming "an /auto-handoff word the code no longer takes fails" 'README.md cites `/auto-handoff metrics`'

fresh second-word
rename '|metrics [refresh]' '|metrics [update]'
run "$c"
fails_naming "a second /auto-handoff word the code no longer takes fails" 'README.md cites `/auto-handoff metrics refresh`: `refresh` is not a word of /auto-handoff metrics'

fresh bare-second-word
rename 'context-target [size|auto]' 'context-target [size|calibrate]'
run "$c"
fails_naming "a second word with no /auto-handoff before it is checked too" 'README.md cites `context-target auto`: `auto` is not a word of /auto-handoff context-target' 'README.md cites `/auto-handoff context-target auto`'

fresh size
append README.md 'A fixed size: `/auto-handoff context-target 300K`, or `context-target 300,000`.'
run "$c"
passes "a size stands for the argument hint's size word"

fresh not-a-size
append README.md 'A wrong word: `/auto-handoff context-target huge`.'
run "$c"
fails_naming "a second word that is no word of the hint and no size fails" '`huge` is not a word of /auto-handoff context-target'

fresh no-second
append README.md 'A word after one that takes none: `/auto-handoff on please`.'
run "$c"
passes "a word after a command word that takes no words is not checked"

fresh shape
rename 'argument-hint: "[clear|compact]"' 'argument-hint: "[clear|tidy]"'
run "$c"
fails_naming "a /handoff shape the skill no longer takes fails" 'README.md cites `/handoff compact`' 'auto-handoff-process.dot cites'

fresh file-name
rename goal-path.jsonl goal-log.jsonl
run "$c"
fails_naming "a file name the code no longer writes fails" 'README.md cites the file name `goal-path.jsonl`'

fresh longer-file-name
rename cleared-for-handoff.json cleared-for-handoff.jsonl
run "$c"
fails_naming "a longer file name in the code does not stand for the cited one" 'README.md cites the file name `cleared-for-handoff.json`'

fresh prefixed-file-name
rename goal-path.jsonl old-goal-path.jsonl
run "$c"
fails_naming "  nor one the code lengthens at its start" 'README.md cites the file name `goal-path.jsonl`'

fresh placeholder-name
# shellcheck disable=SC2016  # the names are literal code text.
{ rename 'context-${' 'reading-${'; rename 'context-$session_id' 'reading-$session_id'; }
run "$c"
fails_naming "a file name with a placeholder the code no longer writes fails" 'README.md cites the file name `context-<session id>.json`' 'auto-handoff-process.dot cites the file name `context-<session id>.json`'

fresh env
rename CLAUDE_CONFIG_DIR CLAUDE_CONFIG_HOME
run "$c"
fails_naming "an environment variable the code no longer reads fails" 'README.md cites the environment variable `CLAUDE_CONFIG_DIR`'

fresh longer-name
rename CLAUDE_CONFIG_DIR CLAUDE_CONFIG_DIRS
run "$c"
fails_naming "a longer name in the code does not stand for the cited one" 'README.md cites the environment variable `CLAUDE_CONFIG_DIR`'

fresh gauge
rename '[Context gauge]' '[Context meter]'
run "$c"
fails_naming "a marker the code no longer prints fails" 'README.md cites the marker `[Context gauge]`' 'auto-handoff-process.dot cites the marker `[Context gauge]`'

fresh tag
rename '<continuation>' '<handoff-plan>'
run "$c"
fails_naming "a tag the code no longer writes fails" 'README.md cites the marker `<continuation>`' 'auto-handoff-process.dot cites the marker `<continuation>`'

fresh no-hint
replace handoff/SKILL.md 'argument-hint: "[clear|compact]"' 'hint: none'
run "$c"
fails_naming "a /handoff the skill gives no argument hint fails" 'README.md cites `/handoff' 'no argument hint to check it by'

fresh fenced
printf '%s\n' '' '```sh' 'echo `examples/no-such.sh` `NO_SUCH_VAR`' '```' >>"$c/README.md"
run "$c"
passes "a fenced block's text is not read for names"

# -- a name the diagram cites --

fresh dot-tool
replace "$DOT" 'fresh [label="The fresh context' 'fresh [label="mcp__auto-handoff__nosuch: the fresh context'
redigest
run "$c"
fails_naming "a tool only the diagram cites fails" 'auto-handoff-process.dot cites the tool `mcp__auto-handoff__nosuch`'

fresh dot-shape
replace "$DOT" '/handoff [clear | compact]' '/handoff [clear | tidy]'
redigest
run "$c"
fails_naming "a /handoff shape only the diagram cites fails" 'auto-handoff-process.dot cites `/handoff [clear | tidy]`: `tidy`'

fresh dot-file-name
replace "$DOT" 'context-<session id>.json' 'ctx-<session id>.json'
redigest
run "$c"
fails_naming "a file name only the diagram cites fails" 'auto-handoff-process.dot cites the file name `ctx-<session id>.json`'

# -- the SVG and its source --

fresh stale
append "$DOT" '// a later edit'
run "$c"
fails_naming "a .dot changed after its SVG was drawn fails" "$SVG" 'render'

fresh no-digest
"$PY" -I - "$c/$SVG" <<'PY' || fail "setup: the SVG records no digest"
import re, sys
s = open(sys.argv[1], encoding='utf-8').read()
t, n = re.subn(r'<!-- source sha256 [0-9a-f]{64} -->\n?', '', s)
if n != 1:
    sys.exit(1)
open(sys.argv[1], 'w', encoding='utf-8').write(t)
PY
run "$c"
fails_naming "an SVG that records no digest fails" "$SVG"

fresh no-svg
rm "$c/$SVG"
run "$c"
fails_naming "a missing SVG fails" "$SVG"

fresh no-dot
rm "$c/$DOT"
run "$c"
fails_naming "a missing .dot fails" "$DOT"

run "$T/no-such-tree"
if [ "$rc" = 2 ]; then pass "a root that is not a tree is refused"; else fail "a root that is not a tree is refused (exit $rc)"; fi

# -- render --

if command -v dot >/dev/null 2>&1; then
  fresh render
  append "$DOT" '// a later edit'
  out=$("$PY" -I "$CHECK" render --root "$c" 2>&1)
  rc=$?
  if [ "$rc" = 0 ] && recorded "$c"; then
    pass "render draws the SVG and records the .dot's digest"
  else
    fail "render draws the SVG and records the .dot's digest (exit $rc: $(head -c 400 <<<"$out" | tr '\n' '|'))"
  fi
  run "$c"
  passes "the check passes after render"
else
  echo "SKIP: render (Graphviz's dot is not on PATH)"
fi

fresh render-no-dot
append "$DOT" '// a later edit'
cp "$c/$SVG" "$T/svg-before"
out=$(PATH=/nonexistent "$PY" -I "$CHECK" render --root "$c" 2>&1)
rc=$?
if [ "$rc" = 2 ] && grep -qF 'dot' <<<"$out" && cmp -s "$c/$SVG" "$T/svg-before"; then
  pass "render with no Graphviz is refused and leaves the SVG as it was"
else
  fail "render with no Graphviz is refused and leaves the SVG as it was (exit $rc: $(head -c 400 <<<"$out" | tr '\n' '|'))"
fi

echo
if [ "$fails" -eq 0 ]; then
  echo "docs-check suite: all passed"
  exit 0
fi
echo "docs-check suite: $fails failed"
exit 1
