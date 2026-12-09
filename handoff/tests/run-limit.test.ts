// a run of claude's own handoffs with no word from the operator: after three
// that freed little room, the next is denied, until the operator's input.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { Seen } from './harness'
import { EARLIER, OPERATOR, LONG_LIMIT, arm, begin, command, end, flush, prompt, session, settle, turnEnd, typed, use } from './harness'
import { NEW_ID_AT_CLEAR, start, engineClears } from './clear-shared'
const IDLE_ASK = 'auto-handoff: this session has been idle long enough'
const RUN_DENIED =
  "Since the operator's last input, 3 of your handoffs each freed little room. " +
  "The mod refuses each handoff of your own, other than one its idle request asks for, until the operator's next " +
  'input or a /handoff: start no handoff steps of your own until then, keep working, and tell the operator in your ' +
  'next message.'

// a turn that arms claude's own compaction and ends, and the continuation's way.
async function compactRound($: Engine, seen: Seen) {
  const turnId = await begin($, seen.submits.at(-1) ?? '')
  expect((await arm($)).deny).toBeUndefined()
  await end($, turnId)
  await flush($)
}

// the session sits idle until Claude Code's idle compaction, which the mod
// holds back; claude hands off in the turn its request starts.
async function idleHandoff($: Engine, seen: Seen) {
  await end($, await begin($, seen.submits.at(-1) ?? ''))
  await seen.clock.advance(54 * 60_000)
  expect((await $.session.compact({ trigger: 'auto', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])).skip).toBeDefined()
  await settle($, () => seen.submits.some(text => text.startsWith(IDLE_ASK)))
  const turnId = await begin($, seen.submits.find(text => text.startsWith(IDLE_ASK)) ?? '')
  expect((await arm($)).deny).toBeUndefined()
  await end($, turnId)
  await flush($)
}

describe('a run of handoffs', () => {
  test("three clears that freed little room, with no word from the operator: the fourth is denied, across the clears; the operator's input ends the run", { plugins: [NEW_ID_AT_CLEAR], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await start($, on)
    for (let round = 0; round < 3; round++) {
      const turnId = await begin($, seen.submits.at(-1) ?? '')
      expect((await arm($, { shape: 'clear' })).deny).toBeUndefined()
      await turnEnd($)
      await end($, turnId)
      await engineClears($)
    }
    expect(seen.ran.filter(each => each === 'clear')).toHaveLength(3)
    await begin($, seen.submits.at(-1) ?? '')
    expect((await arm($, { shape: 'clear' })).deny).toBe(RUN_DENIED)
    expect(seen.logs).toContain("claude's own handoff was denied: 3 of its handoffs since the operator's last input each freed little room.")
    await prompt($, OPERATOR, 'go on')
    await begin($, 'go on')
    expect((await arm($, { shape: 'clear' })).deny).toBeUndefined()
  })

  test('three compactions that freed little room: the fourth is denied', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    await begin($, seen.submits.at(-1) ?? '')
    expect((await arm($)).deny).toBe(RUN_DENIED)
  })

  test("the operator's /handoff after three is not denied, and ends the run", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    // from a schedule, so it counts as the operator's: its own prompt is no
    // input of the operator's, so only the command ends the run.
    await typed($, { kind: 'scheduled-trigger' })
    await compactRound($, seen)
    // the operator's handoff did not count, and claude's own may follow it.
    await begin($, seen.submits.at(-1) ?? '')
    expect((await arm($)).deny).toBeUndefined()
  })

  test("any /auto-handoff command of the operator's ends the run, a look at the state too; another sender's does not", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    await command($, 'status', { kind: 'peer' })
    await begin($, seen.submits.at(-1) ?? '')
    expect((await arm($)).deny).toBe(RUN_DENIED)
    await command($, 'status')
    expect((await arm($)).deny).toBeUndefined()
  })

  // the clear carries the run past the clear's reset of the session's
  // state. the operator's word that comes after the clear's turn end read
  // the run, and before the engine runs the /clear, ends the run: the clear
  // does not bring the old count back. a command typed over a turn can come
  // while the mod's turn-end hook is still at work (measured live for a
  // /handoff); here it comes once that hook has returned, which is the same
  // to a count read once.
  test("the operator's /auto-handoff command while a clear waits to run ends the run, and the clear does not bring it back", { plugins: [NEW_ID_AT_CLEAR], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await start($, on)
    for (let round = 0; round < 2; round++) await compactRound($, seen)
    seen.clear = 'hangs'
    const turnId = await begin($, seen.submits.at(-1) ?? '')
    expect((await arm($, { shape: 'clear' })).deny).toBeUndefined()
    await turnEnd($)
    await end($, turnId)
    await flush($)
    expect(seen.ran).toEqual(['clear'])
    await command($, 'status')
    // the engine runs the mod's queued /clear.
    await seen.finishClear()
    expect(seen.ends).toEqual(['clear'])
    await begin($, seen.submits.at(-1) ?? '')
    expect((await arm($, { shape: 'clear' })).deny).toBeUndefined()
  })

  test("another sender's prompt does not end the run", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    await prompt($, { kind: 'peer' }, 'go on')
    await begin($, 'go on')
    expect((await arm($)).deny).toBe(RUN_DENIED)
  })

  test('handoffs that free real room do not count: a long run at the guide figure goes on', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    // the first context's floor is not known yet, so its handoff counts.
    await compactRound($, seen)
    for (let round = 0; round < 4; round++) {
      const turnId = await begin($, seen.submits.at(-1) ?? '')
      // the fresh context's size, measured; then the work grows it well past.
      seen.usage = { tokens: 50_000, window: 1_000_000 }
      await use($)
      seen.usage = { tokens: 400_000, window: 1_000_000 }
      expect((await arm($)).deny).toBeUndefined()
      await end($, turnId)
      await flush($)
    }
    expect(seen.compacts).toHaveLength(5)
  })

  test('a handoff that frees little room counts, though the floor is known', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) {
      const turnId = await begin($, seen.submits.at(-1) ?? '')
      seen.usage = { tokens: 50_000, window: 1_000_000 }
      await use($)
      seen.usage = { tokens: 120_000, window: 1_000_000 }
      expect((await arm($)).deny).toBeUndefined()
      await end($, turnId)
      await flush($)
    }
    await begin($, seen.submits.at(-1) ?? '')
    expect((await arm($)).deny).toBe(RUN_DENIED)
  })

  // `fresh` is the fresh context's measured size, `at` the size at each arm.
  async function roundsAt($: Engine, seen: Seen, window: number, fresh: number, at: number, rounds: number) {
    for (let round = 0; round < rounds; round++) {
      const turnId = await begin($, seen.submits.at(-1) ?? '')
      seen.usage = { tokens: fresh, window }
      await use($)
      seen.usage = { tokens: at, window }
      expect((await arm($)).deny).toBeUndefined()
      await end($, turnId)
      await flush($)
    }
  }

  test('on a 200K window the figure sits at the ceiling: handoffs near it do not count', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 200_000 }
    // the first context's floor is not known yet, so its handoff counts.
    await compactRound($, seen)
    // the line says around 130K; each handoff there frees 88K.
    await roundsAt($, seen, 200_000, 40_000, 128_000, 4)
    expect(seen.compacts).toHaveLength(5)
  })

  test("under the operator's low target, handoffs near the figure do not count", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    await command($, 'context-target 100K')
    await compactRound($, seen)
    // the line says around 140K, the floor plus the margin.
    await roundsAt($, seen, 1_000_000, 40_000, 135_000, 4)
    expect(seen.compacts).toHaveLength(5)
  })

  test('handoffs that free more than the margin do not count, though the figure is far past', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    await compactRound($, seen)
    // the line says around 400K; each handoff at 200K frees 150K.
    await roundsAt($, seen, 1_000_000, 50_000, 200_000, 4)
    expect(seen.compacts).toHaveLength(5)
  })

  test('a fresh context already past the figure: every handoff counts', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 200_000 }
    await roundsAt($, seen, 200_000, 140_000, 150_000, 3)
    await begin($, seen.submits.at(-1) ?? '')
    expect((await arm($)).deny).toBe(RUN_DENIED)
  })

  test('the idle handoff is not denied after three', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    await idleHandoff($, seen)
    expect(seen.compacts).toHaveLength(4)
  })

  test('the idle handoff does not count toward the run', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 2; round++) await compactRound($, seen)
    await idleHandoff($, seen)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
  })

  test("the operator's own handoff is never denied, whatever the run", async ($, on) => {
    // the operator's /handoff, its own prompt through the prompt hook, waits
    // for the turn that prompt starts, with a run of three kept.
    const state = new Map([
      ['auto-handoff/grant/', { value: { turnId: null, isEntering: true } as unknown, version: 1 }],
      ['auto-handoff/run/', { value: 3 as unknown, version: 1 }],
    ])
    await session($, on, { kept: { state, files: new Map(), store: new Map(), now: null } })
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
  })
})
