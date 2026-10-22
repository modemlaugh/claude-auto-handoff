#!/usr/bin/env bash
# typecheck — tsc, strict, over the plugin's hooks, types and tests, against
# Claude Code's own declarations of the plugin API. then the same with a type
# error planted in a copy, which must fail: a check that cannot fail proves
# nothing.
#
# Claude Code writes its declarations (claude-code.d.ts) when its
# plugin-authoring skill loads in a session, under
# /tmp/claude-<uid>/bundled-skills/<version>/. this script takes the running
# version's, or else the newest one there, and says which.
#
# usage: bin/typecheck.sh
# env:   CLAUDE_CODE_TYPES (a claude-code.d.ts to use instead; relative to
#        the repository, or absolute),
#        AUTO_HANDOFF_MOD (default handoff; relative to the repository, or
#        absolute)
# exit:  0 = clean, and the planted error fails; 1 = a type error, or the
#        planted error passed; 2 = a setup error (no tsc, no declarations).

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
types="${CLAUDE_CODE_TYPES:-}"
if [ -z "$types" ]; then
  base="/tmp/claude-$(id -u)/bundled-skills"
  version=$(claude --version 2>/dev/null |awk '{print $1}')
  for f in "$base/$version"/*/plugin-authoring/types/claude-code.d.ts; do [ -f "$f" ] && types=$f; done
  if [ -z "$types" ]; then
    # shellcheck disable=SC2012 # version folders, sorted by version
    newest=$(ls "$base" 2>/dev/null |sort -t. -k1,1n -k2,2n -k3,3n |tail -n 1)
    for f in "$base/$newest"/*/plugin-authoring/types/claude-code.d.ts; do [ -f "$f" ] && types=$f; done
    [ -n "$types" ] && echo "note: no declarations for Claude Code $version; using $newest's"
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
work=$(mktemp -d) || exit 2
trap 'rm -rf "$work"' EXIT
# config <mod folder>: the tsconfig for that folder.
config() {
  cat >"$work/tsconfig.json" <<EOF
{
  "compilerOptions": {
    "target": "es2023", "lib": ["es2023"], "types": [],
    "module": "esnext", "moduleResolution": "bundler",
    "strict": true, "noUncheckedIndexedAccess": true,
    "noEmit": true, "skipLibCheck": true,
    "jsx": "react", "jsxFactory": "h", "jsxFragmentFactory": "Fragment"
  },
  "files": ["$types"],
  "include": ["$1/hooks", "$1/types", "$1/tests"]
}
EOF
}
echo "declarations: $(head -1 "$types" |sed 's|^// ||') ($types)"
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
