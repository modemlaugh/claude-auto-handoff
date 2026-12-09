---
id: F-026
trust-boundary: Installation and updates
status: accepted
anchor-file: INSTALL.md
anchor-function: -
anchor-line: [ -d "$p/.claude/state/auto-handoff" ] && printf '%s\n' "$p/.claude/state/auto-handoff"
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-026: Legacy cleanup follows a project configuration symlink

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Uninstall cleanup of folders earlier versions left in projects follows a project’s .claude link outside the project. Removal there requires that the link target already contain state/auto-handoff, either written by an earlier version or made by the repository’s author.

## Why it is not remediated

The operator confirms the folders before they are removed.

## A sketch of the remediation

Avoid following a project’s .claude symlink during legacy cleanup.
