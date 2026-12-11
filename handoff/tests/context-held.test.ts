// the context tool's answer while the small-handoff cap holds. claude calls
// the tool for a reading in the middle of a turn; past the cap, every
// handoff of its own is refused until the operator's next input, so the
// answer says that in place of "a clean seam is a good time to hand off",
// which would send claude into the handoff skill's steps, whose tracker
// writes and commits come before the tool's refusal. under the cap, the
// answer gives the guidance as before.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { Seen } from './harness'
import { CONTEXT, LONG_LIMIT, arm, begin, end, flush, offElsewhere, session, use } from './harness'

// the text says the refusal lasts until the operator's input, in any words
// (as told-cap.test.ts reads it).
const UNTIL_INPUT = /\buntil\b[^.]{0,60}\boperator\b/i

// a turn that arms claude's own compaction and ends, and the continuation's way.
async function compactRound($: Engine, seen: Seen) {
  const turnId = await begin($, seen.submits.at(-1) ?? '')
  expect((await arm($)).deny).toBeUndefined()
  await end($, turnId)
  await flush($)
}

// the context tool's answer at 450K of a 1000K window.
async function readAt450($: Engine, seen: Seen): Promise<string> {
  seen.usage = { tokens: 450_000, window: 1_000_000, percent: 45 }
  await use($)
  const answer = await $.tool.call({ tool: CONTEXT } as Parameters<Engine['tool']['call']>[0])
  expect(answer.deny).toBeUndefined()
  return String(answer.result)
}

describe("the context tool while claude's own handoff will be refused", () => {
  test('past the cap, the answer gives the reading and says that each handoff of claude\'s own is refused until the operator\'s next input, and not that it is a good time to hand off', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    await begin($, seen.submits.at(-1) ?? '')
    const answer = await readAt450($, seen)
    expect(answer).toContain('The context is at 450K of 1000K tokens (45%).')
    expect(answer).toContain('65% (650K) is the ceiling.')
    expect(answer).not.toContain('a good time to hand off')
    expect(answer).toMatch(UNTIL_INPUT)
    // the cap still refuses, as before.
    expect((await arm($)).deny ?? '').toMatch(/little room/)
  })

  test('under the cap, the answer gives the guidance as before', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 2; round++) await compactRound($, seen)
    await begin($, seen.submits.at(-1) ?? '')
    const answer = await readAt450($, seen)
    expect(answer).toContain('a clean seam is a good time to hand off; 65% (650K) is the ceiling.')
  })

  // claude cannot hand off on its own with auto-handoff off, so the answer
  // is the one it gave before the cap's texts: the guidance.
  test('with auto-handoff off past the cap (another session turned it off), the answer gives the guidance as before', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    offElsewhere(seen)
    await begin($, seen.submits.at(-1) ?? '')
    const answer = await readAt450($, seen)
    expect(answer).toContain('The context is at 450K of 1000K tokens (45%). Around ')
    expect(answer).toContain('a clean seam is a good time to hand off; 65% (650K) is the ceiling.')
    expect(answer).not.toMatch(/\brefus/i)
  })
})
