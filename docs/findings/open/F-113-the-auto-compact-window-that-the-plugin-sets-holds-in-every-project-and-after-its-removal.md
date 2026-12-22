---
id: F-113
trust-boundary: Input origins and settings
threat: T-63
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: checkWindow
anchor-line: .run({ command: 'autocompact', args: String(window) })
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-113: The auto-compact window that the plugin sets holds in every project, and after its removal

## How to reproduce

In a scratch configuration folder, with the plugin loaded and auto-handoff on
in project A:

1. In a session in project A, type `/autocompact 400k`, and end the session.
2. Start a second session in project A. Within a few seconds the transcript
   shows `/autocompact 1000000` (on a model with a 1M window) and the plugin's
   line.
3. Start a session in project B, with auto-handoff off or without the plugin.
   `/autocompact` shows the size of step 2, not 400K.

## The harm

Claude Code keeps the auto-compact window in the user settings, one size for
each model. A person who set a smaller size to keep contexts short, and with
them the cost of each request, finds the model's full window in every
project after one session where auto-handoff is on, those included where it is
off. The size stays when the plugin is removed. No file or secret is
exposed; the cost is a larger context before Claude Code compacts.

## Why it is not remediated

The plugin works only when a handoff comes before Claude Code's own
compaction, so it needs the full window where auto-handoff is on. Claude Code's
command saves the size for the account, and offers none for one project or one
session. Setting the smaller size back when a session ends would change the
size under other sessions that run at the time.

## A sketch of the remediation

If Claude Code offers a size for one project or one session, the plugin sets
that in place of the account's.
