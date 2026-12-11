---
id: F-038
trust-boundary: Contributor checks
status: accepted
anchor-file: bin/test-auto-handoff-mutation-scoring.sh
anchor-function: -
anchor-line: trap 'rm -r "$WORK"' EXIT
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-038: Interrupted mutation scoring can leave active processes

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The mutation gate’s scoring suite can leave busy processes behind when interrupted. There is no attacker.

## Why it is not remediated

There is no attacker in this interruption case.

## A sketch of the remediation

Arrange interruption cleanup for the suite’s child processes.
