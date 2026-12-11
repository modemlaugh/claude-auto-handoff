---
id: F-020
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: runningAgents
anchor-line: agents = await $.agent.list()
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-020: Failure to list agents allows a clear to proceed

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A failed listing of subagents reads as “none”, so a clear can proceed.

## Why it is not remediated

Only Claude Code failing or an installed plugin refusing the listing makes it fail. The Stop event usually lists a running subagent first.

## A sketch of the remediation

Distinguish a failed listing from an empty list and compact instead when listing fails.
