#!/usr/bin/env bash
# /auto-handoff's argument hint against the parser, both read from the module's
# source: the hint's full alternatives, values included, must equal the words
# the parser takes. the parser's words are the dispatch in switchCommand (each
# `word === <CONST>` resolved through its `const` line, and the literal words
# it compares `arg` with) and each handler's own values (the literals it
# compares its value with, the word constants such as AUTO_WORD and
# REFRESH_WORD, and a size where it reads one with asSize). the unit test
# hint.test.ts checks the behavior only; a tests/ file cannot read the module.
#
# env: REGISTER_TS names another copy of the module to read (the suite's own
# negative cases use mutated copies in a temporary folder). The default
# module is read from this repository.

set -u
cd "$(dirname "$0")/.." || exit 1
fails=0
pub=$PWD
REGISTER_TS="${REGISTER_TS:-$pub/handoff/hooks/register.ts}"

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; fails=$((fails + 1)); }

# prints "ok <model>" when the hint and the parser agree, else "bad <why>".
compare() {
  python3 -I - "$REGISTER_TS" <<'PY'
import re, sys
src = open(sys.argv[1]).read()
def bad(why):
    print("bad " + why); sys.exit(0)
# a word constant may be exported (another file of the module imports it).
consts = dict(re.findall(r"^(?:export )?const (\w+) = '([^']*)'$", src, re.M))
def region(start, end_re):
    m = re.search(start, src, re.M)
    if not m: bad("no region " + start)
    e = re.search(end_re, src[m.end():], re.M)
    return src[m.end(): m.end() + (e.start() if e else len(src))]
def resolve(tok):
    if tok.startswith("'"): return tok.strip("'")
    if tok not in consts: bad("unresolved constant " + tok)
    return consts[tok]
# the dispatch, up to the first on/off literal check.
sw = region(r"^(?:export )?const switchCommand\b.*$", r"^  if \(arg !== 'on'")
words = {}
for tok in re.findall(r"\bword === ('[^']*'|\w+)\)", sw):
    words[resolve(tok)] = None
for lit in re.findall(r"\barg === '([^']+)'", sw):
    words.setdefault(lit, set())
# on and off: the literals of the check after the dispatch.
tail = region(r"^(?:export )?const switchCommand\b.*$", r"^\}$")
m = re.search(r"if \(arg !== '(\w+)' && arg !== '(\w+)'\) return \{ text: USAGE \}", tail)
if not m: bad("no on/off check")
for lit in m.groups(): words[lit] = set()
def values(fn_name):
    body = region(r"^async function " + fn_name + r"\b.*$", r"^\}$")
    vals = set()
    for lit in re.findall(r"value !== '(\w+)'", body): vals.add(lit)
    for tok in re.findall(r"value [!=]== ([A-Z_]+)\b", body): vals.add(resolve(tok))
    if "asSize(value)" in body: vals.add("size")
    return vals
dispatch = {}
for tok, fn in re.findall(r"\bword === (\w+)\) return (\w+)\(", sw):
    dispatch[resolve(tok)] = fn
for w, fn in dispatch.items():
    words[w] = values(fn)
for w, v in words.items():
    if v is None: bad("dispatch word with no handler: " + w)
# the parser's alternatives, one string each.
def fmt(w, v): return w if not v else w + " [" + "|".join(sorted(v)) + "]"
parser = sorted(fmt(w, v) for w, v in words.items() if w != "")
if not parser: bad("empty parser extraction")
# the hint's alternatives.
hm = re.search(r"argumentHint: '(.*)',$", src, re.M)
if not hm: bad("no argumentHint")
inner = hm.group(1); inner = inner[1:-1] if inner.startswith("[") and inner.endswith("]") else inner
alts, depth, cur = [], 0, ""
for ch in inner:
    if ch == "[": depth += 1
    if ch == "]": depth -= 1
    if ch == "|" and depth == 0: alts.append(cur); cur = ""
    else: cur += ch
alts.append(cur)
hint = []
for a in alts:
    p = a.split(" ", 1)
    vs = set(p[1].strip("[]").split("|")) if len(p) > 1 else set()
    hint.append(fmt(p[0], vs))
hint.sort()
if hint != parser: bad("hint " + repr(hint) + " differs from the parser " + repr(parser))
print("ok " + "; ".join(parser))
PY
}

check() {
  local out
  out=$(compare 2>&1)
  case "$out" in
    ok\ *) pass "$1: the hint equals the parser's words (${out#ok })" ;;
    *) fail "$1: ${out:-no output from the extraction}" ;;
  esac
}

check "auto-handoff"

# a check that cannot fail proves nothing: each drift below must be refused.
work=$(mktemp -d "${TMPDIR:-/tmp}/command-hint.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
negative() { # <name> <old text> <new text>
  if ! python3 -I - "$REGISTER_TS" "$work/register.ts" "$2" "$3" <<'PY'
import sys
s = open(sys.argv[1]).read()
if s.count(sys.argv[3]) != 1: sys.exit("mutation pattern not found once: " + sys.argv[3])
open(sys.argv[2], "w").write(s.replace(sys.argv[3], sys.argv[4]))
PY
  then fail "negative $1: the mutation did not apply"; return; fi
  case "$(REGISTER_TS="$work/register.ts" compare)" in
    bad\ *) pass "drift is refused: $1" ;;
    *) fail "drift passed: $1" ;;
  esac
}
negative "AUTO_WORD changed" "const AUTO_WORD = 'auto'" "const AUTO_WORD = 'automatic'"
negative "a word added to the dispatch only" "  if (word === METRICS_WORD) return metricsCommand(\$, rest.join(' '))" "  if (word === METRICS_WORD) return metricsCommand(\$, rest.join(' '))
  if (word === 'extra') return metricsCommand(\$, rest.join(' '))"
negative "a hint word cut" "|metrics [refresh]]'," "]',"
negative "a hint value cut" "context-target [size|auto]" "context-target [size]"
negative "REFRESH_WORD changed" "const REFRESH_WORD = 'refresh'" "const REFRESH_WORD = 'fetch'"

[ "$fails" -eq 0 ] || { echo "$fails failed"; exit 1; }
echo "all passed"
