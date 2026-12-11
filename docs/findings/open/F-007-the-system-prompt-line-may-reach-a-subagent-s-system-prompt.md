---
id: F-007
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: switchLine
anchor-line: return { ...composed, sections: [...composed.sections, { id: 'auto-handoff:switch', text, scope: 'session' as const }] }
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-007: A subagent may inherit the handoff prompt line

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The system-prompt line may reach a subagent's system prompt; Claude Code does not say whether it does.

## Why it is not remediated

A subagent's call to the `handoff` tool is refused, and a steered subagent can already run `gh` or `git` with its own tools.

## A sketch of the remediation

No remediation has been worked out.
