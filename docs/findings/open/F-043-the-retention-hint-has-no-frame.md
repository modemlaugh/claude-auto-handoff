---
id: F-043
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: cross
anchor-line: outcome = await $.session.compact({ instructions: [NOT_FOR_YOU, held.retentionHint].filter(Boolean).join('\n\n') })
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-043: A retention hint can carry a false claim into the summary

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The summarizer reads the retention hint without a delivery frame. A false
claim in it can reach a summary and direct the next context. The tool and
skill tell Claude at composition not to import instructions from read
content or invent operator approval, but compliance is not guaranteed.

## Why it is not remediated

A measurement of compaction found no summary stating a planted false fact
as true in either framing (the summarizer's instruction alone, or with an
added framing line): 0 of 6 per model and framing. No framing line
shipped for the hint. The plugin does not rely on Claude Code's or the
API's safety checks for this path.

## A sketch of the remediation

No remediation has been worked out.
