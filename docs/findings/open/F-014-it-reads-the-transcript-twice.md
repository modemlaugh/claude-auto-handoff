---
id: F-014
trust-boundary: Goal transcript process
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: goalAtTurnEnd
anchor-line: const latest = await liveGoal($, seen.transcript)
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-014: Goal checks can scan the transcript twice

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The goal-reading process reads the transcript twice.

## Why it is not remediated

Only a transcript of many gigabytes would reach Claude Code's default limit of 30 seconds for that process, no one else controls its size, and the outcome is a compaction instead of a clear.

## A sketch of the remediation

No remediation has been worked out.
