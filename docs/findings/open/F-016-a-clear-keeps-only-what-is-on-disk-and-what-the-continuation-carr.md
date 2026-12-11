---
id: F-016
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: clearCross
anchor-line: $.command.run({ command: 'clear' }).then(
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-016: Conversation limits can disappear after a clear

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A clear keeps only what is on disk and what the continuation carries. Conversation limits disappear unless Claude copies them. Text that persuades Claude to clear can therefore drop those limits.

## Why it is not remediated

Claude chooses clear or compact for its own handoffs, and the plugin uses that shape unless it cannot clear cleanly. The skill tells Claude to carry the operator’s stated limits word for word. The risk is accepted to preserve the handoff’s function: choosing its shape is part of that function.

## A sketch of the remediation

No remediation has been worked out.
