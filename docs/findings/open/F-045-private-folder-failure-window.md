---
id: F-045
trust-boundary: Session files and recovery
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: makePrivate
anchor-line: log($, `could not make ${data} private to this account (chmod 700): ${why}. Other accounts on this machine may read the safety copies in it.`)
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-045: Folder privacy can fail or follow the first write

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Another account may read prompt copies if chmod fails or during the first-write window when preceding writes could not create the folder.

## Why it is not remediated

A failed chmod is logged and the plugin goes on, so copies may then be readable by other accounts. Two exceptions let a file make the folder before the chmod: the setting file, when the ignore file cannot be written, and the first file that holds a session's text, when neither of those can be written. The plugin chooses to go on with recovery writes when the folder cannot be made private.

## A sketch of the remediation

No remediation has been worked out.
