---
id: F-003
trust-boundary: Input origins and settings
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: -
anchor-line: const OPERATOR = new Set(['composer', 'bridge', 'slack-ping'])
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-003: Programmatically typed terminal input receives operator authority

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Keystrokes count as the operator’s even when typed by a shell command Claude runs.

## Why it is not remediated

Such a command already holds the operator’s keyboard and could also answer the session’s permission dialogs. Do not allow shell commands that type into Claude Code’s terminal without a prompt.

## A sketch of the remediation

No remediation has been worked out.
