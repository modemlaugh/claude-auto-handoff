---
id: F-015
trust-boundary: Session files and recovery
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: pinRoot
anchor-line: root = repo ? repo.root : folder
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-015: Redirected git metadata selects another project’s setting and storage

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A working copy whose git metadata names another repository can take that project's setting and folder. The plugin's project root is the repository root Claude Code reads from the working copy, so a `.git` file or folder that points into another of your repositories, as an archive can carry, can make the session read that project's setting (on, if you turned it on there, over your default) and keep its files and safety copies in that project's folder.

## Why it is not remediated

A clone cannot carry such metadata, the same metadata already aims every `git` command Claude runs there at that repository, and the transcript names the root once a session.

## A sketch of the remediation

No remediation has been worked out.
