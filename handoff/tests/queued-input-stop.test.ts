// input queued at the crossing: ten turn ends lost to queued input stop the handoff.
import { describe, expect, test } from 'claude-code/testing'
import { NEXT, offElsewhere, session, arm, begin, end, HOLD, flush, settle, drain, IN_FLIGHT, refuse, refusals, use, stop, LONG_LIMIT } from './harness'
import { PEER, CONTINUATION, SECOND, lose } from './queued-input-shared'
describe('input queued at the crossing', () => {
  // the message that tells claude the handoff gave up.
  const STOP = 'so stop retrying: keep working without the handoff'

  test('ten turn ends in a row that lose to queued input stop the handoff, as ten failures do', { plugins: [IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    let winner = await lose($, seen)
    for (let i = 1; i < 10; i++) {
      await refuse($)
      await end($, winner)
      await flush($)
      winner = await begin($, `${PEER} ${i}`)
    }
    expect(refusals(seen)).toBe(10)
    expect(seen.logs.some(line => line.startsWith('handoff stopped'))).toBe(true)
    await end($, winner)
    await flush($)
    expect(refusals(seen)).toBe(10)
    expect(seen.compacts).toEqual([])
  })

  test('a re-arm in the turn that won keeps the count: ten turn ends in a row still stop the handoff', { plugins: [IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    let winner = await lose($, seen)
    for (let i = 1; i < 10; i++) {
      await arm($, { continuation_prompt: `${SECOND} ${i}` })
      await refuse($)
      await end($, winner)
      await flush($)
      winner = await begin($, `${PEER} ${i}`)
    }
    expect(refusals(seen)).toBe(10)
    expect(seen.logs.some(line => line.startsWith('handoff stopped'))).toBe(true)
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([])
  })

  test('the message to stop, at the tenth turn end lost, rides on the next tool result of the turn that won; nothing is queued', { plugins: [IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    let winner = await lose($, seen)
    for (let i = 1; i < 10; i++) {
      await refuse($)
      await end($, winner)
      await flush($)
      winner = await begin($, `${PEER} ${i}`)
    }
    expect(seen.logs.some(line => line.startsWith('handoff stopped'))).toBe(true)
    expect(seen.submits).toEqual([])
    expect(await use($)).toContain(STOP)
    expect(await use($)).not.toContain(STOP)
    await end($, winner)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test("the message to stop, when the turn that won makes no tool call, goes a few seconds after that turn's end, once", { plugins: [IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    let winner = await lose($, seen)
    for (let i = 1; i < 10; i++) {
      await refuse($)
      await end($, winner)
      await flush($)
      winner = await begin($, `${PEER} ${i}`)
    }
    // the message timer leaves a message held for a running turn alone.
    await seen.clock.advance(5_000)
    await flush($)
    expect(seen.submits).toEqual([])
    await end($, winner)
    await flush($)
    // not from the turn end: input the engine dequeued there may start a turn.
    expect(seen.submits).toEqual([])
    await seen.clock.advance(HOLD)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits.filter(text => text.includes(STOP))).toHaveLength(1)
    // the turn the message starts ends; the message is not held again.
    await end($, await begin($, seen.submits.find(text => text.includes(STOP)) ?? ''))
    await flush($)
    await drain(seen)
    expect(seen.submits.filter(text => text.includes(STOP))).toHaveLength(1)
  })

  test('the message to stop, when no turn starts after the tenth turn end lost, is sent a few seconds later', { plugins: [IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    let winner = await lose($, seen)
    for (let i = 1; i < 10; i++) {
      await refuse($)
      await end($, winner)
      await flush($)
      if (i < 9) winner = await begin($, `${PEER} ${i}`)
    }
    expect(seen.submits).toEqual([])
    await seen.clock.advance(5_000)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits.filter(text => text.includes(STOP))).toHaveLength(1)
    await drain(seen)
    expect(seen.submits.filter(text => text.includes(STOP))).toHaveLength(1)
  })

  // the tenth loss comes at the hold timer's crossing, with no turn end: only
  // the engine's answer that a turn is in flight says a turn is coming.
  test("the message to stop, at the tenth loss from the hold timer's crossing, waits for the turn that won: it rides on that turn's next tool result; nothing is queued", { plugins: [IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    let winner = await lose($, seen)
    for (let i = 1; i < 9; i++) {
      await refuse($)
      await end($, winner)
      await flush($)
      if (i < 8) winner = await begin($, `${PEER} ${i}`)
    }
    // nine losses, and no turn started after the ninth: the hold timer
    // crosses, and a turn in flight wins once more.
    expect(refusals(seen)).toBe(9)
    await refuse($)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.logs.some(line => line.startsWith('handoff stopped')))
    expect(refusals(seen)).toBe(10)
    expect(seen.submits).toEqual([])
    winner = await begin($, PEER)
    expect(await use($)).toContain(STOP)
    expect(await use($)).not.toContain(STOP)
    await end($, winner)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test("with auto-handoff off at the arming turn's end while input already started a turn, the message that it was cancelled rides on that turn's tool result", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const winner = await begin($, PEER)
    // another session of the project turned it off.
    offElsewhere(seen)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    expect(await use($)).toContain('Your handoff was cancelled')
    await end($, winner)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a turn that won and armed a new handoff makes the held message to stop moot: only the new continuation is sent', { plugins: [IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    let winner = await lose($, seen)
    for (let i = 1; i < 10; i++) {
      await refuse($)
      await end($, winner)
      await flush($)
      winner = await begin($, `${PEER} ${i}`)
    }
    // the turn that won calls only the handoff tool, which carries no notes.
    await arm($, { continuation_prompt: SECOND })
    await end($, winner)
    await flush($)
    // the message timer would send it a few seconds later.
    await seen.clock.advance(HOLD)
    await flush($)
    expect(seen.submits).toEqual([CONTINUATION.replace(NEXT, SECOND)])
    expect(seen.logs).toContain('the message to stop retrying was not sent: Claude armed a new handoff in the turn it waited for.')
  })
})
