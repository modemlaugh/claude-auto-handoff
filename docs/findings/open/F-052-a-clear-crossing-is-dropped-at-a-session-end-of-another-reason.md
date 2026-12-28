---
id: F-052
trust-boundary: Session files and recovery
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: sessionEnded
anchor-line: if (e.reason !== 'clear') clearing = null
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-052: A clear crossing is dropped at a session end of another reason, without the steps of a clear that did not come

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A clear-shaped handoff writes the clear mark with the time of the clear
and requests `/clear`. If the session ends for another reason before that
`/clear` runs (an in-session `/resume`, an exit, a restart of Claude
Code), the plugin drops the crossing and takes none of the steps it takes
when a clear is refused or does not come within 30 seconds. The mark
keeps its time of a clear, where the mark of a refused clear is written
again with no `at`; the README names this case. A SessionStart hook of the
operator's own that reads the mark as the README says can then take a
`/clear` typed within two minutes in the same root for a handoff's
clear. The continuation never reaches Claude and is not written into the
transcript, where other continuations that never reached Claude go; the
threat model names this exception. It is left only in the session's safety
copy, which a later session start can empty. When the plugin's own queued
`/clear` then comes, its log line says that the handoff compacted
instead, which did not happen. An in-session `/resume` or `/branch`
drops the crossing at its SessionStart in the same way.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: the
continuation stays in the safety copy, and the wrong mark misleads only
an operator's own SessionStart hook, for two minutes. Such a finding is
recorded in the pass, not remediated.

## A sketch of the remediation

When a session end of another reason, or the SessionStart of an
in-session `/resume` or `/branch`, drops a crossing that waits for its
clear, take the steps of a refused clear that still apply: write the mark
again with no `at`, while it names this session, and log the
continuation and its copy's path, as the plugin does for a continuation
still owed at a session end. Correct the log line of the late `/clear`
for this case. The operator would see one more log block, and a mark
with `refusedAt` in place of `at`.
