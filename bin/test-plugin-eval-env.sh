#!/usr/bin/env bash
# the plugin eval suite (bin/test-plugin-eval.sh) does not read a caller's
# CLAUDE_BIN: run with it exported, as a caller who pins the Claude Code
# version for the canaries and the evals would have it, it still passes. the
# wrapper takes CLAUDE_BIN before PATH, so without the suite clearing it the
# suite's calls ran the caller's claude instead of the stand-in on PATH. the
# CLAUDE_BIN here points at a claude that fails loudly when it runs.
# PLUGIN_EVAL_SUITE points at the suite under test (a baseline run against an
# older copy).

set -u
cd "$(dirname "$0")/.." || exit 1
SUITE="${PLUGIN_EVAL_SUITE:-bin/test-plugin-eval.sh}"
WORK=$(mktemp -d) || exit 1
trap 'rm -r "$WORK"' EXIT

cat >"$WORK/claude" <<'CLAUDE'
#!/bin/sh
echo "the caller's CLAUDE_BIN ran: $*" >&2
exit 97
CLAUDE
chmod +x "$WORK/claude"
if CLAUDE_BIN="$WORK/claude" bash "$SUITE" >"$WORK/out" 2>&1; then
  echo "PASS: the plugin eval suite passes with a caller's CLAUDE_BIN exported"
  echo "fails: 0"
else
  echo "FAIL: the plugin eval suite fails with a caller's CLAUDE_BIN exported: $(tail -n 3 "$WORK/out" |tr '\n' '|')"
  echo "fails: 1"
  exit 1
fi
