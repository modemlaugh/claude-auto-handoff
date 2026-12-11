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
# one), and with CLAUDE_CODE_TYPES relative to the repository. then the
# declarations folder: one that does not exist yet, one another account
# owns, one others can write to, one find cannot check, or a link there, is
# refused; the declarations' first line is printed in printable ASCII only;
# a path that holds a quote stays one path in the tsconfig, and one that
# holds a backslash is refused; and python3 loads no json.py from the
# repository. the suite needs what the script needs (tsc and Claude Code's
# declarations): without them it says so and exits 2, never a pass.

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
# a json.py in the repository's root, the folder the script runs in: python3
# run without -I looks there first for the json module the script imports.
# this one writes no JSON, and leaves a mark that it ran (checked at the end).
cat >"$repo/json.py" <<'PY' || exit 1
import os
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "json.py-ran"), "w").close()
def dumps(*args, **kwargs):
    return "not JSON: a json.py in the repository was loaded"
PY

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

# the folder Claude Code writes its declarations to is a fixed path in the
# shared /tmp, which another account can make first. the script takes it only
# when it and its parent are the user's own and no one else can write to
# them, and takes only a regular file there, not a link. CLAUDE_CODE_TYPES_BASE
# stands in for /tmp/claude-<uid>/bundled-skills, and a stub claude names the
# version folder. each refusal exits 2, and says why.
mkdir -p "$WORK/stub" || exit 1
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$WORK/stub/claude" && chmod +x "$WORK/stub/claude" || exit 1
# plant <base>: the declarations under <base>, as Claude Code lays them out;
# the folders made with mode 0700.
plant() {
  mkdir -p "$1/9.9.9/x/plugin-authoring/types" && chmod -R 0700 "$(dirname "$1")" &&
    cp "$types" "$1/9.9.9/x/plugin-authoring/types/claude-code.d.ts"
}
# stops <case> <text> <name=value>... — the script, with those settings added
# to its environment, exits 2 and its output holds <text>.
stops() {
  local name=$1 text=$2
  shift 2
  env "$@" bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
  local rc=$?
  if [ "$rc" = 2 ] && grep -qF -- "$text" "$WORK/out"; then
    echo "ok    $name"
  else
    echo "FAIL  $name: exit $rc, want 2 and '$text'"
    sed 's/^/      /' "$WORK/out"
    fails=$((fails + 1))
  fi
}
# refuses <case> <base> <text> [<name=value>...] — stops, with that base, the
# stub claude and the default mod; settings given after <text> come last, so
# they win.
refuses() {
  local name=$1 base=$2 text=$3
  shift 3
  stops "$name" "$text" PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff "$@"
}
# refuses_cause <case> <base> <path> <cause> [<name=value>...] — each
# refusal names that path and cause, the way past it, and no other cause.
refuses_cause() {
  local name=$1 base=$2 path=$3 cause=$4 other bad=0
  shift 4
  refuses "$name" "$base" "$path: $cause" "$@"
  grep -qF 'set CLAUDE_CODE_TYPES to the declarations file' "$WORK/out" || bad=1
  for other in "not the user's own" 'others can write to it' 'permission test could not run' 'a link'; do
    [ "$other" = "$cause" ] && continue
    if grep -qF "$other" "$WORK/out"; then bad=1; fi
  done
  if [ "$bad" = 0 ]; then
    echo "ok    $name: only its cause and CLAUDE_CODE_TYPES"
  else
    echo "FAIL  $name: want only its cause and CLAUDE_CODE_TYPES"
    sed 's/^/      /' "$WORK/out"
    fails=$((fails + 1))
  fi
}
plant "$WORK/own/bundled-skills" || exit 1
PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$WORK/own/bundled-skills" \
  expect 'declarations in a folder of the user'"'"'s own are read' 0 handoff
if grep -qF "($WORK/own/bundled-skills/9.9.9/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
  echo "ok    the declarations read are the ones in that folder"
else
  echo "FAIL  the declarations read are the ones in that folder: $(grep '^declarations:' "$WORK/out")"
  fails=$((fails + 1))
fi
# An installed version may have started without loading its declarations.
# Search past that empty newest folder, in numeric version order.
printf '#!/bin/sh\necho "9.9.11 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
for chosen in 9.9.9 9.9.10; do
  base="$WORK/fallback-$chosen/bundled-skills"
  plant "$base" && mkdir -p "$base/9.9.11" || exit 1
  if [ "$chosen" = 9.9.10 ]; then
    cp -R "$base/9.9.9" "$base/9.9.10" || exit 1
  fi
  env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
    bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
  rc=$?
  if [ "$rc" = 0 ] && grep -qF "using $chosen's" "$WORK/out" &&
    grep -qF "($base/$chosen/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
    echo "ok    an empty newest folder falls back to $chosen"
  else
    echo "FAIL  an empty newest folder falls back to $chosen: exit $rc, want 0 and version $chosen"
    sed 's/^/      /' "$WORK/out"
    fails=$((fails + 1))
  fi
done
# Text order puts the older declarations first; numeric patch order must
# choose the newer file even when the running version has none.
printf '#!/bin/sh\necho "9.9.10 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/numeric-order/bundled-skills"
plant "$base" && cp -R "$base/9.9.9" "$base/9.9.8" && mkdir -p "$base/9.9.10" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
rc=$?
if [ "$rc" = 0 ] && grep -qF "using 9.9.9's" "$WORK/out" &&
  grep -qF "($base/9.9.9/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
  echo "ok    fallback chooses numeric patch order over text order"
else
  echo "FAIL  fallback chooses numeric patch order over text order: exit $rc, want 0 and version 9.9.9"
  sed 's/^/      /' "$WORK/out"
  fails=$((fails + 1))
fi

# Numeric minor order must win even when the older version has a larger patch.
printf '#!/bin/sh\necho "9.10.1 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/numeric-minor-order/bundled-skills"
plant "$base" || exit 1
cp -R "$base/9.9.9" "$base/9.10.0" && mkdir -p "$base/9.10.1" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
rc=$?
if [ "$rc" = 0 ] && grep -qF "using 9.10.0's" "$WORK/out" &&
  grep -qF "($base/9.10.0/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
  echo "ok    fallback chooses numeric minor order over patch order"
else
  echo "FAIL  fallback chooses numeric minor order over patch order: exit $rc, want 0 and version 9.10.0"
  sed 's/^/      /' "$WORK/out"
  fails=$((fails + 1))
fi
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1

# Numeric major order must win over larger minor and patch numbers.
printf '#!/bin/sh\necho "10.0.1 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/numeric-major-order/bundled-skills"
plant "$base" || exit 1
mv "$base/9.9.9" "$base/9.10.9" || exit 1
cp -R "$base/9.10.9" "$base/10.0.0" && mkdir -p "$base/10.0.1" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
rc=$?
if [ "$rc" = 0 ] && grep -qF "using 10.0.0's" "$WORK/out" &&
  grep -qF "($base/10.0.0/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
  echo "ok    fallback chooses numeric major order over patch order"
else
  echo "FAIL  fallback chooses numeric major order over patch order: exit $rc, want 0 and version 10.0.0"
  sed 's/^/      /' "$WORK/out"
  fails=$((fails + 1))
fi
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1

# Just after an update no folder of the running version exists yet: the
# search starts at the newest folder there is, and takes it.
printf '#!/bin/sh\necho "9.9.10 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/no-running-folder/bundled-skills"
plant "$base" && cp -R "$base/9.9.9" "$base/9.9.8" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
rc=$?
if [ "$rc" = 0 ] && grep -qF "using 9.9.9's" "$WORK/out" &&
  grep -qF "($base/9.9.9/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
  echo "ok    fallback with no folder of the running version takes the newest folder"
else
  echo "FAIL  fallback with no folder of the running version takes the newest folder: exit $rc, want 0 and version 9.9.9"
  sed 's/^/      /' "$WORK/out"
  fails=$((fails + 1))
fi

# Two empty folders newer than the declarations: the search goes past both,
# and takes the first folder with declarations, not the second one it tries.
printf '#!/bin/sh\necho "9.9.12 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/two-empty-folders/bundled-skills"
plant "$base" && cp -R "$base/9.9.9" "$base/9.9.10" && mkdir -p "$base/9.9.11" "$base/9.9.12" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
rc=$?
if [ "$rc" = 0 ] && grep -qF "using 9.9.10's" "$WORK/out" &&
  grep -qF "($base/9.9.10/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
  echo "ok    fallback goes past two empty newer folders to the first with declarations"
else
  echo "FAIL  fallback goes past two empty newer folders to the first with declarations: exit $rc, want 0 and version 9.9.10"
  sed 's/^/      /' "$WORK/out"
  fails=$((fails + 1))
fi
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1

# The running version starts a new release line: its folder is empty, and the
# newest declarations are on the line before. The search does not stay on the
# running version's own line.
printf '#!/bin/sh\necho "9.10.0 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/new-release-line/bundled-skills"
plant "$base" && cp -R "$base/9.9.9" "$base/9.9.10" && mkdir -p "$base/9.10.0" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
rc=$?
if [ "$rc" = 0 ] && grep -qF "using 9.9.10's" "$WORK/out" &&
  grep -qF "($base/9.9.10/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
  echo "ok    fallback from the first folder of a new release line takes the newest declarations of the line before"
else
  echo "FAIL  fallback from the first folder of a new release line takes the newest declarations of the line before: exit $rc, want 0 and version 9.9.10"
  sed 's/^/      /' "$WORK/out"
  fails=$((fails + 1))
fi
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1

# Folders newer than the running version hold declarations: the running
# version's folder is empty, and the newest of those folders is taken, not an
# older one and not one that is merely the nearest.
printf '#!/bin/sh\necho "9.9.10 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/newer-than-running/bundled-skills"
plant "$base" && cp -R "$base/9.9.9" "$base/9.9.11" && cp -R "$base/9.9.9" "$base/9.9.12" &&
  mkdir -p "$base/9.9.10" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>&1
rc=$?
if [ "$rc" = 0 ] && grep -qF "using 9.9.12's" "$WORK/out" &&
  grep -qF "($base/9.9.12/x/plugin-authoring/types/claude-code.d.ts)" "$WORK/out"; then
  echo "ok    fallback takes the newest declarations even when they are newer than the running version"
else
  echo "FAIL  fallback takes the newest declarations even when they are newer than the running version: exit $rc, want 0 and version 9.9.12"
  sed 's/^/      /' "$WORK/out"
  fails=$((fails + 1))
fi
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1

# No version folder has declarations, and both folders of the checks above
# pass: the script stops at the end, with the whole message that names the
# way out, on the error stream, and exits 2. The earlier stop for a folder that
# does not exist starts with the same words, so only the whole line tells them
# apart.
printf '#!/bin/sh\necho "9.9.11 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/no-declarations/bundled-skills"
mkdir -p "$base/9.9.11" "$base/9.9.9" && chmod 0700 "$WORK/no-declarations" "$base" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>"$WORK/err"
rc=$?
if [ "$rc" = 2 ] &&
  grep -qxF 'no claude-code.d.ts: load the plugin-authoring skill once in a Claude Code session, or set CLAUDE_CODE_TYPES' "$WORK/err"; then
  echo "ok    no version folder with declarations stops the script with the whole message"
else
  echo "FAIL  no version folder with declarations stops the script with the whole message: exit $rc, want 2 and the whole message on the error stream"
  sed 's/^/      /' "$WORK/err"
  fails=$((fails + 1))
fi
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1

# The running version's folder and a newer folder both have declarations: the
# running version's are taken, and no note says otherwise.
base="$WORK/running-and-newer/bundled-skills"
plant "$base" && cp -R "$base/9.9.9" "$base/9.9.10" || exit 1
env PATH="$WORK/stub:$PATH" CLAUDE_CODE_TYPES_BASE="$base" AUTO_HANDOFF_MOD=handoff \
  bash "$repo/bin/typecheck.sh" >"$WORK/out" 2>"$WORK/err"
rc=$?
if [ "$rc" = 0 ] &&
  grep '^declarations:' "$WORK/out" |grep -qF "($base/9.9.9/x/plugin-authoring/types/claude-code.d.ts)" &&
  ! grep -q '^note:' "$WORK/out" "$WORK/err"; then
  echo "ok    the running version's declarations are taken before a newer folder's, with no note"
else
  echo "FAIL  the running version's declarations are taken before a newer folder's, with no note: exit $rc, want 0, the file of 9.9.9 and no note"
  sed 's/^/      /' "$WORK/out" "$WORK/err"
  fails=$((fails + 1))
fi

# A link found by the fallback search is refused, rather than skipped for
# older declarations or read through its target.
printf '#!/bin/sh\necho "9.9.11 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1
base="$WORK/fallback-link/bundled-skills"
plant "$base" && mkdir -p "$base/9.9.11" "$base/9.9.10/x/plugin-authoring/types" || exit 1
f="$base/9.9.10/x/plugin-authoring/types/claude-code.d.ts"
ln -s "$base/9.9.9/x/plugin-authoring/types/claude-code.d.ts" "$f" || exit 1
refuses 'a link in the newest fallback declarations is refused' "$base" \
  "$f: not a regular file (a link)"
printf '#!/bin/sh\necho "9.9.9 (Claude Code)"\n' >"$WORK/stub/claude" || exit 1

plant "$WORK/open/bundled-skills" && chmod 0777 "$WORK/open/bundled-skills" || exit 1
refuses_cause 'a declarations folder others can write to is refused' "$WORK/open/bundled-skills" \
  "$WORK/open/bundled-skills" 'others can write to it'
plant "$WORK/openparent/bundled-skills" && chmod 0777 "$WORK/openparent" || exit 1
refuses_cause 'a declarations folder whose parent others can write to is refused' "$WORK/openparent/bundled-skills" \
  "$WORK/openparent" 'others can write to it'
plant "$WORK/real/bundled-skills" && ln -s "$WORK/real" "$WORK/linkparent" || exit 1
refuses_cause 'a declarations folder whose parent is a link is refused' "$WORK/linkparent/bundled-skills" \
  "$WORK/linkparent" 'a link'
plant "$WORK/link/bundled-skills" || exit 1
f="$WORK/link/bundled-skills/9.9.9/x/plugin-authoring/types/claude-code.d.ts"
mv "$f" "$WORK/link/elsewhere.d.ts" && ln -s "$WORK/link/elsewhere.d.ts" "$f" || exit 1
refuses 'declarations that are a link are refused' "$WORK/link/bundled-skills" \
  "$f: not a regular file"

# a folder another account owns: /usr is root's, mode 0755, and not a link,
# so only the owner check refuses it. as root the suite owns /usr, and the
# case is skipped.
if [ "$(id -u)" = 0 ]; then
  echo "skip  a declarations folder another account owns is refused (the suite runs as root, who owns /usr)"
else
  refuses_cause 'a declarations folder another account owns is refused' /usr/bin /usr "not the user's own"
fi

# find must name a folder as closed to others for it to be used: a find that
# fails, as one that rejected the test would, prints nothing, and the folder
# is refused.
mkdir -p "$WORK/findstub" || exit 1
printf '#!/bin/sh\necho "find: a stub that fails" >&2\nexit 1\n' >"$WORK/findstub/find" &&
  chmod +x "$WORK/findstub/find" || exit 1
refuses_cause 'a declarations folder find cannot check is refused' "$WORK/own/bundled-skills" \
  "$WORK/own" 'permission test could not run' PATH="$WORK/findstub:$WORK/stub:$PATH"

# a find that exits successfully but gives no answer is no permission check.
printf '#!/bin/sh\nexit 0\n' >"$WORK/findstub/find" || exit 1
refuses_cause 'a declarations folder find gives no answer about is refused' "$WORK/own/bundled-skills" \
  "$WORK/own" 'permission test could not run' PATH="$WORK/findstub:$WORK/stub:$PATH"
# the base itself can be a link too, including a dangling one.
mkdir -m 0700 "$WORK/linkbase" || exit 1
ln -s "$WORK/real/bundled-skills" "$WORK/linkbase/bundled-skills" || exit 1
refuses_cause 'a declarations folder that is a link is refused' "$WORK/linkbase/bundled-skills" \
  "$WORK/linkbase/bundled-skills" 'a link'
rm "$WORK/linkbase/bundled-skills" && ln -s "$WORK/missing" "$WORK/linkbase/bundled-skills" || exit 1
refuses_cause 'a declarations folder that is a dangling link is refused' "$WORK/linkbase/bundled-skills" \
  "$WORK/linkbase/bundled-skills" 'a link'

# a folder that does not exist yet stops the script: another account could
# make it after the check and before the search below it, which would then
# find declarations the check never saw. this stub claude makes the folders
# as its --version runs, as such an account could, with mode 0777, which the
# check refuses: the script must stop before it runs, and read nothing there.
mkdir -p "$WORK/latestub" || exit 1
cat >"$WORK/latestub/claude" <<'STUB' || exit 1
#!/bin/sh
mkdir -p "$LATE/9.9.9/x/plugin-authoring/types" &&
  cp "$TYPES" "$LATE/9.9.9/x/plugin-authoring/types/claude-code.d.ts" &&
  chmod 0777 "$(dirname "$LATE")" "$LATE"
echo "9.9.9 (Claude Code)"
STUB
chmod +x "$WORK/latestub/claude" || exit 1
# late <case> <base> — refuses, with the stub that makes <base> during the
# run; and no declarations under <base> are read.
late() {
  refuses "$1" "$2" 'no claude-code.d.ts' PATH="$WORK/latestub:$WORK/stub:$PATH" LATE="$2" TYPES="$types"
  if grep '^declarations:' "$WORK/out" |grep -qF "($2/"; then
    echo "FAIL  $1, and reads nothing there: $(grep '^declarations:' "$WORK/out")"
    fails=$((fails + 1))
  else
    echo "ok    $1, and reads nothing there"
  fi
}
late 'a declarations folder whose parent does not exist yet stops the script' "$WORK/late/bundled-skills"
mkdir -m 0700 "$WORK/latebase" || exit 1
late 'a declarations folder that does not exist yet stops the script' "$WORK/latebase/bundled-skills"

# the declarations' first line is printed: a control character in it (an
# escape sequence for the terminal) is dropped.
mkdir -p "$repo/esc" || exit 1
{ printf '// planted \033]0;title\007 line\n'; cat "$types"; } >"$repo/esc/claude-code.d.ts" || exit 1
CLAUDE_CODE_TYPES=esc/claude-code.d.ts expect 'declarations with a control character in their first line are read' 0 handoff
if grep '^declarations:' "$WORK/out" |LC_ALL=C grep -q '[[:cntrl:]]'; then
  echo "FAIL  the first line is printed without its control characters: $(grep '^declarations:' "$WORK/out" |od -c |head -n 3)"
  fails=$((fails + 1))
else
  echo "ok    the first line is printed without its control characters"
fi
# a C1 control too: U+009B, and the byte 0x9B, each start a control sequence
# in some terminals. only the first line's printable ASCII is printed.
mkdir -p "$repo/esc1" || exit 1
{ printf '// planted \302\23331m \23331m line\n'; cat "$types"; } >"$repo/esc1/claude-code.d.ts" || exit 1
CLAUDE_CODE_TYPES=esc1/claude-code.d.ts expect 'declarations with a C1 control in their first line are read' 0 handoff
if LC_ALL=C grep -a '^declarations:' "$WORK/out" |LC_ALL=C grep -q '[^ -~]'; then
  echo "FAIL  the first line is printed in printable ASCII only: $(LC_ALL=C grep -a '^declarations:' "$WORK/out" |od -c |head -n 3)"
  fails=$((fails + 1))
else
  echo "ok    the first line is printed in printable ASCII only"
fi

# a folder name may hold a quote, a bracket or a comma: the tsconfig is JSON
# made by an encoder, so each path stays one path. a clean copy of the mod in
# such a folder passes, a broken one fails on its type error, and declarations
# in such a folder are read.
odd="$WORK/q\"u],\"o"
cp -R handoff "$odd" || exit 1
expect 'a clean mod in a folder whose name holds a quote passes' 0 "$odd"
cp -R handoff "$odd-broken" && printf '\nconst wrong: number = "not a number"\n' >>"$odd-broken/hooks/register.ts" || exit 1
expect 'a broken mod in a folder whose name holds a quote fails' 1 "$odd-broken"
if grep -q 'error TS2322' "$WORK/out"; then
  echo "ok    it fails on its type error"
else
  echo "FAIL  it fails on its type error: $(grep -m 3 'error' "$WORK/out" |tr '\n' '|')"
  fails=$((fails + 1))
fi
mkdir -p "$repo/ty\"pes],[\"x" && cp "$types" "$repo/ty\"pes],[\"x/claude-code.d.ts" || exit 1
CLAUDE_CODE_TYPES="ty\"pes],[\"x/claude-code.d.ts" expect 'declarations in a folder whose name holds a quote are read' 0 handoff

# the same names with a backslash, right before the separator: the encoder
# keeps it, but tsc reads a backslash in a path as a folder separator
# (measured: an include of "<folder>\/hooks" finds no input), so it would
# check another folder, or none, and a broken mod would pass. a backslash in
# the mod folder or in the declarations' path stops the script.
slash="$odd\\"
cp -R handoff "$slash" && printf '\nconst wrong: number = "not a number"\n' >>"$slash/hooks/register.ts" || exit 1
stops 'a broken mod in a folder whose name holds a quote and a backslash is refused' \
  "$slash: holds a backslash" AUTO_HANDOFF_MOD="$slash"
mkdir -p "$repo/ty\"pes],[\"x\\" && cp "$types" "$repo/ty\"pes],[\"x\\/claude-code.d.ts" || exit 1
stops 'declarations in a folder whose name holds a quote and a backslash are refused' \
  "$repo/ty\"pes],[\"x\\/claude-code.d.ts: holds a backslash" \
  AUTO_HANDOFF_MOD=handoff CLAUDE_CODE_TYPES="ty\"pes],[\"x\\/claude-code.d.ts"

# no run above loaded the json.py planted in the repository.
if [ -e "$repo/json.py-ran" ]; then
  echo "FAIL  python3 loads no json.py from the repository: it ran"
  fails=$((fails + 1))
else
  echo "ok    python3 loads no json.py from the repository"
fi

echo "fails: $fails"
[ "$fails" = 0 ]
