// who asked for a handoff, as the handoff tool and the request counter read
// it: whether the turn is the operator's or claude's, the shape the operator
// named, whether the idle request started it, and whether it is the
// /handoff's own turn. the behavior tests elsewhere pin each part on its own;
// these pin what they leave open: which named shape wins when a turn holds
// more than one, which turns count as handoff prep from their first request,
// the order of the turn start's state calls, and that nothing waiting counts
// while no turn is known.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { ARM_CALL, HOLD, IN_FLIGHT, OPERATOR, arm, begin, end, flush, handoffTurnText, refuse, request, retries, session, settle, typed, use } from './harness'
import { counts, stored } from './calibrate-shared'
import { start } from './clear-shared'
import { asks, idleCompact, idleSession } from './idle-shared'

// the handoff tool's refusal when the mod has not seen the running turn start.
const NO_TURN =
  'The auto-handoff plugin has not seen this turn start (it may have just loaded), so it cannot arm now. ' +
  'Keep working, and call the tool again in a later turn.'

// a call that asks for a clear and gives no retention hint: it is refused
// for the missing hint only when the turn's named shape or the idle request
// makes it a compact.
const BARE_CLEAR = { shape: 'clear', retention_hint: undefined }

describe('the shape the operator named, in a turn that holds more than one', () => {
  // the operator's /handoff clear is held over at its turn end; the input
  // that starts the next turn is the operator's /handoff compact, so that
  // turn holds both. the /handoff's own shape comes first.
  test("the /handoff's own turn that also holds the operator's handoff held over to it takes the /handoff's shape at a re-arm", { plugins: [IN_FLIGHT] }, async ($, on) => {
    await start($, on)
    await typed($, OPERATOR, 'clear')
    const first = await begin($, handoffTurnText('clear'))
    await arm($)
    await refuse($)
    await end($, first)
    await typed($, OPERATOR, 'compact')
    await begin($, handoffTurnText('compact'))
    const armed = await arm($, { shape: 'clear' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('Re-armed')
    expect(String(armed.result)).toContain('The operator named the shape: compact.')
  })

  // the operator's /handoff clear failed; its retry comes due while the
  // operator's /handoff compact's own turn runs, and rides on that turn's
  // tool result, so that turn holds both. the /handoff's own shape comes
  // first.
  test("the /handoff's own turn on which the retry of the operator's failed /handoff rides takes the /handoff's shape", async ($, on) => {
    const seen = await start($, on, { compact: 'skip' })
    await typed($, OPERATOR, 'clear')
    const first = await begin($, handoffTurnText('clear'))
    await arm($)
    await end($, first)
    await flush($)
    await typed($, OPERATOR, 'compact')
    await begin($, handoffTurnText('compact'))
    await seen.clock.advance(HOLD)
    expect(await use($)).toContain('Keep the shape: clear.')
    seen.compact = 'compacted'
    const armed = await arm($, { shape: 'clear' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: compact.')
  })
})

// the /handoff's own turn takes its handoff step with the prompt, so it is
// prep from its first request. a turn that holds the operator's permission
// another way (the retry's turn, the turn that won a turn end) is asked by a
// message or a note to call the handoff tool, and that call marks the prep.
describe('handoff prep from the first request', () => {
  test("the turn of the retry of the operator's failed /handoff is prep from its handoff step, not from its first request", async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await typed($)
    const first = await begin($, handoffTurnText())
    await arm($)
    await end($, first)
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    const asked = retries(seen)[0] ?? ''
    expect(asked).not.toBe('')
    seen.compact = 'compacted'
    const its = await begin($, asked)
    await request($, seen, its, 300_000, { write: 5_000, output: 2_000 })
    await request($, seen, its, 310_000, { write: 1_000, output: 1_000, tools: [ARM_CALL] })
    expect((await arm($)).deny).toBeUndefined()
    await end($, its)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual(counts(10, 1_000, 310_000 - 10 - 1_000, 1_000))
  })

  test("the turn that won a turn end, holding the operator's handoff, is prep from its handoff step, not from its first request", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await typed($)
    const first = await begin($, handoffTurnText())
    await arm($)
    await refuse($)
    await end($, first)
    const won = await begin($, 'the input that came in first')
    await request($, seen, won, 300_000, { write: 5_000, output: 2_000 })
    await request($, seen, won, 310_000, { write: 1_000, output: 1_000, tools: [ARM_CALL] })
    expect((await arm($)).deny).toBeUndefined()
    await end($, won)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual(counts(10, 1_000, 310_000 - 10 - 1_000, 1_000))
  })

  test("the /handoff's own turn that also holds the operator's handoff held over to it is prep from its first request", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await typed($)
    const first = await begin($, handoffTurnText())
    await arm($)
    await refuse($)
    await end($, first)
    await typed($)
    const its = await begin($, handoffTurnText())
    await request($, seen, its, 300_000, { write: 5_000, output: 2_000 })
    await request($, seen, its, 310_000, { write: 1_000, output: 1_000, tools: [ARM_CALL] })
    expect((await arm($)).deny).toBeUndefined()
    await end($, its)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual(counts(20, 3_000, 300_000 - 10 - 5_000 + 310_000 - 10 - 1_000, 6_000))
  })
})

// the mod's state calls at each main turn start, as the list shows them: a
// read by its key; a write by its key and the turn it binds (`the turn`:
// the one starting), or null. the hooks are the test's own, beneath every
// plugin, so they are registered before the session starts.
function turnStarts(on: On) {
  const calls: string[] = []
  let turnId = ''
  const shown = (value: unknown): string => {
    const id = typeof value === 'object' && value !== null ? (value as { turnId?: unknown }).turnId : value
    return id === turnId ? 'the turn' : String(id)
  }
  on('state.get', { plugin: 'auto-handoff' }, async (_$, e, next) => {
    calls.push(`get ${e.key}`)
    return next(e)
  })
  on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => {
    calls.push(`set ${e.key} ${shown(e.value)}`)
    return next(e)
  })
  // a main turn starts with `text`: the calls its start made.
  return async ($: Engine, text: string): Promise<string[]> => {
    turnId = `turn-${Math.random()}`
    const at = calls.length
    await $.turn.start({ text, turnId })
    return calls.slice(at)
  }
}

// a main turn's start writes the turn first, so each read after it sees the
// turn, then reads, in a fixed order, the handoff held over for the turn
// that wins, the /handoff's grant, the retry, the continuation and the idle
// request, and binds or ends each only when it waits for this turn. each
// case makes what waits through the mod's own hooks, in an order the
// engine gives: no one turn start can hold all of them (a hold-over clears
// the retry, and drops the continuation its crossing owed). together they
// pin every read, their order, and every write but the idle request's
// binding to its own turn, which the idle tests pin.
describe("the turn start's state calls", () => {
  test("the operator's /handoff that starts the turn that won a turn end binds the handoff held over to it, then its own grant", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const started = turnStarts(on)
    await session($, on)
    await typed($)
    const first = await begin($, handoffTurnText())
    await arm($)
    await refuse($)
    await end($, first)
    await typed($)
    expect(await started($, handoffTurnText())).toEqual([
      'set turn the turn',
      'get pending',
      'set pending the turn',
      'get grant',
      'set grant the turn',
      'get retry',
      'get owed',
      'get idle',
    ])
  })

  test("the turn the retry message starts binds the retry", async ($, on) => {
    const started = turnStarts(on)
    const seen = await session($, on, { compact: 'skip' })
    await typed($)
    const first = await begin($, handoffTurnText())
    await arm($)
    await end($, first)
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    const asked = retries(seen)[0] ?? ''
    expect(asked).not.toBe('')
    expect(await started($, asked)).toEqual([
      'set turn the turn',
      'get pending',
      'get grant',
      'get retry',
      'set retry the turn',
      'get owed',
      'get idle',
    ])
  })

  test('the turn the continuation sent again from a timer starts ends what is owed', async ($, on) => {
    const started = turnStarts(on)
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, first)
    await settle($, () => seen.drops.length >= 2)
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length > 0)
    expect(await started($, seen.submits[0] ?? '')).toEqual([
      'set turn the turn',
      'get pending',
      'get grant',
      'get retry',
      'get owed',
      'set owed null',
      'get idle',
    ])
  })

  test("the operator's /handoff, back while the idle request waits, binds its grant and ends the idle stretch", async ($, on) => {
    const started = turnStarts(on)
    const seen = await idleSession($, on)
    expect((await idleCompact($)).skip).toBeDefined()
    await settle($, () => asks(seen).length === 1)
    await typed($)
    expect(await started($, handoffTurnText())).toEqual([
      'set turn the turn',
      'get pending',
      'get grant',
      'set grant the turn',
      'get retry',
      'get owed',
      'get idle',
      'set idle null',
    ])
  })
})

// with no turn known, no binding that waits for a turn counts: not the
// /handoff's grant, not a handoff held over, not the idle request, not a
// retry. the call is refused because the turn is not known, before any check
// that a named shape or the idle request would change (a clear with no hint
// passes those checks only while neither applies).
describe('no turn known', () => {
  test("off, with a /handoff's grant marked and waiting, a call is refused because the turn is not known", async ($, on) => {
    await session($, on, { off: true })
    await end($, await begin($, 'the work'))
    await typed($, OPERATOR, 'compact')
    expect((await arm($, BARE_CLEAR)).deny).toBe(NO_TURN)
  })

  test("off, with the operator's handoff held over and bound to no turn yet, a call is refused because the turn is not known", { plugins: [IN_FLIGHT] }, async ($, on) => {
    await session($, on, { off: true })
    await typed($, OPERATOR, 'compact')
    const first = await begin($, handoffTurnText('compact'))
    await arm($)
    await refuse($)
    await end($, first)
    expect((await arm($, BARE_CLEAR)).deny).toBe(NO_TURN)
  })

  test("off, with the retry of the operator's failed /handoff waiting for its turn, a call is refused because the turn is not known", async ($, on) => {
    await session($, on, { off: true, compact: 'skip' })
    await typed($, OPERATOR, 'compact')
    const first = await begin($, handoffTurnText('compact'))
    await arm($)
    await end($, first)
    await flush($)
    expect((await arm($, BARE_CLEAR)).deny).toBe(NO_TURN)
  })

  test('with the idle request sent and its turn not started, a call is refused because the turn is not known', async ($, on) => {
    const seen = await idleSession($, on)
    expect((await idleCompact($)).skip).toBeDefined()
    await settle($, () => asks(seen).length === 1)
    expect((await arm($, BARE_CLEAR)).deny).toBe(NO_TURN)
  })
})
