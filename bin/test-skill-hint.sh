#!/usr/bin/env bash
# the handoff skill's argument-hint (what /handoff shows while it is typed)
# names exactly the shape words the code takes. the code's words are read
# from the module's own two lists: the shape set and the tool's shape enum.
# the unit test hint.test.ts does the same for /auto-handoff's hint; a
# tests/ file cannot read SKILL.md (the sandbox allows no file reads), so
# this one is a shell suite.
#
# env: SKILL and REGISTER_TS name other files to read (the suite's own
# negative cases use copies in a temporary folder). The default files
# are read from this repository.

set -u
cd "$(dirname "$0")/.." || exit 1
fails=0
pub=$PWD
SKILL="${SKILL:-$pub/handoff/SKILL.md}"
REGISTER_TS="${REGISTER_TS:-$pub/handoff/hooks/register.ts}"

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; fails=$((fails + 1)); }

# the words of a hint written "[a|b]", sorted, one a line.
words() { tr -d '[]"'"'" <<<"$1" | tr '|' '\n' | sort; }

# the skill's hint, from its frontmatter.
skill_hint() { awk '/^---$/ { n++; next } n == 1 && /^argument-hint:/ { sub(/^argument-hint: */, ""); print; exit }' "$SKILL"; }

# the shape words in the module: the set's literal list (the set exported
# or not), and the schema's.
set_words() { sed -n "s/^\(export \)\{0,1\}const SHAPES: .*new Set<HandoffShape>(\[\(.*\)\])$/\2/p" "$REGISTER_TS" | tr -d "' " | tr ',' '\n' | sort; }
enum_words() { sed -n "s/^ *enum: \[\(.*\)\],$/\1/p" "$REGISTER_TS" | tr -d "' " | tr ',' '\n' | sort; }

check() {
  local name="$1" hint code1 code2
  hint=$(skill_hint)
  if [ -z "$hint" ]; then fail "$name: SKILL.md has no argument-hint"; return; fi
  code1=$(set_words)
  code2=$(enum_words)
  if [ -z "$code1" ] || [ "$code1" != "$code2" ]; then
    fail "$name: the shape set and the tool's shape enum differ or were not found ('$code1' / '$code2')"
    return
  fi
  if [ "$(words "$hint")" = "$code1" ]; then pass "$name: the hint '$hint' names the shapes the code takes"
  else fail "$name: the hint '$hint' differs from the code's shapes ($(tr '\n' ' ' <<<"$code1"))"; fi
}

check "handoff skill"

# a check that cannot fail proves nothing: a hint with a word too many, one
# too few, and none must each fail.
work=$(mktemp -d "${TMPDIR:-/tmp}/skill-hint.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
for bad in '[clear|compact|retry]' '[clear]' ''; do
  { echo '---'; echo 'name: handoff'; [ -n "$bad" ] && echo "argument-hint: $bad"; echo '---'; } >"$work/SKILL.md"
  out=$(SKILL="$work/SKILL.md" check "negative '$bad'")
  if [ "$(grep -c '^FAIL' <<<"$out")" -eq 1 ]; then pass "a wrong hint '$bad' is refused"; else fail "a wrong hint '$bad' passed"; fi
done

[ "$fails" -eq 0 ] || { echo "$fails failed"; exit 1; }
echo "all passed"
