---
id: F-011
trust-boundary: Session files and recovery
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: -
anchor-line: const FILE_TOOLS = ['Write', 'Edit', 'NotebookEdit'] as const
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-011: Same-account processes can edit the plugin’s folder

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A process of your own account can write the plugin's folder: a shell command Claude runs, another plugin, an editor.

## Why it is not remediated

The deny on Claude's file tools is defense in depth. Nothing there decides a setting, and a damaged or edited file is written again by the plugin.

## A sketch of the remediation

No remediation has been worked out.
