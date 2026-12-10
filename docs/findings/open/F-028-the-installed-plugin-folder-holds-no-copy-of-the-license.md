---
id: F-028
trust-boundary: Releases
status: accepted
anchor-file: .claude-plugin/marketplace.json
anchor-function: -
anchor-line: "path": "handoff",
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-028: The plugin subtree omits the license

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The installed plugin folder, a checkout of `handoff/` from `stable`, holds no copy of the license.

## Why it is not remediated

The license is at the repository root. An install fetches only `handoff/` from `stable` into Claude Code's plugin cache, so the installed copy holds no license. The marketplace's clone of the repository, which Claude Code keeps while the marketplace is added and which follows `main`, holds the same license at its root.

## A sketch of the remediation

Include a license copy in the installed plugin subtree.
