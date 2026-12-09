---
id: F-004
trust-boundary: Input origins and settings
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: grantSteps
anchor-line: const isHandoff = e.command !== undefined && (HANDOFF_COMMANDS as readonly string[]).includes(e.command.name)
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-004: An unqualified handoff command can receive the grant

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Your `/handoff` permission goes to whichever command named `handoff` runs, and the line in the system prompt names "the handoff skill" without naming the plugin, so a project’s own `handoff` skill or command could take its place.

## Why it is not remediated

The project’s author already has an equal channel to Claude in the project’s `CLAUDE.md`, which every context loads, and when you typed `/handoff` you did ask for a handoff.

## A sketch of the remediation

No remediation has been worked out.
