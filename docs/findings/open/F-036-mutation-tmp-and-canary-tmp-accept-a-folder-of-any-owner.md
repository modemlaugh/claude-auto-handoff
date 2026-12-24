---
id: F-036
trust-boundary: Eval and canary sessions
status: accepted
anchor-file: bin/canary-lib.sh
anchor-function: canary_setup
anchor-line: WORK="${CANARY_TMP:-$(mktemp -d)}"
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-036: Contributor work-folder overrides do not check ownership

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

MUTATION_TMP, CANARY_TMP and the release install check's CHECK_TMP accept a folder owned by anyone. The runner must choose to point them at a shared folder.

## Why it is not remediated

The defaults are private folders; only the runner chooses a shared one.

## A sketch of the remediation

Check the owner of explicitly supplied work folders.
