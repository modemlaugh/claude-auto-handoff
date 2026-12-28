---
id: F-053
trust-boundary: Goal transcript process
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: setGoalAside
anchor-line: const { block: _aside, ...rest } = result
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-053: Setting a `/goal`'s check aside can end a turn that another Stop hook also blocked

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

At the end of a turn that armed a handoff under a live `/goal`, the
plugin removes the goal's block, so that the handoff can cross. It sees
the Stop hooks' results only as one folded result. Read from Claude Code
2.1.334's code, not measured live: the engine folds the results of the
settings Stop hooks and the goal's check into one, each over the one
before, so the last block written is the only one a plugin sees; and
when a plugin removes the folded block, no hook's block is left. So when
another Stop hook blocks at that same turn end (a hook that requires the
tests to pass, say) and finishes before the goal's check, the plugin
sees only the goal's block and removes it. The other hook's block is
lost, the turn ends, and the handoff clears or compacts, though the
other hook asked for more work. `docs/how-it-works.md` and the threat
model name this limit. It goes further than the case of another hook's
block with the same bracketed condition as the goal.

## Why it is not remediated

Every remediation found changes what the plugin does. One would set the
goal's check aside only when no other Stop hook that can block is
configured, which would keep handoffs from crossing under a `/goal` for
everyone who has such a hook. The other needs Claude Code to give a
plugin each hook's result apart, which only Anthropic can change. No
attacker is needed or helped, and the harm is one turn end that passes
over another Stop hook's block, at the arming turn under a live `/goal`,
when that hook finishes before the goal's check: it shows no data to the
wrong party, loses or damages no data, and does not put the plugin out
of use. So the pass skipped the remediation and recorded the risk.

## A sketch of the remediation

If Claude Code gives a plugin the Stop hooks' blocks one by one, set the
goal's check aside only when its block is the only one, and pass the
result as it is when another hook blocked too: Claude then goes on with
that hook's work, and the handoff crosses at a later turn end. Until
then, the plugin cannot tell a folded result with one block from a
result whose other blocks were folded away.
