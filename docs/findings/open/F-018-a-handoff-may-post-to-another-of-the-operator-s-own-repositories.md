---
id: F-018
trust-boundary: Tracker instructions
status: accepted
anchor-file: handoff/SKILL.md
anchor-function: -
anchor-line: does not change where the records go. The tracker may be in another of
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-018: Project instructions can select another owned tracker

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A handoff may post to another of the operator’s own repositories. A project’s own instruction files, including those in a cloned project, can name that repository, and any repository the operator owns passes the owner check.

## Why it is not remediated

The work’s tracker can live outside the repository Claude is working in. Claude must check that tracker repository’s owner too; an organization does not count as the operator.

## A sketch of the remediation

No remediation has been worked out.
