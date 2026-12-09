---
id: F-028
trust-boundary: Releases
status: accepted
anchor-file: .claude-plugin/marketplace.json
anchor-function: -
anchor-line: "source": "./handoff",
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-028: The plugin subtree omits the license

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The installed plugin folder holds no copy of the license.

## Why it is not remediated

The license is at the repository root. The full repository copy retained by a marketplace install contains it.

## A sketch of the remediation

Include a license copy in the installed plugin subtree.
