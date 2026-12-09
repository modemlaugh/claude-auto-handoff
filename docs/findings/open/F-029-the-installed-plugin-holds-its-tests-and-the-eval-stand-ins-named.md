---
id: F-029
trust-boundary: Releases
status: accepted
anchor-file: .claude-plugin/marketplace.json
anchor-function: -
anchor-line: "source": "./handoff",
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-029: Installed artifacts include tests and tool stand-ins

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The installed plugin contains its tests and the eval stand-ins named gh and git.

## Why it is not remediated

Nothing puts the plugin folder on PATH. Anywhere except an eval's scratch repository the stand-ins do no harm, though not every call of them fails: handoff/evals/fixture/git:10-18 delegates to the real git, so ordinary git keeps its normal behavior. handoff/evals/fixture/gh:14-18, 155-233 and 255-279 uses only adjacent fixture data and local logs, never a network client: outside the fixture it can answer as if a write worked, but with no fixture data directory its log writes fail and it changes no repository or remote data. Nothing puts these stand-ins on PATH, so installed commands keep their normal lookup. This is read from the code: no write verb of a stand-in has been run.

## A sketch of the remediation

Exclude tests and eval fixtures from the installed artifact.
