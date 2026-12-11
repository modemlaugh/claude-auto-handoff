---
id: F-002
trust-boundary: Input origins and settings
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: -
anchor-line: const OPERATOR = new Set(['composer', 'bridge', 'slack-ping'])
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-002: An owner’s Slack ping receives operator authority

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The owner’s own Slack ping counts as operator input.

## Why it is not remediated

Claude Code gives that mark only to the session owner pinging it from Slack. A message a channel relays from Slack does not have that mark and does not count as the operator’s.

## A sketch of the remediation

No remediation has been worked out.
