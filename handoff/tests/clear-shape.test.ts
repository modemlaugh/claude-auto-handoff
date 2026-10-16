// which shape a handoff takes, and how a named shape lasts through a retry and a hold-over.
import { describe, expect, test } from 'claude-code/testing'
import { OWN, TOOL, NEXT, OPERATOR, IN_FLIGHT, HOLD, session, arm, begin, end, flush, refuse, turnEnd, typed } from './harness'
import { CLEARED_ID, start, engineClears } from './clear-shared'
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
})
