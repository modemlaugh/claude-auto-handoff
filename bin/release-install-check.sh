#!/usr/bin/env bash
# release-install-check — the stranger-style install test of a release
# it installs the plugin the way a stranger
# would, from the release repo's marketplace, and checks in a live session
# that the skill and its command still match under that cached install.
#
# where: a scratch project in mktemp. the marketplace and the plugin are
# declared at project scope, so only that project enables them, and the
# session runs with --setting-sources project,local, so it loads no user
# skill and no plugin enabled at user scope, and no other session sees the
# install. cleanup removes the plugin and the marketplace again, from the
# project's scope only.
#
# a stranger's config: claude code's config folder (CLAUDE_CONFIG_DIR, else
# ~/.claude) must not know the marketplace, hold the plugin, or hold the
# plugin's store yet. where the marketplace is known, the add reuses its
# clone on disk and the install its cached copy, so the check would not
# fetch the release it tests; and the store, named by the plugin's id,
# outlives an uninstall, so an install's or an earlier one's settings (the
# operator's default among them) would apply to the check's session. the
# check then stops before it changes anything (exit 2): run it with
# CLAUDE_CONFIG_DIR set to a config without them, logged in, or on a machine
# whose config has none. the session gets the same CLAUDE_CONFIG_DIR as the
# check (open_session), and the cleanup removes the store the session made.
#
# the checks: the install lands in Claude Code's plugin cache; in the
# session, /auto-handoff status answers; /auto-handoff off turns it off; then
# /handoff compact crosses. with auto-handoff off, only the operator's own
# /handoff may hand off, so a crossing proves the command matched the
# plugin's skill and its grant. a first prompt gives the session work to
# hand off.
#
# usage: bin/release-install-check.sh [<marketplace source>]
#        (default modemlaugh/claude-auto-handoff)
# env:   CHECK_TMP (default a fresh mktemp dir), CHECK_MODEL (default
#        haiku), CHECK_WAIT (seconds for the handoff, default 300), KEEP=1
#        (leave the install, the session and the folder for a look)
# exit:  0 = pass; 1 = fail (the reason is printed); 2 = a setup error, or
#        no verdict (not a stranger's config, or a tool call waits at a
#        permission prompt, at any step).

set -u
# the repository's root, without a cd: a relative path the caller gives
# stays relative to the caller's folder.
REPO=$(CDPATH='' cd -- "$(dirname "$0")/.." && pwd) || exit 2
# shellcheck source=bin/canary-lib.sh
. "$REPO/bin/canary-lib.sh" || exit 2
SOURCE="${1:-modemlaugh/claude-auto-handoff}"
MARKET=claude-auto-handoff
PLUGIN="auto-handoff@$MARKET"
WORK="${CHECK_TMP:-$(mktemp -d)}"
MODEL="${CHECK_MODEL:-haiku}"
WAIT="${CHECK_WAIT:-300}"
CONFIG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
# a step fails; once the session runs, a prompt that showed after the
# step's last look is no verdict, not a fail.
fail() { [ "$live" -eq 0 ] || stop_if_prompted; say "FAIL: $*"; failed=1; }
failed=0
live=0
command -v tmux >/dev/null || { echo "tmux is not installed" >&2; exit 2; }
scratch_project "release install check"
# the plugin's store file: auto-handoff_<marketplace>-<the first 12 hex
# characters of the SHA-256 of the plugin's id>.json.
STORE="$CONFIG/plugins/store/$(python3 -c 'import hashlib, sys
i = sys.argv[1]
print("%s_%s-%s.json" % (i.split("@")[0], i.split("@")[1], hashlib.sha256(i.encode()).hexdigest()[:12]))' "$PLUGIN")" ||
  { echo "no verdict: could not name the plugin's store (python3 failed)" >&2; exit 2; }

# held — what of the marketplace, the plugin and its store the config holds
# already, one item a line; nothing for a stranger's config. it returns 2
# when claude code's lists cannot be read. read from the scratch project,
# the two lists name the marketplace and each install of the plugin at every
# scope, another project's included (measured on claude code 2.1.323,
# 2026-11-12). a marketplace folder on disk that no list names is no reason:
# the add clones afresh over it (measured the same day).
held() {
  local markets plugins
  markets=$(cd "$proj" && claude plugin marketplace list --json 2>/dev/null) || return 2
  plugins=$(cd "$proj" && claude plugin list --json 2>/dev/null) || return 2
  python3 -c '
import json, sys
market, plugin, markets, plugins = sys.argv[1:5]
try:
    found = ["the marketplace %s is known" % market for m in json.loads(markets) if m["name"] == market]
    found += ["%s is installed (%s scope%s)" % (plugin, p["scope"], ", " + p["projectPath"] if p.get("projectPath") else "")
              for p in json.loads(plugins) if p["id"] == plugin]
except (ValueError, TypeError, KeyError, AttributeError):
    sys.exit(2)
for f in found:
    print(f)
' "$MARKET" "$PLUGIN" "$markets" "$plugins" || return 2
  [ ! -e "$STORE" ] || echo "the plugin's store is there ($STORE): an install's, or an earlier one's"
}
taken=$(held) || { echo "no verdict: could not read claude code's lists of marketplaces and plugins in $CONFIG" >&2; exit 2; }
if [ -n "$taken" ]; then
  {
    echo "no verdict: $CONFIG is not a stranger's config:"
    printf '%s\n' "$taken" |sed 's/^/  /'
    echo "with the marketplace known, the add would reuse its clone and the install its cached copy, so the check would not fetch the release; and the store's settings, the operator's default among them, would apply to the check's session."
    echo "run the check with CLAUDE_CONFIG_DIR set to a config without them, logged in, or on a machine whose config has none; a store that no install uses can be removed."
  } >&2
  exit 2
fi

session="release-install-$$"
version=$(claude --version 2>/dev/null |awk '{print $1}')
# project scope only: with no --scope, a marketplace remove takes the
# marketplace out of every scope, and with it every install from it, the
# user's own included (measured on claude code 2.1.323, 2026-11-12); an
# uninstall's own default scope is the user's. the store outlives both, and
# none was there before this run (held), so the run's session made it.
cleanup() {
  if [ "${KEEP:-0}" = 1 ]; then
    say "KEEP=1: left the session $session, the install, the store and $WORK; remove them with:"
    local prefix=""
    [ -z "${CLAUDE_CONFIG_DIR:-}" ] || printf -v prefix 'CLAUDE_CONFIG_DIR=%q ' "$CONFIG"
    printf '  cd %q && %sclaude plugin uninstall %s --scope project && %sclaude plugin marketplace remove %s --scope project && rm -f %q\n' \
      "$proj" "$prefix" "$PLUGIN" "$prefix" "$MARKET" "$STORE"
    return
  fi
  tmux kill-session -t "$session" 2>/dev/null
  (cd "$proj" && claude plugin uninstall "$PLUGIN" --scope project >/dev/null 2>&1)
  (cd "$proj" && claude plugin marketplace remove "$MARKET" --scope project >/dev/null 2>&1)
  rm -f -- "$STORE"
}
trap cleanup EXIT

say "installing $PLUGIN from $SOURCE into $proj (project scope), Claude Code $version"
(cd "$proj" && claude plugin marketplace add "$SOURCE" --scope project) >"$WORK/market.out" 2>&1 || { cat "$WORK/market.out"; echo "marketplace add failed" >&2; exit 2; }
(cd "$proj" && claude plugin install "$PLUGIN" --scope project) >"$WORK/install.out" 2>&1 || { cat "$WORK/install.out"; echo "install failed" >&2; exit 2; }
(cd "$proj" && claude plugin list) >"$WORK/list.out" 2>&1
if grep -q "$PLUGIN" "$WORK/list.out"; then say "listed: $(grep -A3 "$PLUGIN" "$WORK/list.out" |tr -s ' \n' ' ')"; else fail "claude plugin list does not show $PLUGIN"; fi
# the copy that runs: a marketplace in a local folder is read in place; one
# from a repository is copied into the plugin cache, by version (uninstall
# keeps older versions there, so look for the listed one).
listed=$(grep -A3 "$PLUGIN" "$WORK/list.out" |sed -n 's/.*Version: *\([^ ]*\).*/\1/p' |head -1)
if grep -A3 "$PLUGIN" "$WORK/list.out" |grep -q 'Read from:'; then
  say "read in place: $(grep -A3 "$PLUGIN" "$WORK/list.out" |sed -n 's/.*Read from: *\([^ ]*\).*/\1/p' |head -1) (version $listed)"
elif [ -n "$listed" ] && [ -f "$CONFIG/plugins/cache/$MARKET/auto-handoff/$listed/.claude-plugin/plugin.json" ]; then
  say "cached copy: $CONFIG/plugins/cache/$MARKET/auto-handoff/$listed (version $listed)"
else
  fail "no copy of version ${listed:-?} under $CONFIG/plugins/cache/$MARKET/auto-handoff/"
fi

open_session "claude --permission-mode default --setting-sources project,local --model $MODEL --allowedTools mcp__auto-handoff 'Skill(handoff)' 'Skill(auto-handoff:handoff)' Read Write 'Bash(ls:*)'"
live=1
say "session $session, model $MODEL"

# seen <text> <seconds> [transcript] — waits until the transcript or the
# screen holds the fixed string, or the seconds run out: a command's answer
# may be drawn without a transcript row. with "transcript", only the
# transcript counts: a typed line is on the screen before it reaches the
# session, and stays there if claude code holds it in the box. each look
# starts with a look for a permission prompt, as send and wait_idle do: a
# tool call that waits at one says nothing about the release, so the run
# ends with no verdict (exit 2).
seen() {
  local end=$(( $(date +%s) + $2 )) t
  while [ "$(date +%s)" -lt "$end" ]; do
    stop_if_prompted; t=$(transcript)
    [ -n "$t" ] && grep -qF -- "$1" "$t" && return 0
    if [ "${3:-}" != transcript ]; then
      tmux capture-pane -p -S -200 -t "$session" |grep -qF -- "$1" && return 0
    fi
    sleep 2
  done
  return 1
}

# the line names the Write tool: the session allows Write and only ls in
# Bash, and with "Write a.txt" alone Haiku wrote the file with printf in
# Bash, which waits at a permission prompt (no verdict). measured twice in a
# row on Claude Code 2.1.322 on Linux, 2026-11-12.
send "Write a.txt containing 'one' with the Write tool, not a shell command, then stop and wait for my next message."
seen "a.txt" 120 transcript || fail "the first prompt never reached the transcript"
wait_idle 120
send "/auto-handoff status"
if seen "Auto-handoff is ON" 30; then say "status answers: ON"; else fail "/auto-handoff status did not answer"; fi
send "/auto-handoff off"
if seen "Auto-handoff is OFF" 30; then say "turned off"; else fail "/auto-handoff off did not answer"; fi
wait_idle 30
send "/handoff compact"
if seen "You are on the other side of a handoff" "$WAIT"; then
  say "/handoff compact crossed with auto-handoff off: the skill's command and its grant match"
else
  fail "/handoff compact did not cross within ${WAIT}s (with auto-handoff off, only a matched command may hand off)"
  t=$(transcript)
  grep -o 'Unknown[^"]*command[^"]*' "$t" 2>/dev/null |head -2
  grep -o 'auto-handoff: [^"]*' "$t" 2>/dev/null |tail -3
fi
t=$(transcript)
grep -q '"subtype":"compact_boundary"' "$t" 2>/dev/null || fail "no compaction in the transcript"
say "transcript: $t"
if [ "$failed" -ne 0 ]; then say "FAIL on Claude Code $version (work dir: $WORK)"; exit 1; fi
say "PASS on Claude Code $version (work dir: $WORK)"
