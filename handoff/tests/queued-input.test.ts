import { describe, expect, test } from 'claude-code/testing'
import { OWN, HINT, NEXT, GOAL, SET_ASIDE, TRANSCRIPT, goalRow, offElsewhere, session, arm, begin, end, flush, settle, retries, drain, IN_FLIGHT, refuse, refusals, use, stop, typed, command } from './harness'
import { PEER, HELD, CONTINUATION, SECOND, lose } from './queued-input-shared'
// input queued as the arming turn ends is dequeued at that real turn
// end, ahead of the crossing's compaction, and starts a turn ("a turn is in
// flight"). under /goal, a message the mod queued while a turn ran waited for
// exactly the next arming turn's end and broke it, and each failure's retry
// message broke the next attempt.
describe('input queued at the crossing', () => {

  test('input that starts a turn as the arming turn ends: no retry message, and the handoff crosses at the end of that turn', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    const winner = await lose($, seen)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.startsWith('handoff failed'))).toBe(false)
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([CONTINUATION])
    await drain(seen)
    expect(retries(seen)).toEqual([])
    expect(seen.submits).toEqual([CONTINUATION])
  })

  // the turn that won has answered its request when the mod compacts, so the
  // conversation ends on that answer. told only the hint, a haiku summarizer
  // answered the request again in place of the summary.
  test("a held-over crossing's compaction tells the summarizer that the conversation's last request is not for it, then gives the hint", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    const winner = await lose($, seen)
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([
      `The conversation's last request was for the session, not for you: do not answer it. Write the summary.\n\n${HINT}`,
    ])
  })

  test('the turn that won is told on its first tool result that the handoff waits for its end, once', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await lose($, seen)
    expect(await use($)).toContain(HELD)
    expect(await use($)).not.toContain(HELD)
  })

  test('two tool results at once in the turn that won: the held note goes on one', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await lose($, seen)
    expect((await Promise.all([use($), use($)])).filter(text => text.includes(HELD))).toHaveLength(1)
  })

  test("a turn that starts before the arming turn's end is heard keeps its id: it can arm, and the held handoff crosses at its end", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    // the queued input's turn starts before the mod's turn-end hook runs.
    const winner = await begin($, PEER)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    expect(retries(seen)).toEqual([])
    // the running turn is still known: a re-arm in it replaces the held handoff.
    const rearmed = await arm($, { continuation_prompt: SECOND })
    expect(rearmed.deny).toBeUndefined()
    expect(rearmed.result).toContain('Re-armed')
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([CONTINUATION.replace(NEXT, SECOND)])
    await drain(seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([CONTINUATION.replace(NEXT, SECOND)])
  })

  // the note tells claude to call the tool again after more work. with
  // auto-handoff off, that re-arm was judged as claude's own and denied, and
  // the held handoff crossed with the old prompts.
  test("off, the operator's handoff held for the turn that won takes the re-arm its note asks for, and crosses with it", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on, { off: true })
    await typed($)
    const winner = await lose($, seen)
    expect(await use($)).toContain(HELD)
    const rearmed = await arm($, { continuation_prompt: SECOND })
    expect(rearmed.deny).toBeUndefined()
    expect(rearmed.result).toContain('Re-armed')
    expect((await command($, 'status')).text).toContain('the operator asked for it')
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([CONTINUATION.replace(NEXT, SECOND)])
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION.replace(NEXT, SECOND)])
  })

  // the other bound: only a handoff bound to this turn lends the operator's
  // standing. off, a turn that starts before the operator's arming turn's end
  // is heard does not hold that handoff yet, so a re-arm there is claude's
  // and denied; the operator's handoff is then held for that turn and
  // crosses at its end.
  test("off, a re-arm in a turn that starts before the operator's arming turn's end is heard is claude's; the operator's handoff crosses at that turn's end", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on, { off: true })
    await refuse($)
    await typed($)
    const turnId = await begin($)
    await arm($)
    const winner = await begin($, PEER)
    expect((await arm($, { continuation_prompt: SECOND })).deny).toContain('Auto-handoff is off')
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([CONTINUATION])
  })

  // the bound of that: claude's own held handoff stays claude's. with
  // auto-handoff found off in the turn that won (another session of the
  // project turned it off, so the held handoff is still there), a re-arm is
  // denied and nothing crosses.
  test("claude's own handoff held for the turn that won stays claude's: found off there, a re-arm is denied", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    const winner = await lose($, seen)
    offElsewhere(seen)
    expect((await command($, 'status')).text).toContain('A handoff is armed')
    expect((await arm($, { continuation_prompt: SECOND })).deny).toContain('Auto-handoff is off')
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([])
  })

  test('when no turn starts after the failure, the handoff crosses on its own a few seconds later', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    expect(seen.compacts).toEqual([])
    await seen.clock.advance(5_000)
    await settle($, () => seen.submits.length > 0)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([CONTINUATION])
    expect(retries(seen)).toEqual([])
    await drain(seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([CONTINUATION])
  })

  test("under /goal, the end of the turn that won sets the goal's check aside, so the handoff crosses there", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    seen.files.set(TRANSCRIPT, goalRow('set', 'a.txt and b.txt exist in this folder'))
    const winner = await lose($, seen)
    const ended = await stop($)
    expect(ended.block).toBeUndefined()
    expect(seen.logs).toContain(SET_ASIDE)
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
  })
})
