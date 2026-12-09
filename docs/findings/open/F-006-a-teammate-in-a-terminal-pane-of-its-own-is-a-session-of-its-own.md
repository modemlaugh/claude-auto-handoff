---
id: F-006
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: switchLine
anchor-line: return { ...composed, sections: [...composed.sections, { id: 'auto-handoff:switch', text, scope: 'session' as const }] }
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-006: A teammate in its own terminal can hand off its session

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A teammate in a terminal pane of its own is a session of its own: it gets the system-prompt line and can hand off its own session.

## Why it is not remediated

Text that steers it gets nothing beyond what the same text gets in any session, and its handoff never touches its lead's session.

## A sketch of the remediation

No remediation has been worked out.
