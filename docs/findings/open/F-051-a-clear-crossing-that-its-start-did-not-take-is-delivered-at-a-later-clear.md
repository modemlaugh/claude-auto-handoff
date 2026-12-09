---
id: F-051
trust-boundary: Session files and recovery
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: markAtSessionStart
anchor-line: await pinRoot($)
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-051: A clear crossing that its own clear's start did not take is delivered at a later `/clear`

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

When a handoff clears, the plugin keeps the crossing (the continuation,
and a live `/goal`'s condition) until the SessionStart "clear" that
follows. At the session end of that clear it stops the crossing's timer
and keeps the crossing. Its SessionStart hook awaits the project root and
the context reading before it takes the crossing, outside any try. If one
of those engine calls fails there, or a hook above the plugin answers
that SessionStart itself, the crossing is never taken and nothing ends
it. That clear's conversation starts without its continuation. At the
next SessionStart "clear", whoever typed it and however much later, the
plugin delivers the old continuation with the header "this session was
just cleared", sets the old `/goal` again and puts back the old count of
small handoffs. The operator who cleared for a fresh conversation gets an
old work plan and an old goal in it.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: it starts
only when an engine call fails at that moment, or when another installed
plugin answers the clear's SessionStart in place of the plugin, and
nothing shows that either happens in real use. Such a finding is
recorded in the pass, not remediated.

## A sketch of the remediation

In the hook's "clear" branch, take the crossing before any await. Bind
the crossing to the clear it waits for: drop it at the next turn's start,
or once it is older than the clear's wait. Put the root and the reading
under a try that logs a failure. A `/clear` that comes after a lost
crossing would then start an empty conversation, as any `/clear` does.
