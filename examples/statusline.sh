#!/usr/bin/env bash
# An example status line for Claude Code that draws the auto-handoff dot:
# green when auto-handoff is on for the project, red when it is off, then
# the context size in thousands of tokens, for example "● 123K". It needs
# bash, jq and git, and reads the status line's JSON on stdin.
#
# Use it whole (set it as the status line command), or copy the block
# between the two "auto-handoff" marker lines into a status line script you
# already have. The block needs the JSON in $input and sets $dot and $size.
# Both stay empty when the context file cannot be read, and $dot alone when
# the setting file cannot, so a missing dot never claims a state.

input=$(cat)

# --- auto-handoff: begin ---
dot="" size=""
session_id=$(jq -r '.session_id // empty' <<<"$input" 2>/dev/null)
dir=$(jq -r '.workspace.project_dir // .workspace.current_dir // .cwd // empty' <<<"$input" 2>/dev/null)
case "$session_id" in *[!A-Za-z0-9_-]*) session_id="" ;; esac
if [ -n "$session_id" ] && [ -n "$dir" ]; then
  # the plugin's folder for this project: the main checkout's root for a git
  # repository (a worktree's included), else the folder itself.
  c=$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) && root=${c%/.git} || root=$dir
  folder="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/auto-handoff$root"
  ctx_file="$folder/context-$session_id.json"
  # trust the folder only when this session's context file is there and names
  # this session: the plugin writes it from the session's start, so a session
  # with none has no plugin running.
  # jq prints a file's first value before it fails on what follows, so each
  # read must also exit 0: a damaged file is not trusted.
  if [ -f "$ctx_file" ]; then
    ctx=$(jq -r --arg id "$session_id" 'select(.sessionId == $id) | "ok " + ((.tokens | select(type == "number") | (. / 1000 | floor | tostring) + "K") // "")' "$ctx_file" 2>/dev/null) || ctx=""
    if [ -n "$ctx" ]; then
      size=${ctx#ok }
      enabled=$(jq -r '.enabled | select(type == "boolean")' "$folder/setting.json" 2>/dev/null) || enabled=""
      case "$enabled" in
        true) dot=$'\e[32m●\e[0m' ;;
        false) dot=$'\e[31m●\e[0m' ;;
      esac
    fi
  fi
fi
# --- auto-handoff: end ---

out="$dot"
[ -n "$size" ] && out="${out:+$out }$size"
printf '%s' "$out"
