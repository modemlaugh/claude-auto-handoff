---
id: F-037
trust-boundary: Eval and canary sessions
status: accepted
anchor-file: bin/canary-lib.sh
anchor-function: canary_setup
anchor-line: git -C "$REPO" archive "$ref" handoff | tar -x -C "$WORK/src" || { echo "could not export $ref" >&2; exit 2; }
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-037: Canary parameters enter commands without validation

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

CANARY_MODEL is pasted into a shell command line and canary refs reach git archive unchecked. Only the person running the canary sets either value.

## Why it is not remediated

Only the runner controls these two inputs.

## A sketch of the remediation

Validate canary refs and quote the model before building the shell command.
