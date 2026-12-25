---
id: F-103
trust-boundary: Installation and updates
status: accepted
anchor-file: INSTALL.md
anchor-function: -
anchor-line: if ! cmp -s "$LINK_STORE" "$BACKUP/$LINK_NAME"; then
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-103: A write to the link store between the move's last comparison and its removal is lost

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The move from a link install has the operator close every Claude Code
session first, and its step 1 checks that none runs. A session started
after that check, against the instruction, loads the link copy while it
is still the only install. At step 5 the move script compares the link
store with the copy that step 2 put in the backup folder; when it changed,
it carries the store again if this run carried it and no session runs, or
else stops; when the two are equal, it removes the link and then the link
store. If that session writes the link store between the comparison and
the removal (an `/auto-handoff off` for a project, a calibration record, a
price), the write ends up in no store: the marketplace store was carried
before it, the backup folder's copy and `on-off.txt` were made before it,
and the link store is gone. The script still ends with `move: done`, and
"Check the move" compares `on-off.txt` with what `/auto-handoff status`
reads from the marketplace store, which agree, so nothing shows the loss.
The operator meets it as a setting that reverts: a project turned off
during the move is on again after it. It needs a session that writes at
that moment, in the time between one comparison and one removal.

A wider form is not confirmed: a session that keeps running after
`move: done` may write the link store's path again, into a store that no
session after the move reads. Whether a running session writes again
through the link copy once the link is gone has not been seen in a live
session.

## Why it is not remediated

A hardening pass found it and recorded it instead of changing it. The
only check in the script that reaches this window is a count of running
Claude Code sessions at step 5, made whatever the comparison finds, that
stops the move when any runs. Today a move during which a session runs but has not written
the link store ends done, with every record carried; with that check it
would stop instead. That changes what the move does for a user, and the
pass's remediations keep what the product does. A count made only when
the comparison finds a change, as the script makes today, does not reach
a write that comes after it.

## A sketch of the remediation

At step 5, before the link store is removed, count the running Claude
Code sessions as step 1 does, whatever the comparison finds, and stop
when any runs, with the next step "close every Claude Code session, then
run this file again". A user would see the move stop, where today it
ends done, whenever a session runs at step 5, even one that has written
nothing. A session that starts between that count and the removal still
loads the link copy, so the count narrows the window and does not close
it. "Check the move" could also check that the link store has not come
back after the move, which changes a check's result only where a write
was lost.
