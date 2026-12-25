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

CANARY_MODEL is pasted into a shell command line and canary refs reach git archive unchecked. In the release install check, CHECK_MODEL is pasted into the same kind of command line, and its argument, the marketplace source, is installed from as given. Only the person who runs the canary or the check sets these values.

## Why it is not remediated

Only the runner controls these inputs.

## A sketch of the remediation

Validate canary refs and quote the models before building the shell commands.
