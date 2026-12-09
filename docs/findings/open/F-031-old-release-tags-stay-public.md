---
id: F-031
trust-boundary: Releases
status: turned-down
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-031: Past releases remain available with descriptions of their remediations

## What was proposed

Removing old public release tags would hide the older releases.

## Why it was turned down

Removing tags breaks existing clones. The remediations are readable in the code anyway, and the changelog lets users judge whether to update.

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Readers can see old releases, and in the changelog what each release remediated.
