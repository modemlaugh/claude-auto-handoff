---
id: F-054
trust-boundary: Goal transcript process
status: unvalidated
anchor-file: handoff/hooks/register.ts
anchor-function: afterClear
anchor-line: $.command.run({ command: 'goal', args: due.goal }).catch(error => void goalNotSet($, reason(error)))
links: docs/threat-model.md, "Goal transcript process"
---

# F-054: A goal set again after a clear may become the operator's own, and lose its pause

After a handoff's clear under a live goal, the plugin sets the goal again
by running `/goal` with the condition of the transcript's latest goal
record, and the header tells Claude that its `/goal` was set again. The
record holds the condition only. If this holds, two things are lost on
the way.

- **Whose goal it is.** Read from Claude Code 2.1.334's code: a goal that
  Claude set itself with its goal tool, without asking, writes the same
  record as the operator's `/goal`, and its checks reach Claude as a
  hook's output that is not a message from the user. A goal set by
  `/goal` is the user's, and its checks reach Claude as the user's
  standing instruction. So the plugin would turn a goal that Claude set,
  perhaps because text it read steered it there, into the operator's
  standing instruction.
- **Its pause.** In the same code, pausing a goal until the user's next
  message writes no record, and a paused goal shows no block. When a
  clear crosses while background work runs, the plugin does not require
  that the goal blocked that turn end, so a paused goal would be set
  again unpaused, without the operator's message.

## What is uncertain

Whether this occurs in real use. Claude's tools to set and to pause a
goal are on only when a remote flag of Claude Code is on (it is off by
default) and a setting does not turn them off. If they are never on, no
goal reaches the plugin in either state. The order of the engine's steps
was read from its code and has not been seen live.

## The check that settles it

First, whether those tools are on for users: when the flag is on,
Claude Code's `/config` shows a "Claude-proposed goals" option. If it is
on, a live canary on current Claude Code: have Claude set a goal with its
tool without asking, then cross a clear handoff, and compare how the
goal's check reaches Claude before and after the clear; and have Claude
pause a goal with a background shell running, cross a clear handoff,
and see whether the goal is still paused after the clear.
