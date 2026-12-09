---
id: F-005
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: armHandoff
anchor-line: const who = await whoAsked($, current)
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-005: Installed plugins can arm the handoff tool

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Another plugin's call to the `handoff` tool arms a handoff as Claude's own would.

## Why it is not remediated

A plugin you installed can already submit text as yours, run `/clear` and compact the session.

## A sketch of the remediation

No remediation has been worked out.
