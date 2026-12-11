---
id: F-009
trust-boundary: Input origins and settings
status: turned-down
anchor-file: handoff/hooks/register.ts
anchor-function: grantFromCommand
anchor-line: await $.state.set(grant, SHAPES.has(word) ? { turnId: null, shape: word as HandoffShape } : { turnId: null })
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-009: Every sender can grant an operator-style handoff

## What was proposed

The security control that was built treated a /handoff from another origin as Claude's own handoff, refused with auto-handoff off and in a shape Claude chose. It added a fixed origin notice rather than granting operator permission, to stop another sender bypassing those limits.

## Why it was turned down

You set those senders up, and the risk of a handoff at a bad moment is accepted so that unattended work keeps going: a schedule that hands off overnight, or sessions that direct each other, can hand off even with auto-handoff off.

It follows a rule of this project: no security control is kept that costs auto-handoff its function.

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A `/handoff` from any origin counts as yours, including one from a schedule, another session, a channel or a plugin. It hands off at any size, with auto-handoff off, past an ask rule and the small-handoff cap, in the shape it names; only a deny rule stops it. This goes past v0.2.3, where such a `/handoff` ran the skill as Claude's own handoff: refused with auto-handoff off, and in a shape Claude chose.
