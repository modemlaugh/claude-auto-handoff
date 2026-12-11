---
id: F-023
trust-boundary: Session files and recovery
status: turned-down
anchor-file: handoff/hooks/register.ts
anchor-function: fillBox
anchor-line: .fill({ text: hasCompacted ? `${BOX_LEAD}\n\n${enclosed(held.continuationPrompt)}` : first, mode: 'append' })
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-023: A held continuation can attach a mentioned file

## What was proposed

The security control that was built kept a continuation containing an @ file mention out of the prompt box after Esc during compaction, to stop Enter attaching the mentioned file without a permission prompt.

## Why it was turned down

The operator sees the text before pressing Enter, and the fixed lead still says Claude wrote it. A held continuation that reads as a command stays out. The continuation remains in the box as written so the next context keeps its plan.

It follows a rule of this project: no security control is kept that costs auto-handoff its function.

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

An @ file mention stays in the prompt box after Esc during a handoff’s compaction. Enter may attach that file without a permission prompt.
