// helpers that the idle handoff's test files share.
import { expect } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Options, Seen } from './harness'
import { EARLIER, OPERATOR, session, begin, end, prompt, settle } from './harness'

// the request the mod sends claude, in place of the idle compaction or from
// its own timer.
export const ASK = 'auto-handoff: this session has been idle long enough that its prompt cache is about to expire'

// Claude Code's idle compaction, as its code dispatches it (2.1.303; the
// line that drops the empty string reads the same in 2.1.301 and 2.1.302):
// the main conversation, between turns, trigger auto with no instructions.
// its idle compactor asks for empty ones, and the compaction it runs on hands
// the plugins none: an empty string becomes no instructions. in
// the mode that compacts on return, a summary computed ahead of time
// (precompute), with no instructions either.
export function idleCompact($: Engine, trigger: 'auto' | 'precompute' = 'auto') {
  return $.session.compact({ trigger, messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
}

// when the idle compactor fires: at the last activity plus 0.9 of the time
// until the prompt cache expires, its default (Claude Code 2.1.303's code),
// read as the last request plus 0.9 of an hour.
export const IDLE_AFTER = 54 * 60_000

// the operator's prompt starts a turn, and it ends; then the session sits
// idle until Claude Code's idle compactor fires.
export async function idleSession($: Engine, on: On, options: Options = {}): Promise<Seen> {
  const seen = await session($, on, options)
  await prompt($, OPERATOR, 'the work')
  await end($, await begin($, 'the work'))
  await seen.clock.advance(IDLE_AFTER)
  return seen
}

export function asks(seen: Seen): string[] {
  return seen.submits.filter(text => text.startsWith(ASK))
}

// the idle compaction is held back, and its request comes in as a turn.
export async function asked($: Engine, seen: Seen): Promise<string> {
  const result = await idleCompact($)
  expect(result.skip).toBeDefined()
  await settle($, () => asks(seen).length === 1)
  return begin($, asks(seen)[0])
}
