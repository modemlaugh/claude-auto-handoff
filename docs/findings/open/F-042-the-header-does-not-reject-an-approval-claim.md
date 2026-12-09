---
id: F-042
trust-boundary: Handoff execution
status: turned-down
anchor-file: handoff/hooks/register.ts
anchor-function: -
anchor-line: 'What follows, between the continuation tags, is the continuation prompt this session wrote before the compaction: ' +
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-042: Continuation framing permits an unsupported approval claim

## What was proposed

A header clause denying authority to an approval claim not recorded in context was proposed to stop unsupported claims.

## Why it was turned down

That clause could interrupt unattended work: a plan carrying approval given earlier could be read as unsupported and stop the run. For that reason the clause is omitted and the risk accepted.

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A continuation can carry an unsupported approval claim. Claude Code and the API may apply their own safety checks; the plugin does not rely on them. The evaluation figures in the published threat model's "Prompt injection across a handoff", item "The continuation is this session's work plan", were measured with whatever checks were in place. The tool and skill still instruct Claude never to write approval the operator did not give.
