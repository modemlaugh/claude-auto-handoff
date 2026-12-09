#!/usr/bin/env bash
# typecheck — tsc, strict, over the plugin's hooks, types and tests, against
# Claude Code's own declarations of the plugin API. then the same with a type
# error planted in a copy, which must fail: a check that cannot fail proves
# nothing.
#
# Claude Code writes its declarations (claude-code.d.ts) when its
# plugin-authoring skill loads in a session, under
# /tmp/claude-<uid>/bundled-skills/<version>/.
# this script takes the running version's, or else those of the newest
# version that has them, and says which. an older version's declarations
# can lack a type that a newer version changed. that path is in
# the shared /tmp, where another account could make the folder first, so the
# script takes it only when it and /tmp/claude-<uid> exist, are the user's
# own, and no one else can write to them, and takes only a regular file
# there, not a link.
#
# usage: bin/typecheck.sh
# env:   CLAUDE_CODE_TYPES (a claude-code.d.ts to use instead; relative to
#        the repository, or absolute),
#        AUTO_HANDOFF_MOD (default handoff; relative to the repository, or
#        absolute),
#        CLAUDE_CODE_TYPES_BASE (for bin/test-typecheck.sh only: a folder
#        that stands in for /tmp/claude-<uid>/bundled-skills, checked the
#        same way)
# exit:  0 = clean, and the planted error fails; 1 = a type error, or the
#        planted error passed; 2 = a setup error (no tsc, no python3, no
#        declarations, a declarations folder or file refused, or a path
#        that holds a backslash).

set -u
# cd looks a relative name up through an exported CDPATH, and prints the
# folder it found: this script's cds take each name as it is.
unset CDPATH
cd "$(dirname "$0")/.." || exit 2
MOD="${AUTO_HANDOFF_MOD:-handoff}"
[ -f "$MOD/hooks/register.ts" ] || { echo "no mod at $MOD" >&2; exit 2; }
# from here on one absolute path with no "..": the folder checked above is
# the folder tsc reads. the tsconfig is written elsewhere, and tsc reads a
# relative include from there, and no ".." inside an absolute one (measured;
# bin/test-typecheck.sh).
MOD=$(cd "$MOD" && pwd) || exit 2
command -v tsc >/dev/null || { echo "tsc is not installed (npm install -g typescript, or brew install typescript)" >&2; exit 2; }
command -v python3 >/dev/null || { echo "python3 is not installed: it writes the tsconfig" >&2; exit 2; }
types="${CLAUDE_CODE_TYPES:-}"
if [ -z "$types" ]; then
  base="${CLAUDE_CODE_TYPES_BASE:-/tmp/claude-$(id -u)/bundled-skills}"
  # closed <folder>: 0 = no one else can write, 1 = others can write,
  # 2 = find could not tell. only the first test can accept a folder; the
  # second tells a writable folder from a find that gave no answer.
  closed() {
    local out
    out=$(find "$1" -prune ! -perm -g+w ! -perm -o+w -print) || return 2
    [ "$out" = "$1" ] && return 0
    out=$(find "$1" -prune \( -perm -g+w -o -perm -o+w \) -print) || return 2
    [ "$out" = "$1" ] && return 1
    return 2
  }
  # the folder and its parent: they exist, are the user's own, and no one
  # else can write to them. another account that made them first would
  # choose the declarations the plugin is checked against. one that does not
  # exist yet stops the script too: another account could make it after this
  # check and before the search below, and the search would find what it
  # planted. once both pass, no other account can remove or replace them (the
  # parent sits in the sticky /tmp), so the search stays inside them. nor a
  # link: one made in the shared /tmp belongs to whoever made it, who can
  # point it elsewhere after this check.
  for d in "$(dirname "$base")" "$base"; do
    if [ ! -e "$d" ] && [ ! -L "$d" ]; then
      echo "no claude-code.d.ts: $d does not exist (load the plugin-authoring skill once in a Claude Code session, or set CLAUDE_CODE_TYPES)" >&2
      exit 2
    fi
    if [ -L "$d" ]; then
      echo "$d: a link: its declarations are not used (set CLAUDE_CODE_TYPES to the declarations file)" >&2
      exit 2
    fi
    if [ ! -O "$d" ]; then
      echo "$d: not the user's own: its declarations are not used (set CLAUDE_CODE_TYPES to the declarations file)" >&2
      exit 2
    fi
    closed "$d"
    case $? in
      0) continue ;;
      1) echo "$d: others can write to it: its declarations are not used (set CLAUDE_CODE_TYPES to the declarations file)" >&2 ;;
      *) echo "$d: permission test could not run: its declarations are not used (set CLAUDE_CODE_TYPES to the declarations file)" >&2 ;;
    esac
    exit 2
  done
  version=$(claude --version 2>/dev/null |awk '{print $1}')
  for f in "$base/$version"/*/plugin-authoring/types/claude-code.d.ts; do [ -f "$f" ] && types=$f; done
  if [ -z "$types" ]; then
    # Try version folders newest first, until their glob matches a file.
    # shellcheck disable=SC2012 # version folders, sorted by version
    while IFS= read -r newest; do
      for f in "$base/$newest"/*/plugin-authoring/types/claude-code.d.ts; do [ -f "$f" ] && types=$f; done
      [ -n "$types" ] && break
    done < <(ls "$base" 2>/dev/null |sort -t. -k1,1nr -k2,2nr -k3,3nr)
    [ -n "$types" ] && echo "note: no declarations for Claude Code $version; using $newest's"
  fi
  # a link there could point anywhere: only a regular file is read.
  if [ -n "$types" ] && [ -L "$types" ]; then
    echo "$types: not a regular file (a link): it is not used (set CLAUDE_CODE_TYPES to choose a file)" >&2
    exit 2
  fi
fi
if [ -z "$types" ] || [ ! -f "$types" ]; then
  echo "no claude-code.d.ts: load the plugin-authoring skill once in a Claude Code session, or set CLAUDE_CODE_TYPES" >&2
  exit 2
fi
# the declarations' path made absolute too: tsc reads a relative "files"
# entry from the tsconfig's folder, not from the repository.
dir=$(cd "$(dirname "$types")" && pwd) || exit 2
types="$dir/$(basename "$types")"
# tsc reads a backslash in a path as a folder separator, even one right
# before a separator (measured; bin/test-typecheck.sh): it would check
# another folder than the one named here, or none, and pass.
for p in "$MOD" "$types"; do
  case $p in *\\*)
    echo "$p: holds a backslash, which tsc reads as a folder separator, so it would read another path (move or rename it)" >&2
    exit 2 ;;
  esac
done
work=$(mktemp -d) || exit 2
trap 'rm -rf "$work"' EXIT
# config <mod folder>: the tsconfig for that folder. a JSON encoder writes it,
# so a quote, a bracket or a comma in a folder's name stays part of one path
# and never becomes JSON of its own.
config() {
  python3 -I -c '
import json, sys
types, mod = sys.argv[1], sys.argv[2]
print(json.dumps({
    "compilerOptions": {
        "target": "es2023", "lib": ["es2023"], "types": [],
        "module": "esnext", "moduleResolution": "bundler",
        "strict": True, "noUncheckedIndexedAccess": True,
        "noEmit": True, "skipLibCheck": True,
        "jsx": "react", "jsxFactory": "h", "jsxFragmentFactory": "Fragment",
    },
    "files": [types],
    "include": [mod + "/hooks", mod + "/types", mod + "/tests"],
}, indent=2))' "$types" "$1" >"$work/tsconfig.json" || { echo "could not write the tsconfig" >&2; exit 2; }
}
# the declarations' first line, in printable ASCII only: a control character
# there (C0, DEL, or C1 such as 0x9B) could start an escape sequence in the
# terminal. the line Claude Code writes is ASCII.
echo "declarations: $(head -1 "$types" |sed 's|^// ||' |LC_ALL=C tr -cd '\040-\176') ($types)"
config "$MOD"
if ! tsc -p "$work/tsconfig.json"; then
  echo "tsc: type errors in $MOD"
  exit 1
fi
echo "tsc: clean"
cp -R "$MOD" "$work/planted" || exit 2
printf '\nconst planted: number = "x"\n' >>"$work/planted/hooks/register.ts"
config "$work/planted"
if tsc -p "$work/tsconfig.json" >/dev/null 2>&1; then
  echo "tsc: a planted type error PASSED, so this check proves nothing"
  exit 1
fi
echo "tsc: a planted type error fails, as it must"
