---
id: F-012
trust-boundary: Goal transcript process
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: -
anchor-line: const LAST_GOAL_RECORD = '[ -r "$1" ] || exit 3; grep -F -- "$2" "$1" | tail -n 20'
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-012: Goal reading resolves utilities through PATH

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The goal-reading process finds `grep` and `tail` through your `PATH`, in the session's folder.

## Why it is not remediated

That matters only when your `PATH` holds a relative entry or a folder someone else can write ahead of the system's, and such a `PATH` already hands them every command you run.

## A sketch of the remediation

No remediation has been worked out.
