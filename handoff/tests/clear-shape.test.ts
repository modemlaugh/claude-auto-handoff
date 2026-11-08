// which shape a handoff takes, and how a named shape lasts through a retry and a hold-over.
import { describe, expect, test } from 'claude-code/testing'
import { OWN, TOOL, NEXT, HEADER, OPERATOR, ROOT, TRANSCRIPT, IN_FLIGHT, HOLD, session, arm, begin, end, drain, flush, refuse, refusals, turnEnd, typed, handoffTurnText, use, enclosed } from './harness'
import { HELD } from './queued-input-shared'
import { start, engineClears, armedClear } from './clear-shared'
describe("claude's own handoffs", () => {
  test("a clear Claude starts on its own clears with no setting and no compaction", async ($, on) => {
    const seen = await session($, on, { files: { [TRANSCRIPT]: '' } })
    expect(seen.store.has(`setting:${ROOT}`)).toBe(false)
    expect(seen.store.has('default-setting')).toBe(false)
    const armed = await armedClear($)
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('When the turn ends, the session clears')
    expect(seen.ran).toEqual(['clear'])
    await engineClears($)
    expect(seen.ends).toEqual(['clear'])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).toContain(NEXT)
    expect(seen.compacts).toEqual([])
  })

  test("the operator's /handoff clears: named, or claude's pick", async ($, on) => {
    const seen = await session($, on, { files: { [TRANSCRIPT]: '' } })
    await typed($, OPERATOR, 'clear')
    await armedClear($)
    expect(seen.ran).toEqual(['clear'])
    await engineClears($)
    await typed($)
    await armedClear($)
    expect(seen.ran).toEqual(['clear', 'clear'])
    expect(seen.compacts).toEqual([])
  })
})
describe('the shape', () => {
  test('the tool takes a shape, clear or compact; any other value is refused', async ($, on) => {
    const seen = await start($, on)
    await begin($)
    expect((await arm($, { shape: 'fresh' })).deny).toContain('shape must be clear or compact')
    expect((await arm($, { shape: 7 })).deny).toContain('shape must be clear or compact')
    const clear = String((await arm($, { shape: 'clear' })).result)
    expect(clear).toContain('When the turn ends, the session clears')
    expect(clear).toContain('it compacts instead, with your retention hint')
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('the session compacts with your retention hint')
    const schema = seen.registered[0]?.inputSchema as { properties: Record<string, { enum?: string[] }>; required: string[] }
    expect(schema.properties.shape?.enum).toEqual(['clear', 'compact'])
  })

  test('a compact needs a retention hint; a clear arms without one', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    expect((await $.tool.call({ tool: TOOL, continuation_prompt: NEXT })).deny).toContain('retention_hint must be a non-empty string')
    expect((await $.tool.call({ tool: TOOL, shape: 'compact', continuation_prompt: NEXT })).deny).toContain('retention_hint')
    const clear = await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })
    expect(clear.deny).toBeUndefined()
    expect(String(clear.result)).toContain('it compacts instead, without a retention hint')
    // a hint given with a clear is still checked.
    expect((await arm($, { shape: 'clear', retention_hint: 'x'.repeat(4001) })).deny).toContain('the limit is 4000')
    await turnEnd($)
    await end($, turnId)
    expect(seen.ran).toEqual(['clear'])
  })

  test("/handoff clear and /handoff compact name the shape over claude's; a bare /handoff leaves it to claude", async ($, on) => {
    const seen = await start($, on)
    await typed($, OPERATOR, ' Clear ')
    let turnId = await begin($)
    const named = String((await arm($, { shape: 'compact' })).result)
    expect(named).toContain('The operator named the shape: clear.')
    // a re-arm in that turn keeps it.
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('the session clears')
    await turnEnd($)
    await end($, turnId)
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([])

    await engineClears($)
    await typed($, OPERATOR, 'compact')
    turnId = await begin($)
    expect(String((await arm($, { shape: 'clear' })).result)).toContain('The operator named the shape: compact.')
    await turnEnd($)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.ran).toEqual(['clear'])

    await typed($)
    turnId = await begin($)
    expect(String((await arm($, { shape: 'clear' })).result)).not.toContain('The operator named')
    await turnEnd($)
    await end($, turnId)
    expect(seen.ran).toEqual(['clear', 'clear'])
  })

  test("a compact the operator named needs the hint, and the refusal says the operator named it", async ($, on) => {
    await start($, on)
    await typed($, OPERATOR, 'compact')
    await begin($)
    expect((await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })).deny).toBe(
      'retention_hint must be a non-empty string. The operator named the shape: compact, which needs one.',
    )
    expect((await $.tool.call({ tool: TOOL, continuation_prompt: NEXT })).deny).toContain('which needs one')
    expect((await $.tool.call({ tool: TOOL, shape: 'compact', continuation_prompt: NEXT })).deny).toBe('retention_hint must be a non-empty string.')
  })
})

describe('the named shape across a retry and a hold-over', () => {
  test("the retry of the operator's failed /handoff clear keeps the named shape", async ($, on) => {
    const seen = await start($, on, { compact: 'skip' })
    await typed($, OPERATOR, 'clear')
    const turnId = await begin($)
    await arm($)
    // no Stop input: the clear compacts instead, and the compaction is vetoed.
    await end($, turnId)
    // the retry goes a few seconds after the turn end, once no turn runs.
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    const asked = seen.submits.find(text => text.startsWith('The handoff failed')) ?? ''
    expect(asked.endsWith('Keep the shape: clear. (Failure 1 of at most 10 in a row.)')).toBe(true)
    seen.compact = 'compacted'
    await begin($, asked)
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('The operator named the shape: clear.')
  })

  test('a handoff held for the turn that won keeps the named shape at a re-arm', { plugins: [IN_FLIGHT] }, async ($, on) => {
    await start($, on)
    await typed($, OPERATOR, 'clear')
    const turnId = await begin($)
    await arm($)
    await refuse($)
    await end($, turnId)
    await begin($, 'the input that came in first')
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('The operator named the shape: clear.')
  })

  // a clear held over for the turn that won compacts at that turn's end, so
  // the exchange of that turn stays in the next context. a re-arm there
  // replaces the prompts and keeps that.
  test("off, the operator's held clear, re-armed in the turn another input started, compacts at that turn's end", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await start($, on, { off: true })
    await typed($, OPERATOR, 'clear')
    const first = await begin($, handoffTurnText('clear'))
    expect((await arm($)).deny).toBeUndefined()
    await refuse($)
    // no Stop input at this turn end: the clear compacts instead, and that
    // compaction is refused as in flight, so the handoff is held over.
    await end($, first)
    await flush($)
    expect(refusals(seen)).toBe(1)
    const winner = await begin($, 'a message from another session')
    const rearmed = await arm($, { continuation_prompt: 'continue with module gamma' })
    expect(rearmed.deny).toBeUndefined()
    expect(String(rearmed.result)).toContain('The operator named the shape: clear.')
    await turnEnd($)
    await end($, winner)
    await flush($)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: the mod saw no Stop input at this turn end. `)).toBe(true)
    expect(seen.submits[0]?.endsWith(enclosed('continue with module gamma'))).toBe(true)
    // nothing more follows from a timer.
    await drain(seen)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
  })

  test("claude's own clear, held for the turn that won and re-armed there, compacts at that turn's end", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await start($, on)
    const first = await begin($)
    expect((await arm($, { shape: 'clear' })).deny).toBeUndefined()
    await refuse($)
    await end($, first)
    await flush($)
    expect(refusals(seen)).toBe(1)
    const winner = await begin($, 'a message from another session')
    expect(await use($)).toContain(HELD)
    const rearmed = await arm($, { shape: 'clear', continuation_prompt: 'continue with module gamma' })
    expect(rearmed.deny).toBeUndefined()
    expect(await use($)).not.toContain(HELD)
    await turnEnd($)
    await end($, winner)
    await flush($)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: the mod saw no Stop input at this turn end. `)).toBe(true)
    expect(seen.submits[0]?.endsWith(enclosed('continue with module gamma'))).toBe(true)
    // nothing more follows from a timer.
    await drain(seen)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
  })

  // the operator's /handoff that starts the turn that won is a handoff of its
  // own, not a re-arm of the held one: its named shape decides, as for any
  // /handoff, and a clear clears.
  test("the operator's /handoff clear that starts the turn that won is its own handoff: it clears", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await start($, on)
    await typed($, OPERATOR, 'compact')
    const first = await begin($, handoffTurnText('compact'))
    expect((await arm($)).deny).toBeUndefined()
    await refuse($)
    await turnEnd($)
    await end($, first)
    await flush($)
    expect(refusals(seen)).toBe(1)
    await typed($, OPERATOR, 'clear')
    const winner = await begin($, handoffTurnText('clear'))
    expect((await arm($, { continuation_prompt: 'continue with module gamma' })).deny).toBeUndefined()
    await turnEnd($)
    await end($, winner)
    await flush($)
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([])
  })

  // a re-arm in the turn that won takes its own shape: a clear compacts, and
  // says why; a compact says nothing of a clear.
  test("claude's held compact, re-armed as a clear in the turn that won, compacts and says why", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await start($, on)
    const first = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    await refuse($)
    await turnEnd($)
    await end($, first)
    await flush($)
    expect(refusals(seen)).toBe(1)
    const winner = await begin($, 'a message from another session')
    expect((await arm($, { shape: 'clear', continuation_prompt: 'continue with module gamma' })).deny).toBeUndefined()
    await turnEnd($)
    await end($, winner)
    await flush($)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(
      seen.submits[0]?.startsWith(
        `${HEADER} It was armed as a clear, and the mod compacted instead: input that came in as a turn ended started a turn first, and a clear would wipe that turn's exchange. `,
      ),
    ).toBe(true)
  })

  test("claude's held clear, re-armed as a compact in the turn that won, compacts with no word of a clear", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await start($, on)
    const first = await begin($)
    expect((await arm($, { shape: 'clear' })).deny).toBeUndefined()
    await refuse($)
    await end($, first)
    await flush($)
    expect(refusals(seen)).toBe(1)
    const winner = await begin($, 'a message from another session')
    expect((await arm($, { continuation_prompt: 'continue with module gamma' })).deny).toBeUndefined()
    await turnEnd($)
    await end($, winner)
    await flush($)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).not.toContain('It was armed as a clear')
  })
})
