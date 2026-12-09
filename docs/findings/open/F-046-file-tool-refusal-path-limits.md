---
id: F-046
trust-boundary: Session files and recovery
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: -
anchor-line: const FILE_TOOLS = ['Write', 'Edit', 'NotebookEdit'] as const
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-046: File-tool refusal has path and failure limits

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Claude file-tool calls can reach protected files through hard links or volume/file-id paths; a failed path check lets unrecognized spellings through. Other file-writing tools are not intercepted.

## Why it is not remediated

The file-tool refusal is defense in depth: it does not cover a hard link or a path spelled by its volume and file id (macOS `/.vol/`), and when its own check fails it refuses only recognized spellings. This entry records those limits; F-011 separately holds same-account shell writes.

## A sketch of the remediation

No remediation has been worked out.
