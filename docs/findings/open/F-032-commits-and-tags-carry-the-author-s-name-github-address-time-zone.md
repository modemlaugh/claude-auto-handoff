---
id: F-032
trust-boundary: Releases
status: accepted
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-032: Release history exposes author and AI credit metadata

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Commits and tags expose the author’s name, GitHub address, time zone and hours; their trailers name the AI model that co-wrote them.

## Why it is not remediated

The name is already in the license, the address uses GitHub’s public form, and none of this helps an attack on the plugin or its users.

## A sketch of the remediation

No remediation has been worked out.
