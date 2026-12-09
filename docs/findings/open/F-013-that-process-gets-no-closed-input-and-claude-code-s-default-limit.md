---
id: F-013
trust-boundary: Goal transcript process
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: liveGoal
anchor-line: found = await $.process.run(['/bin/sh', '-c', LAST_GOAL_RECORD, 'sh', transcript, GOAL_TYPE])
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-013: Goal reading uses inherited input and the default deadline

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The goal-reading process gets no closed input and Claude Code's default limit of 30 seconds. A transcript path naming a pipe would hold it that long, and the handoff would then compact instead of clearing.

## Why it is not remediated

The path comes from Claude Code, putting a pipe there takes your own account, and the outcome is the safe one.

## A sketch of the remediation

No remediation has been worked out.
