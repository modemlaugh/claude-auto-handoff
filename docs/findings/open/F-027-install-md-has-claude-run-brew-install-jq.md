---
id: F-027
trust-boundary: Installation and updates
status: accepted
anchor-file: INSTALL.md
anchor-function: -
anchor-line: (`command -v brew`). If it is, run `brew install jq`, then run
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-027: Installing a missing dependency may bypass consent

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

INSTALL.md has Claude run brew install jq when jq is missing. No one gains anything from this; the risk is consent.

## Why it is not remediated

Claude Code’s permission prompt stops the command in default mode, but not in auto mode or under a rule allowing it.

## A sketch of the remediation

Ask the operator before installing the dependency even when shell permissions allow it.
