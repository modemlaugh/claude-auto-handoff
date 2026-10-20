// the clear shape: claude, or the operator, picks clear or compact; a
// clear-shaped handoff requests /clear at its turn end and the cleared
// conversation gets the continuation, or compacts instead when it cannot
// clear cleanly, and says why.
import { describe, expect, test } from 'claude-code/testing'
import { OWN, TOOL, HINT, NEXT, HEADER, FOLDER, OPERATOR, session, arm, begin, end, flush, prompt, refuse, settle, switchLine, turnEnd, drain, ESC_BEFORE_COMPACTION, subagentBegins } from './harness'
import { CLEARED_ID, CLEARED, NEW_ID_AT_CLEAR, start, engineClears, armedClear, fallbacks } from './clear-shared'
const MARK = `${FOLDER}/cleared-for-handoff.json`

describe('a clear crossing', () => {
  test('a clear-shaped arm requests /clear at its turn end without awaiting it, and compacts nothing', async ($, on) => {
    const seen = await start($, on)
    // the engine runs the /clear only once the session is idle: a turn end
    // that awaited it would never end.
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const later = (async () => {
      for (let i = 0; i < 50; i++) await flush($)
      return 'the turn end is still waiting'
    })()
    expect(await Promise.race([end($, turnId).then(() => 'ended'), later])).toBe('ended')
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([])
    expect(seen.logs).toContain('clearing; the continuation goes to the cleared conversation.')
    // the engine runs the /clear once the session is idle: left hanging, it
    // would be rejected as the test ends, and taken for a refused one.
    seen.finishClear()
    await flush($)
    expect(fallbacks(seen)).toEqual([])
  })

  test("a subagent's turn that starts after the turn end's Stop leaves what the Stop said, so the clear runs", async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await subagentBegins($)
    await end($, turnId)
    expect(seen.ran).toEqual(['clear'])
    expect(fallbacks(seen)).toEqual([])
  })

  test('an Esc in the arming turn of a clear hands back with /clear in the prompt box, and clears nothing', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    // a clear with no hint: the hand-back has none to show.
    expect((await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })).deny).toBeUndefined()
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([])
    expect(seen.fills).toEqual(['/clear'])
    expect(seen.logs).toContain('continuation prompt:')
    expect(seen.logs).not.toContain('retention hint:')
  })

  // once the mod compacts a clear instead, a hand-back offers that compaction,
  // with the hint if the arm gave one, never the clear the mod refused.
  for (const each of [
    { with: 'with a hint', args: { retention_hint: HINT }, fill: `/compact ${HINT}`, step: '/compact with the retention hint' },
    { with: 'with no hint', args: {}, fill: '/compact', step: '/compact' },
  ]) {
    test(`an Esc after the mod chose to compact a clear instead hands back with /compact in the prompt box, ${each.with}`, { plugins: [ESC_BEFORE_COMPACTION] }, async ($, on) => {
      const seen = await start($, on)
      const turnId = await begin($)
      expect((await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT, ...each.args })).deny).toBeUndefined()
      await turnEnd($, { mode: 'plan' })
      await end($, turnId)
      await settle($, () => seen.logs.some(line => line.startsWith('The prompt box ')))
      expect(fallbacks(seen)).toEqual(['compacting instead of clearing: the session is in plan mode, which a clear does not keep.'])
      expect(seen.ran).toEqual([])
      expect(seen.compacts).toEqual([])
      expect(seen.fills).toEqual([each.fill])
      expect(seen.logs).toContain(`The prompt box holds ${each.step}; send the continuation prompt after it.`)
    })
  }

  test('the continuation reaches the cleared conversation only at the SessionStart "clear" that follows, and shows in the transcript', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    expect(seen.submits).toEqual([])
    const started = await engineClears($)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).toBe(
      `${CLEARED} Nothing of the earlier conversation is in this context: only what follows, and what is on disk. ` +
        `What follows is the continuation prompt you wrote for yourself before the clear:\n\n${NEXT}`,
    )
    expect(started.additionalContext ?? []).toEqual([])
    const at = seen.logs.indexOf('cleared; the continuation prompt:')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(seen.logs[at + 1]).toBe(NEXT)
    // it entered once: nothing is owed, so the next input's row carries
    // nothing, and a later operator's /clear sends nothing.
    await prompt($, OPERATOR, 'a later prompt')
    expect(seen.rows.find(row => row.startsWith('a later prompt'))).toBe('a later prompt')
    await engineClears($)
    expect(seen.submits).toHaveLength(1)
  })

  test("an operator's /clear with nothing owed sends nothing", async ($, on) => {
    const seen = await start($, on)
    await end($, await begin($))
    const started = await engineClears($)
    expect(seen.submits).toEqual([])
    expect(started.additionalContext ?? []).toEqual([])
    expect(seen.logs.some(line => line.startsWith('cleared;'))).toBe(false)
    expect(seen.files.has(MARK)).toBe(false)
  })

  test('a handoff that compacted, then an operator\'s /clear, sends nothing more', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await arm($)
    await turnEnd($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toHaveLength(1)
    await engineClears($)
    expect(seen.submits).toHaveLength(1)
  })

  test('a line over 2000 characters goes to the transcript in rows of 2000', async ($, on) => {
    const seen = await start($, on)
    const line = `${'abcdefghij'.repeat(450)}\u{1F600}end`
    await armedClear($, { continuation_prompt: line })
    await engineClears($)
    const at = seen.logs.indexOf('cleared; the continuation prompt:')
    const rows = seen.logs.slice(at + 1, at + 4)
    expect(rows.map(row => [...row].length)).toEqual([2000, 2000, 504])
    expect(rows.join('')).toBe(line)
  })

  test('after a clear crossing: the context file for the new id, the gauge floor measured again, and the clear mark', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    // a compaction, and the first reading after it: a fresh context here starts at 110K.
    seen.usage = { window: 400_000, tokens: 300_000, percent: 75 }
    let turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    seen.usage = { window: 400_000, tokens: 110_000, percent: 27 }
    await end($, await begin($))
    expect(await switchLine($)).not.toContain('A fresh context here starts around')

    seen.usage = { window: 400_000, tokens: 250_000, percent: 62 }
    turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await end($, turnId)
    expect(typeof (JSON.parse(seen.files.get(MARK) ?? '{}') as { at?: unknown }).at).toBe('number')
    await engineClears($)
    expect(JSON.parse(seen.files.get(`${FOLDER}/context-${CLEARED_ID}.json`) ?? 'null')).toMatchObject({ sessionId: CLEARED_ID, tokens: null })
    // the line takes up the floor measured before the clear, as after a compaction,
    expect(await switchLine($)).toContain('A fresh context here starts around 110K tokens.')
    // and the first reading after the clear measures a new one, which the next crossing shows.
    seen.usage = { window: 400_000, tokens: 60_000, percent: 15 }
    await end($, await begin($))
    seen.usage = { window: 400_000, tokens: 300_000, percent: 75 }
    turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(await switchLine($)).toContain('A fresh context here starts around 60K tokens.')
  })

  test('a /clear that has not ended the session 30 seconds after the request compacts instead, and says why', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    await armedClear($)
    await seen.clock.advance(29_000)
    await flush($)
    expect(seen.compacts).toEqual([])
    await seen.clock.advance(1_000)
    await settle($, () => seen.submits.length === 1)
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: no clear followed the request.'])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: no clear followed the request. `)).toBe(true)
  })

  test('a clear that ends the session in time is not taken for a refused one', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    await engineClears($)
    await seen.clock.advance(60_000)
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toHaveLength(1)
  })

  test('a continuation that never enters after a clear: claude is told to tell the operator and wait, not to go on from a summary', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    seen.refuse = 10
    await engineClears($)
    await drain(seen)
    await flush($)
    expect(seen.drops).toHaveLength(10)
    expect(seen.submits).toEqual([
      'Your continuation prompt could not be delivered after the clear (10 failures in a row). ' +
        'The operator has it in the transcript. Tell the operator in your next message, and wait for the operator.',
    ])
  })

  test('a refused /clear compacts instead, and says why', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'refused'
    await armedClear($)
    await settle($, () => seen.submits.length === 1)
    expect(fallbacks(seen)).toHaveLength(1)
    expect(fallbacks(seen)[0]).toMatch(/^compacting instead of clearing: the \/clear was refused: /)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: the /clear was refused: `)).toBe(true)
  })
})
