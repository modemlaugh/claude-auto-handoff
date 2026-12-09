---
id: F-022
trust-boundary: Session files and recovery
status: turned-down
anchor-file: handoff/hooks/register.ts
anchor-function: pruneCopies
anchor-line: for (const entry of others.slice(COPY_LIMIT - ownCount)) {
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-022: Retained prompt copies can remain readable for weeks

## What was proposed

The security control that was built emptied safety copies older than a week at session start (except that session's own copy), to stop retained prompts remaining readable indefinitely.

## Why it was turned down

A count rather than an age is kept so that a pause in a project does not empty its backups.

It follows a rule of this project: no security control is kept that costs auto-handoff its function.

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

At session start five nonempty safety copies stay: the session’s own if present, then the newest others by the engine’s modification times, with ties by file name. Empty copies do not count; the rest are emptied. Retained prompts can stay readable for weeks or longer. Another session’s copy can be emptied once enough newer copies exist.
