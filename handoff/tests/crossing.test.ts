import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { OWN, HINT, NEXT, HEADER, SCOUT, WRITER, FINISHED, session, arm, begin, end, attempt, prompt, settle, drain, EARLIER, ESC_BEFORE_COMPACTION, ESC_DURING_COMPACTION, HOLD, flush, LIVE_COMPACT, IN_FLIGHT, refuse } from './harness'
describe('crossing', () => {
  test('a normal main turn end compacts with the hint, then submits the continuation once', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    expect(seen.submits[0]).not.toContain('subagent')
    expect(seen.submits[0]?.endsWith(`\n\n${NEXT}`)).toBe(true)
    expect(seen.logs).toContain('compacted 700000 → 90000 tokens; sending the continuation.')
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
  })

  // live, the engine raises the mod's own compaction with the transcript, so
  // the mod's compaction hook runs in it too: the crossing is the same.
  test("a crossing whose compaction is raised as live runs the mod's compaction hook too, and crosses the same", { plugins: [LIVE_COMPACT] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    expect(seen.logs).toEqual(['compacted 700000 → 90000 tokens; sending the continuation.'])
  })

  test('a summary computed ahead of time is noted, and the continuation still goes', async ($, on) => {
    const seen = await session($, on, { compact: 'reused' })
    await attempt($, seen)
    expect(seen.submits).toHaveLength(1)
    expect(seen.logs.some(line => line.includes('may predate the retention hint'))).toBe(true)
  })

  test('an automatic compaction in the arming turn takes the hint, and the crossing still compacts with the hint', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    expect(seen.compacts).toEqual([`the engine rules\n\n${HINT}`])
    await end($, turnId)
    expect(seen.compacts).toEqual([`the engine rules\n\n${HINT}`, OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    expect(seen.logs).toContain('compacted 700000 → 90000 tokens; sending the continuation.')
  })

  test('an automatic compaction with nothing armed keeps its own instructions', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    expect(seen.compacts).toEqual(['the engine rules'])
  })

  // the hint goes only to an automatic compaction in the turn that armed: an
  // arm from a turn that never ended, or one held over between turns, gives
  // none.
  test('an automatic compaction outside the arming turn keeps its own instructions', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    await begin($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    expect(seen.compacts).toEqual(['the engine rules'])
    // held over: the arming turn's compaction was refused, and no turn runs.
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    expect(seen.compacts).toEqual(['the engine rules', 'the engine rules'])
  })

  test('the header names the subagents still running at the handoff', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.agents = [SCOUT, WRITER, FINISHED]
    await end($, turnId)
    expect(seen.submits[0]).toContain(
      `${HEADER} At the handoff, 2 subagents were still running: scan the logs, writer. ` +
        'Their results may arrive in this context. What follows is the continuation prompt',
    )
  })

  test('a turn end with nothing armed does nothing', async ($, on) => {
    const seen = await session($, on)
    await end($, await begin($))
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([])
  })

  test('a subagent turn end is ignored, and the main one still crosses', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'answer', 'agent-1')
    expect(seen.compacts).toEqual([])
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
  })

  test('the arm is spent once crossed: a new arm is accepted', async ($, on) => {
    await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
  })

  test('an arm from a turn that never ended does not cross at a later turn end', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    await end($, await begin($))
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes('dropped a stale handoff'))).toBe(true)
    // no /goal's check was set aside for it, so claude is not told.
    await seen.clock.advance(HOLD)
    await flush($)
    expect(seen.submits).toEqual([])
  })

  test('two ends of the same turn at once cross only once', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await Promise.all([end($, turnId), end($, turnId)])
    expect(seen.compacts).toEqual([OWN])
  })

  test('Esc during the compaction stops the continuation', { plugins: [ESC_DURING_COMPACTION] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await settle($, () => seen.fills.length > 0 || seen.submits.length > 0)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([])
    expect(seen.fills).toEqual([NEXT])
    expect(
      seen.logs.some(
        line =>
          line.startsWith('handoff stopped: ') &&
          line.includes('was interrupted during compaction') &&
          line.endsWith('The handoff compacted; the continuation prompt was not sent.'),
      ),
    ).toBe(true)
  })

  test('Esc right at the turn end, before the compaction, stops it all', { plugins: [ESC_BEFORE_COMPACTION] }, async ($, on) => {
    const seen = await session($, on)
    await attempt($, seen)
    await settle($, () => seen.fills.length > 0)
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([])
    expect(seen.fills).toEqual([`/compact ${HINT}`])
  })

  test('a refused continuation is sent again, at once and then after a wait', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    expect(seen.drops).toHaveLength(2)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('sending it again now (1 of 10)'))).toBe(true)
    expect(seen.logs.some(line => line.includes('sending it again in 30 seconds (2 of 10)'))).toBe(true)
    await seen.clock.advance(29_999)
    expect(seen.submits).toEqual([])
    await seen.clock.advance(1)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    expect(seen.fills).toEqual([])
  })

  test('a continuation refused 10 times: claude is told to carry on, and the box is left alone', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 10
    await end($, turnId)
    await drain(seen)
    expect(seen.drops).toHaveLength(10)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).toContain('Carry on with the work from the summary')
    expect(seen.fills).toEqual([])
    expect(seen.logs.some(line => line.includes('10 failures in a row'))).toBe(true)
  })

  test('when nothing at all enters, the continuation goes in the prompt box', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 100
    await end($, turnId)
    await drain(seen)
    expect(seen.drops).toHaveLength(11)
    expect(seen.fills).toEqual([NEXT])
  })
})
