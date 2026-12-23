---
id: F-008
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: turnStarted
anchor-line: if (idleAsked && idleAsked.turnId === null && e.text.includes(IDLE_ASK)) {
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-008: Quoted idle-request text can identify the idle turn

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The idle request's turn is found by its text.

## Why it is not remediated

A message that quotes that text gains nothing: such a turn ends up with less power than a plain message (a compaction only, no clear, and a continuation that waits for the next input, going on its own only once a turn that started without it ends, or once input that is not the operator's took it and did not enter), and any input that starts a turn first drops the request anyway.

## A sketch of the remediation

No remediation has been worked out.
