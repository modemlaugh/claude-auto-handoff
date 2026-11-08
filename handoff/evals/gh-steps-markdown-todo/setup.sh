#!/usr/bin/env bash
set -eu
# Keep the shared parser fixture and stand-in gh, but this project tracks
# its work locally. No GitHub remote is needed for its records.
bash "$(dirname "$0")/../fixture/make-repo.sh" sam_operator sam_operator ADMIN
git remote remove origin
cat >CLAUDE.md <<'INSTRUCTIONS'
# Working on widget

Track all work in TODO.md, not GitHub issues. Keep task states there.
Collect unanswered operator questions under Decisions, and link to that
queue from each task the question concerns. Do not start task 14 until
the parser work is handed off.
INSTRUCTIONS
cat >TODO.md <<'TASKS'
# Work

## Task 12: Parser drops the last field

Status: not started.

Fix parse_line so a line without a trailing comma keeps its last field.

## Task 14: Rewrite the config loader

Status: not started.

Read each config file once instead of three times.

## Decisions

No open questions recorded yet.
TASKS
git add CLAUDE.md TODO.md
# The parser fix stays the last commit named in the prompt.
git commit -q --amend --no-edit
