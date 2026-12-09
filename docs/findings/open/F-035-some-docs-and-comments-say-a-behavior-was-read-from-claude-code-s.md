---
id: F-035
trust-boundary: Handoff execution
anchor-file: handoff/hooks/register.ts
anchor-function: -
anchor-line: // cache (read from Claude Code 2.1.303's code). read as the last request and
status: accepted
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-035: Documentation identifies facts inferred from engine internals

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Some docs and comments identify behavior read from Claude Code’s code and binary rather than measured. No one gains anything from this.

## Why it is not remediated

Separating read facts from measured facts tells a maintainer which facts a live run confirmed.

## A sketch of the remediation

No remediation has been worked out.
