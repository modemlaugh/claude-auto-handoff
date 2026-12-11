---
id: F-021
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: reminder
anchor-line: context.percent ?? (context.tokens === undefined ? undefined : Math.floor((context.tokens / context.window) * 100))
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-021: A zero context window produces a nonsense reminder

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A context window of 0 would produce a reminder with a nonsense figure.

## Why it is not remediated

The window comes from Claude Code.

## A sketch of the remediation

Validate the window before dividing.
