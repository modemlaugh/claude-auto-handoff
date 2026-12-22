---
id: F-019
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: holdOver
anchor-line: holdTimer = $.clock.after(HOLD_WAIT, () => void handoffStep(() => crossIfIdle($)))
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-019: Some asynchronous handoff failures have no log

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A failure in one of the few timer paths or calls started without awaiting loses that handoff with no log line. Its prompt copy remains in the project’s folder within the plugin’s folder.

## Why it is not remediated

No outside input reaches these failures.

## A sketch of the remediation

Catch and log failures at the timer or unawaited-call boundary.
