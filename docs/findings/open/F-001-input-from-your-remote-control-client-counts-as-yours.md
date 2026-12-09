---
id: F-001
trust-boundary: Input origins and settings
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: -
anchor-line: const OPERATOR = new Set(['composer', 'bridge', 'slack-ping'])
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-001: Remote Control input receives operator authority

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Whoever holds that client can send input that counts as the operator’s, just as terminal input does.

## Why it is not remediated

Claude Code gives that mark only to the account owner’s own Remote Control client. Its holder can already type anything into the session and answer its permission dialogs.

## A sketch of the remediation

No remediation has been worked out.
