---
id: F-044
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: isSmallNow
anchor-line: const room = Math.min(FLOOR_MARGIN, (guideTokens(figures.window, figures.floor, figures.target) - measured) / 2)
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-044: Near-target and idle handoffs are outside the small-handoff count

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The count limits only small Claude handoffs. Near-target handoffs and idle handoffs do not count, so repeated handoffs can still consume unattended usage.

## Why it is not remediated

This limit is deliberate: handoffs near the handoff target do not count, so the cap does not bound all unattended work or its cost, and the cap never denies the idle handoff. This entry records that acceptance; it does not add a cost ceiling.

## A sketch of the remediation

No remediation has been worked out.
