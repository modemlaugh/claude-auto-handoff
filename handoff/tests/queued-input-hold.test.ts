// input queued at the crossing: the hold timer and held messages.
import { describe, expect, test } from 'claude-code/testing'
import { OWN, NEXT, ROOT, SESSION_ID, offElsewhere, session, arm, begin, end, attempt, flush, OPERATOR, prompt, settle, retries, drain, SUBAGENT, QUEUE, IN_FLIGHT, refuse, refusals, release, use, subagentBegins, LONG_LIMIT } from './harness'
import { PEER, HELD, CONTINUATION, SECOND, lose } from './queued-input-shared'
describe('input queued at the crossing', () => {

  test('a message held when the session ends is never given in the conversation that follows', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await begin($, PEER)
    offElsewhere(seen)
    await end($, turnId)
    await flush($)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await begin($, 'the next conversation')
    expect(await use($)).not.toContain('Your handoff was cancelled')
    await seen.clock.advance(5_000)
    await flush($)
    expect(seen.submits).toEqual([])
  })

  test('a held message whose turn ends after input already started another turn waits for that turn', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const winner = await begin($, PEER)
    offElsewhere(seen)
    await end($, turnId)
    await flush($)
    // input queued as the turn that won ends starts the next turn first.
    const later = await begin($, `${PEER} 2`)
    await end($, winner)
    await flush($)
    expect(seen.submits).toEqual([])
    expect(await use($)).toContain('Your handoff was cancelled')
    await end($, later)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test("a subagent's tool result takes none of the notes; the main thread's next does", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await lose($, seen)
    const sub = await $.tool.call({ tool: 'Read', file_path: '/projects/demo/README.md', ...SUBAGENT })
    expect(sub.context?.join('\n') ?? '').not.toContain(HELD)
    expect(await use($)).toContain(HELD)
  })

  test('the hold timer leaves a handoff held for a turn that started alone', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    const winner = await lose($, seen)
    await seen.clock.advance(5_000)
    await flush($)
    expect(seen.compacts).toEqual([])
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
  })

  test("a subagent's turn that starts first does not take the held handoff; the main turn that won does", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    await subagentBegins($)
    const winner = await begin($, PEER)
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
  })

  test("with auto-handoff found off when the hold timer fires, claude's own handoff is cancelled", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    // another session of the project turned it off.
    offElsewhere(seen)
    await seen.clock.advance(5_000)
    await settle($, () => seen.submits.length > 0)
    expect(seen.compacts).toEqual([])
    expect(seen.submits.some(text => text.startsWith('Your handoff was cancelled'))).toBe(true)
  })

  test('a hold timer waiting when the session ends never fires in the conversation that follows', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await seen.clock.advance(5_000)
    await flush($)
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([])
  })

  // the hold timer's crossing sends from a timer, so it holds the record
  // before its submit; once the session's end took the record away, there is
  // nothing to hold, and the transcript already has the continuation.
  test("the session ends while the hold timer's crossing compacts: no copy is sent, and its line says the continuation is owed no more", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    seen.during = async () => {
      await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    }
    await seen.clock.advance(5_000)
    await settle($, () => seen.logs.some(line => line.startsWith('compacted ')))
    expect(seen.compacts).toEqual([OWN])
    expect(seen.logs.filter(line => line.startsWith('compacted '))).toEqual(['compacted 700000 → 90000 tokens; the continuation is owed no more, so it is not sent.'])
    expect(seen.logs).toContain('the session ended (prompt_input_exit) before the continuation prompt reached Claude.')
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a retry still waiting is settled when the handoff is held for the turn that won', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    // the second retry waits 30 s; claude arms again on its own before it,
    // and that turn end loses to queued input.
    seen.compact = 'compacted'
    await refuse($)
    const again = await begin($, 'other work')
    await arm($)
    await end($, again)
    await flush($)
    const winner = await begin($, PEER)
    await seen.clock.advance(30_000)
    await flush($)
    expect(await use($)).not.toContain('Try the handoff again')
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN, OWN])
  })

  test('a turn that got the retry note and ends without calling the tool counts as a failure, and is retried', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    expect(await use($)).toContain('Try the handoff again')
    await end($, busy)
    await flush($)
    expect(seen.logs.some(line => line.startsWith('handoff failed: the retry turn ended without calling the handoff tool') && line.includes('(3 of 10)'))).toBe(true)
  })

  test('a continuation from an earlier crossing never enters', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    await end($, first)
    await flush($)
    // the operator's prompt carries the first continuation; its turn arms a
    // second handoff, which crosses too.
    await prompt($, OPERATOR, 'back at the keyboard')
    const second = await begin($, 'back at the keyboard')
    await arm($, { continuation_prompt: SECOND })
    await end($, second)
    await flush($)
    await release($)
    await flush($)
    expect(seen.submits).toEqual([CONTINUATION.replace(NEXT, SECOND)])
  })

  test("a continuation from an earlier crossing, released after the next handoff's turn end lost, never enters; the timer's crossing sends only the new one", { plugins: [QUEUE, IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    await end($, first)
    await flush($)
    // the operator's prompt carries the first continuation, whose copy waits in
    // the queue; its turn arms a second handoff, and that turn end loses to
    // input that never starts a turn.
    await prompt($, OPERATOR, 'back at the keyboard')
    const second = await begin($, 'back at the keyboard')
    await arm($, { continuation_prompt: SECOND })
    await refuse($)
    await end($, second)
    await flush($)
    expect(refusals(seen)).toBe(1)
    // nothing is owed now, and the first copy comes out of the queue.
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
    await seen.clock.advance(5_000)
    await settle($, () => seen.compacts.length > 1)
    await release($)
    await flush($)
    expect(seen.compacts).toEqual([OWN, OWN])
    expect(seen.submits).toEqual([CONTINUATION.replace(NEXT, SECOND)])
  })
})
