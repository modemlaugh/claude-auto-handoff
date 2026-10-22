#!/usr/bin/env bash
# tests for bin/typecheck.sh: it type-checks the mod folder AUTO_HANDOFF_MOD
# names, relative to the repository (inside it, or out through "..") or
# absolute. a folder the script accepts but tsc does not read leaves only the
# declarations to check, and the script prints "clean" for a mod with type
# errors. the script runs from a scratch repository laid out here, so each
# folder's path has the same shape wherever the suite runs: tsc reads a
# relative include from the folder of its tsconfig, which is elsewhere, and
# does not resolve ".." inside an absolute one. each case runs the script on
# a copy of the mod with a planted type error, or on a clean one; three more
# run it under an exported CDPATH (by its absolute path, and by a relative
# one), and with CLAUDE_CODE_TYPES relative to the repository. the suite
# needs what the script needs (tsc and Claude Code's declarations): without
# them it says so and exits 2, never a pass.

set -u
cd "$(dirname "$0")/.." || exit 1
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT
fails=0

# the scratch repository: the script, the mod, and broken copies of the mod
# inside it, beside it, and elsewhere.
repo="$WORK/repo"
mkdir -p "$repo/bin" || exit 1
cp bin/typecheck.sh "$repo/bin/" || exit 1
cp -R handoff "$repo/handoff" || exit 1
for at in "$repo/inside" "$WORK/beside" "$WORK/elsewhere/broken"; do
  mkdir -p "$(dirname "$at")" || exit 1
  cp -R handoff "$at" || exit 1
  printf '\nconst wrong: number = "not a number"\n' >>"$at/hooks/register.ts"
done

# expect <case> <want exit> <mod folder> [relative] — runs the script on the
# folder, by its absolute path; relative: from $WORK, as repo/bin/typecheck.sh.
expect() {
  if [ "${4:-}" = relative ]; then
    (cd "$WORK" && AUTO_HANDOFF_MOD="$3" bash repo/bin/typecheck.sh) >"$WORK/out" 2>&1
  else
    AUTO_HANDOFF_MOD="$3" bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
  fi
  local rc=$?
  if [ "$rc" = 2 ]; then
    echo "cannot run: bin/typecheck.sh exits 2: $(tail -n 1 "$WORK/out")"
    exit 2
  fi
  if [ "$rc" = "$2" ]; then
    echo "ok    $1"
  else
    echo "FAIL  $1: exit $rc, want $2"
    sed 's/^/      /' "$WORK/out"
    fails=$((fails + 1))
  fi
}

expect 'the default folder is clean' 0 handoff
expect 'a folder inside the repository with a type error fails' 1 inside
expect 'a folder out through ".." with a type error fails' 1 ../beside
expect 'an absolute folder with a type error fails' 1 "$WORK/elsewhere/broken"
expect 'an absolute folder that is clean passes' 0 "$repo/handoff"

# an exported CDPATH: cd looks a relative name up through it, and prints the
# folder it found. a decoy folder first in it holds a mod with a type error,
# and a repository (a bin folder, and a mod with a type error): the default
# folder must be the repository's, and one path. the script run by a
# relative path looks that path up too, in its cd to the repository.
mkdir -p "$WORK/decoy/repo/bin" && cp -R "$WORK/beside" "$WORK/decoy/handoff" &&
  cp -R "$WORK/beside" "$WORK/decoy/repo/handoff" || exit 1
export CDPATH="$WORK/decoy:."
expect 'an exported CDPATH does not move the default folder' 0 handoff
expect 'an exported CDPATH does not move the repository the script runs in' 0 handoff relative
unset CDPATH

# CLAUDE_CODE_TYPES relative to the repository: the script finds it there,
# and tsc must read that same file, though the tsconfig is elsewhere. the
# declarations are copied into the repository, so the path has no "..": one
# that climbs to / would resolve from any folder deep enough.
types=$(AUTO_HANDOFF_MOD=handoff bash "$repo/bin/typecheck.sh" 2>/dev/null |sed -n 's/^declarations: .* (\(.*\))$/\1/p')
[ -f "$types" ] || { echo "cannot run: no declarations path in the script's output"; exit 2; }
mkdir -p "$repo/types" && cp "$types" "$repo/types/claude-code.d.ts" || exit 1
export CLAUDE_CODE_TYPES=types/claude-code.d.ts
expect 'CLAUDE_CODE_TYPES relative to the repository is read' 0 handoff
unset CLAUDE_CODE_TYPES

echo "fails: $fails"
[ "$fails" = 0 ]
