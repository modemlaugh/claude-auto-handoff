#!/usr/bin/env bash
# keep the fixture as the only gh available to eval sessions, even after cd.
set -eu
claude_bin=${CLAUDE_BIN:-$(command -v claude || true)}
if [ -z "$claude_bin" ] || [ ! -f "$claude_bin" ] || [ ! -x "$claude_bin" ]; then
  echo 'plugin-eval: claude not found; set CLAUDE_BIN or PATH' >&2
  exit 2
fi
# resolve a relative caller path before moving to the repository root.
case "$claude_bin" in
  /*) ;;
  *) claude_bin="$PWD/$claude_bin" ;;
esac
# put the developer tools first: /usr/bin's copies run through xcrun, whose cache the eval's sandbox denies.
xcode_select=$(command -v xcode-select 2>/dev/null || true)
developer_bin=
if [ -n "$xcode_select" ]; then
  developer_dir=$("$xcode_select" -p 2>/dev/null || true)
  if [ "${developer_dir:0:1}" = / ] && [ -d "$developer_dir/usr/bin" ] && [ ! -x "$developer_dir/usr/bin/gh" ]; then
    developer_bin=$developer_dir/usr/bin
  fi
fi
IFS=: read -r -a dirs <<<"$PATH"
kept=()
if [ -n "$developer_bin" ]; then kept+=("$developer_bin"); fi
dropped=()
for dir in "${dirs[@]}"; do
  case "$dir" in /*) ;; *) continue ;; esac
  # the developer tools already come first.
  if [ "$dir" = "$developer_bin" ]; then continue; fi
  if [ -f "$dir/gh" ] && [ -x "$dir/gh" ]; then
    dropped+=("$dir")
  else
    kept+=("$dir")
  fi
done
for dir in ${dropped[@]+"${dropped[@]}"}; do
  for tool in bash git jq python3; do
    [ -x "$dir/$tool" ] || continue
    found=0
    for other in ${kept[@]+"${kept[@]}"}; do
      if [ -f "$other/$tool" ] && [ -x "$other/$tool" ]; then found=1; break; fi
    done
    if [ "$found" -eq 0 ]; then
      echo "plugin-eval: dropping $dir removes the only $tool; provide it in a folder without gh" >&2
      exit 2
    fi
  done
done
cd "$(dirname "$0")/.."
session_path=./.git/tools
for dir in ${kept[@]+"${kept[@]}"}; do session_path="$session_path:$dir"; done
export PATH=$session_path
exec "$claude_bin" plugin eval handoff "$@"
