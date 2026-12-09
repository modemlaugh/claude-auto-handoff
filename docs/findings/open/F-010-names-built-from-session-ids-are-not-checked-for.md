---
id: F-010
trust-boundary: Session files and recovery
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: copyName
anchor-line: return `last-${await $.session.id()}.md`
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-010: Session ids enter file names without a dot-dot check

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Names built from session ids are not checked for `..`.

## Why it is not remediated

The ids come from Claude Code itself; only a plugin that already runs code on your machine could change them. A project root's `.` and `..` are folded, so a project's folder stays inside the plugin's folder.

## A sketch of the remediation

No remediation has been worked out.
