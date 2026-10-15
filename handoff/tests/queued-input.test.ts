import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { isInFlight } from '../hooks/register'
import type { Seen } from './harness'
import {
  OWN, HINT, NEXT, HEADER, ROOT, SETTING, SESSION_ID, GOAL, SET_ASIDE, settingText, session, arm, begin, end, attempt, HOLD,
  flush, OPERATOR, prompt, settle, retries, drain, SUBAGENT, ESC_NEXT, QUEUE, IN_FLIGHT, refuse, refusals, release,
  escNext, use, stop, typed, command
} from './harness'

// input queued as the arming turn ends is dequeued at that real turn
// end, ahead of the crossing's compaction, and starts a turn ("a turn is in
// flight"). under /goal, a message the mod queued while a turn ran waited for
// exactly the next arming turn's end and broke it, and each failure's retry
// message broke the next attempt.
describe('input queued at the crossing', () => {
  const PEER = 'a message from another session'
  const HELD = 'waits for the end of this turn'
  const CONTINUATION = `${HEADER} What follows is the continuation prompt you wrote for yourself before the compaction:\n\n${NEXT}`
  const SECOND = 'continue with module gamma'
  // the message that tells claude the handoff gave up.
  const STOP = 'so stop retrying: keep working without the handoff'

  // the arming turn ends, and its compaction is refused as in flight: input
  // queued as it ended started a turn first. that turn begins after the
  // refusal here; its id comes back.
  async function lose($: Engine, seen: Seen): Promise<string> {
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    return begin($, PEER)
  }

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
    seen.files.set(SETTING, settingText(false))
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
    const winner = await lose($, seen)
    const ended = await stop($)
    expect(ended.block).toBeUndefined()
    expect(seen.logs).toContain(SET_ASIDE)
    await end($, winner)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
  })

  test('ten turn ends in a row that lose to queued input stop the handoff, as ten failures do', { plugins: [IN_FLIGHT] }, async ($, on) => {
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

  test('a re-arm in the turn that won keeps the count: ten turn ends in a row still stop the handoff', { plugins: [IN_FLIGHT] }, async ($, on) => {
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

  test('the message to stop, at the tenth turn end lost, rides on the next tool result of the turn that won; nothing is queued', { plugins: [IN_FLIGHT] }, async ($, on) => {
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

  test("the message to stop, when the turn that won makes no tool call, goes a few seconds after that turn's end, once", { plugins: [IN_FLIGHT] }, async ($, on) => {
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

  test('the message to stop, when no turn starts after the tenth turn end lost, is sent a few seconds later', { plugins: [IN_FLIGHT] }, async ($, on) => {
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

  test("with auto-handoff off at the arming turn's end while input already started a turn, the message that it was cancelled rides on that turn's tool result", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const winner = await begin($, PEER)
    // another session of the project turned it off.
    seen.files.set(SETTING, settingText(false))
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    expect(await use($)).toContain('Your handoff was cancelled')
    await end($, winner)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a turn that won and armed a new handoff makes the held message to stop moot: only the new continuation is sent', { plugins: [IN_FLIGHT] }, async ($, on) => {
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

  test('a message held when the session ends is never given in the conversation that follows', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await begin($, PEER)
    seen.files.set(SETTING, settingText(false))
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
    seen.files.set(SETTING, settingText(false))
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

  test("with auto-handoff found off when the hold timer fires, claude's own handoff is cancelled", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    // another session of the project turned it off.
    seen.files.set(SETTING, settingText(false))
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
    // a notification's row carries the first continuation; its turn arms a
    // second handoff, which crosses too.
    await prompt($, { kind: 'task-notification' }, '<task-notification>done</task-notification>')
    const second = await begin($, '<task-notification>done</task-notification>')
    await arm($, { continuation_prompt: SECOND })
    await end($, second)
    await flush($)
    await release($)
    await flush($)
    expect(seen.submits).toEqual([CONTINUATION.replace(NEXT, SECOND)])
  })

  test("a continuation from an earlier crossing, released after the next handoff's turn end lost, never enters; the timer's crossing sends only the new one", { plugins: [QUEUE, IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    await end($, first)
    await flush($)
    // a notification's row carries the first continuation, whose copy waits in
    // the queue; its turn arms a second handoff, and that turn end loses to
    // input that never starts a turn.
    await prompt($, { kind: 'task-notification' }, '<task-notification>done</task-notification>')
    const second = await begin($, '<task-notification>done</task-notification>')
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

  // a prompt the engine dequeues as the crossing's compaction ends: the mod's
  // prompt hook begins, and the slow hooks beneath it hold the prompt past the
  // turn end's check, until the test opens its gate (live order, in a
  // probe: hook 35.582, check 35.590, row 36.048).
  function onItsWay($: Engine, seen: Seen, text: string): () => void {
    let open = () => {}
    seen.gates.set(text, new Promise<void>(resolve => (open = resolve)))
    const before = seen.afterCompact
    seen.afterCompact = async () => {
      await before?.()
      void prompt($, OPERATOR, text)
    }
    return () => open()
  }

  // a prompt the engine dequeued as a turn ends, which will start the next
  // turn: the mod's prompt hook began, and the slow hooks beneath hold it until
  // the test opens its gate. its turn.start comes after the gate.
  function onItsWayNow($: Engine, seen: Seen, text: string): () => void {
    let open = () => {}
    seen.gates.set(text, new Promise<void>(resolve => (open = resolve)))
    void prompt($, OPERATOR, text)
    return () => open()
  }

  const TYPED = 'Reply with the single word TYPED.'
  const TYPED_DROPPED = 'DROP: a prompt a hook beneath refuses'

  test('a prompt whose slow hooks still run as the crossing ends carries the continuation in its row; no copy is sent', async ($, on) => {
    const seen = await session($, on)
    const open = onItsWay($, seen, TYPED)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await settle($, () => seen.rows.some(row => row.startsWith(TYPED)))
    expect(seen.rows.find(row => row.startsWith(TYPED))).toContain(NEXT)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('dropped'))).toBe(false)
  })

  test('when the prompt on its way does not enter, the continuation goes on its own, once', async ($, on) => {
    const seen = await session($, on)
    const open = onItsWay($, seen, TYPED_DROPPED)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await flush($)
    // it goes from a timer: the engine refuses a submit from a prompt hook.
    await seen.clock.advance(1)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits).toEqual([CONTINUATION])
    expect(seen.logs.some(line => line.startsWith('the continuation failed'))).toBe(false)
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION])
  })

  test('of two prompts on their way, the one that enters carries the continuation; the other, refused first, sends nothing, and no line says the continuation goes on its own', async ($, on) => {
    const seen = await session($, on)
    const openTyped = onItsWay($, seen, TYPED)
    const openDropped = onItsWay($, seen, TYPED_DROPPED)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    // the refused one is through while the other is still on its way.
    openDropped()
    await flush($)
    await seen.clock.advance(1)
    await flush($)
    expect(seen.submits).toEqual([])
    openTyped()
    await settle($, () => seen.rows.some(row => row.startsWith(TYPED)))
    expect(seen.rows.find(row => row.startsWith(TYPED))).toContain(NEXT)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('did not enter'))).toBe(false)
  })

  test('of two prompts on their way, the one that enters first carries the continuation; the other, refused after, sends nothing', async ($, on) => {
    const seen = await session($, on)
    const openTyped = onItsWay($, seen, TYPED)
    const openDropped = onItsWay($, seen, TYPED_DROPPED)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    openTyped()
    await settle($, () => seen.rows.some(row => row.startsWith(TYPED)))
    openDropped()
    await flush($)
    await seen.clock.advance(1)
    await drain(seen)
    expect(seen.rows.find(row => row.startsWith(TYPED))).toContain(NEXT)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('did not enter'))).toBe(false)
  })

  test("the engine's word that a turn is in flight is known, from the call's rejection or a skip", () => {
    expect(isInFlight(new Error('auto-handoff: $.session.compact: a turn is in flight'))).toBe(true)
    expect(isInFlight('a turn is in flight')).toBe(true)
    // the same refusal in an earlier Claude Code's words: live on 2026-10-05,
    // a prompt queued as the arming turn ended (a live test run).
    expect(isInFlight(new Error('auto-handoff: $.session.compact: a turn is running (turn-1); the conversation compacts between turns'))).toBe(true)
    expect(isInFlight(new Error('compaction cancelled'))).toBe(false)
    expect(isInFlight(new Error('the compaction failed in the test'))).toBe(false)
  })

  test('the line for input that carried the continuation reads as routine', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    await prompt($, { kind: 'task-notification' }, '<task-notification>done</task-notification>')
    // the mod's own lines: the queue above it logs its own.
    const mine = () => seen.logs.filter(line => !line.startsWith('queue:'))
    expect(mine().some(line => line.startsWith('the continuation came with the first input after the handoff'))).toBe(true)
    expect(mine().some(line => line.includes('dropped'))).toBe(false)
    await release($)
    await flush($)
    // the spare copy goes without a line of the mod's own, and its reason reads as routine.
    expect(mine().some(line => line.includes('dropped') || line.includes('spare'))).toBe(false)
    expect(seen.logs).toContain(
      'queue: the continuation did not enter: auto-handoff removed a spare copy of the continuation; the continuation was delivered once, as intended',
    )
    expect(seen.submits).toEqual([])
  })

  test("a retry that comes due while a turn runs rides on that turn's next tool result; nothing is queued", async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    expect(retries(seen)).toHaveLength(1)
    // the retry's turn ends without calling the tool: the next try waits 30 s.
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    expect(await use($)).toContain('Try the handoff again')
    expect(await use($)).not.toContain('Try the handoff again')
    seen.compact = 'compacted'
    await arm($)
    await end($, busy)
    await flush($)
    expect(seen.compacts).toEqual([OWN, OWN])
    expect(retries(seen)).toHaveLength(1)
  })

  test("a retry that comes due while a turn runs, which makes no tool call, goes a few seconds after that turn's end", async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    await end($, busy)
    await flush($)
    // not from the turn end: input the engine dequeued there may start a turn.
    expect(retries(seen)).toHaveLength(1)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 1)
    expect(retries(seen)).toHaveLength(2)
  })

  // input the engine dequeued at a turn end, still passing slow hooks beneath
  // the mod, starts the next turn: a message submitted at that turn end would
  // wait in the queue behind it, as one submitted while a turn runs does.

  test('a retry that comes due at a turn end while input is on its way is not sent then: it rides on the turn that input starts', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    const open = onItsWayNow($, seen, TYPED)
    await flush($)
    await end($, busy)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    open()
    await flush($)
    await begin($, TYPED)
    await seen.clock.advance(5_000)
    await flush($)
    expect(await use($)).toContain('Try the handoff again')
    expect(retries(seen)).toHaveLength(1)
  })

  test('a retry held for input on its way that does not enter goes on its own a few seconds later', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    const open = onItsWayNow($, seen, TYPED_DROPPED)
    await flush($)
    await end($, busy)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    open()
    await flush($)
    await seen.clock.advance(5_000)
    await settle($, () => retries(seen).length > 1)
    expect(retries(seen)).toHaveLength(2)
  })

  test('an arming turn that ends in a refusal while input is on its way sends no request to rewrite then: it rides on the turn that input starts', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const open = onItsWayNow($, seen, TYPED)
    await flush($)
    await end($, turnId, 'refusal')
    await flush($)
    expect(retries(seen)).toEqual([])
    open()
    await flush($)
    await begin($, TYPED)
    await seen.clock.advance(5_000)
    await flush($)
    expect(await use($)).toContain('Rewrite both prompts')
    expect(retries(seen)).toEqual([])
  })

  test("with auto-handoff off at the arming turn's end while input is on its way, the message that it was cancelled rides on the turn that input starts", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.files.set(SETTING, settingText(false))
    const open = onItsWayNow($, seen, TYPED)
    await flush($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await flush($)
    await begin($, TYPED)
    expect(await use($)).toContain('Your handoff was cancelled')
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a held message whose timer fires while input is on its way waits for it; if that input does not enter, the message goes a few seconds later', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.files.set(SETTING, settingText(false))
    const open = onItsWayNow($, seen, TYPED_DROPPED)
    await flush($)
    await end($, turnId)
    await flush($)
    await seen.clock.advance(5_000)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await flush($)
    await seen.clock.advance(5_000)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits.filter(text => text.startsWith('Your handoff was cancelled'))).toHaveLength(1)
    await drain(seen)
    expect(seen.submits).toHaveLength(1)
  })

  test('a held message is not sent at the end of the turn it waited for while input is on its way: it rides on the turn that input starts', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const winner = await begin($, PEER)
    seen.files.set(SETTING, settingText(false))
    await end($, turnId)
    await flush($)
    const open = onItsWayNow($, seen, TYPED)
    await flush($)
    await end($, winner)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await flush($)
    await begin($, TYPED)
    expect(await use($)).toContain('Your handoff was cancelled')
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a held message left at a turn end for input on its way that does not enter goes a few seconds later', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const winner = await begin($, PEER)
    seen.files.set(SETTING, settingText(false))
    await end($, turnId)
    await flush($)
    // the message timer fires while the turn it waits for runs, and leaves it.
    await seen.clock.advance(5_000)
    await flush($)
    const open = onItsWayNow($, seen, TYPED_DROPPED)
    await flush($)
    await end($, winner)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await flush($)
    await seen.clock.advance(5_000)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits.filter(text => text.startsWith('Your handoff was cancelled'))).toHaveLength(1)
  })

  // a prompt typed after a turn's last tool call: its hooks run when it is
  // typed, and the engine dequeues it at the turn end; its turn.start comes
  // only after the mod's turn-end hook (live: dequeue 53.521,
  // hook done 53.557, turn.start 53.558). the turn end sees no running turn
  // and nothing on its way, so it sends nothing at all.
  const TYPED_OVER = 'typed after the last tool call'

  test('a retry due at a turn end is not sent while a prompt typed over that turn is about to start the next: it rides on that turn', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    await prompt($, OPERATOR, TYPED_OVER, busy)
    await end($, busy)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    await begin($, TYPED_OVER)
    await seen.clock.advance(5_000)
    await flush($)
    expect(await use($)).toContain('Try the handoff again')
    expect(retries(seen)).toHaveLength(1)
  })

  test('an arming turn that ends in a refusal sends no request to rewrite while a prompt typed over it is about to start the next turn: it rides on that turn', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await prompt($, OPERATOR, TYPED_OVER, turnId)
    await end($, turnId, 'refusal')
    await flush($)
    expect(retries(seen)).toEqual([])
    await begin($, TYPED_OVER)
    await seen.clock.advance(5_000)
    await flush($)
    expect(await use($)).toContain('Rewrite both prompts')
    expect(retries(seen)).toEqual([])
  })

  test("with auto-handoff off at the arming turn's end, the message that it was cancelled waits for the turn a prompt typed over it starts", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.files.set(SETTING, settingText(false))
    await prompt($, OPERATOR, TYPED_OVER, turnId)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    await begin($, TYPED_OVER)
    expect(await use($)).toContain('Your handoff was cancelled')
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a held message is not sent at the end of the turn it waited for while a prompt typed over that turn is about to start the next', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const winner = await begin($, PEER)
    seen.files.set(SETTING, settingText(false))
    await end($, turnId)
    await flush($)
    await prompt($, OPERATOR, TYPED_OVER, winner)
    await end($, winner)
    await flush($)
    expect(seen.submits).toEqual([])
    await begin($, TYPED_OVER)
    expect(await use($)).toContain('Your handoff was cancelled')
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test("a retry that comes due on its timer while input is on its way waits for that input's turn", async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    // the retry's turn ends without calling the tool: the next try waits 30 s.
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const open = onItsWayNow($, seen, TYPED)
    await flush($)
    await seen.clock.advance(30_000)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    open()
    await flush($)
    await begin($, TYPED)
    await seen.clock.advance(HOLD)
    await flush($)
    expect(await use($)).toContain('Try the handoff again')
    expect(retries(seen)).toHaveLength(1)
  })

  test('a compaction rejected at a turn end sends its retry a few seconds later, not from the turn end', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(retries(seen)).toEqual([])
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    expect(retries(seen)).toHaveLength(1)
  })

  test('a compaction skipped at a turn end sends its retry a few seconds later, not from the turn end', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(retries(seen)).toEqual([])
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    expect(retries(seen)).toHaveLength(1)
  })

  test('the message after a lost continuation, due while a turn runs, rides on that turn', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 10
    await end($, turnId)
    await flush($)
    for (let i = 0; i < 400 && seen.drops.length < 9; i++) await seen.clock.advance(10_000)
    expect(seen.drops).toHaveLength(9)
    await begin($, 'other work')
    for (let i = 0; i < 400 && seen.drops.length < 10; i++) await seen.clock.advance(10_000)
    await flush($)
    expect(seen.drops).toHaveLength(10)
    expect(seen.submits).toEqual([])
    expect(await use($)).toContain('Your continuation prompt could not be delivered')
  })

  test('with auto-handoff found off when the hold timer fires while input is on its way, the message that it was cancelled waits for that input', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    seen.files.set(SETTING, settingText(false))
    const open = onItsWayNow($, seen, TYPED)
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await flush($)
    await begin($, TYPED)
    expect(await use($)).toContain('Your handoff was cancelled')
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a continuation refused while a prompt is on its way is left to that prompt: its row carries it, and no second copy is sent', async ($, on) => {
    const seen = await session($, on)
    // the hook beneath that refuses the continuation answers late.
    let release = () => {}
    seen.gates.set(CONTINUATION, new Promise<void>(resolve => (release = resolve)))
    seen.refuse = 1
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    const open = onItsWayNow($, seen, TYPED)
    await flush($)
    release()
    await flush($)
    expect(seen.drops).toEqual([CONTINUATION])
    expect(seen.submits).toEqual([])
    open()
    await settle($, () => seen.rows.some(row => row.startsWith(TYPED)))
    expect(seen.rows.find(row => row.startsWith(TYPED))).toContain(NEXT)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  // two refusals: the second resend waits 30 s on its timer.
  test('a resend that comes due on its timer while a prompt is on its way is left to that prompt: its row carries it, and no second copy is sent', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    expect(seen.drops).toHaveLength(2)
    const open = onItsWayNow($, seen, TYPED)
    await flush($)
    await seen.clock.advance(30_000)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await settle($, () => seen.rows.some(row => row.startsWith(TYPED)))
    expect(seen.rows.find(row => row.startsWith(TYPED))).toContain(NEXT)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a resend left on its timer to a prompt on its way that a hook beneath refuses goes on its own, once', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    expect(seen.drops).toHaveLength(2)
    const open = onItsWayNow($, seen, TYPED_DROPPED)
    await flush($)
    await seen.clock.advance(30_000)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await flush($)
    await seen.clock.advance(1)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits).toEqual([CONTINUATION])
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION])
  })

  test('a delivery into the arming turn whose hooks beneath still run as the crossing ends starts no turn: the continuation is sent', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    let open = () => {}
    seen.gates.set(PEER, new Promise<void>(resolve => (open = resolve)))
    void prompt($, { kind: 'peer-send-message' }, PEER, turnId)
    await flush($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([CONTINUATION])
    open()
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION])
  })

  const LATER_DROPPED = 'DROP: a later prompt a hook beneath refuses'
  const RETRY = 'Try the handoff again'

  test("a retry held at a turn end is settled by the operator's Esc at the end of another turn armed in those seconds: it is never sent", async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    const first = await begin($)
    await arm($)
    await end($, first)
    await flush($)
    expect(retries(seen)).toEqual([])
    const other = await begin($, 'a message from another session')
    await arm($)
    await end($, other, 'aborted')
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    await drain(seen)
    expect(retries(seen)).toEqual([])
  })

  // each exit below ends another turn's handoff without a retry of its own,
  // so it settles the retry held at the earlier turn end too.
  test('a retry held at a turn end is settled when another turn armed in those seconds meets a context no compaction can bring under the window: it is never sent', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    const first = await begin($)
    await arm($)
    await end($, first)
    await flush($)
    expect(retries(seen)).toEqual([])
    seen.compact = 'too-long'
    const other = await begin($, 'a message from another session')
    await arm($)
    await end($, other)
    await settle($, () => seen.logs.some(line => line.startsWith('No prompt can enter this context')))
    await seen.clock.advance(HOLD)
    await flush($)
    await drain(seen)
    expect(seen.compacts).toEqual([OWN, OWN])
    expect(seen.submits).toEqual([])
  })

  test('a retry held at a turn end is settled when another turn armed in those seconds fails after another session turned auto-handoff off: it is never sent', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    const first = await begin($)
    await arm($)
    await end($, first)
    await flush($)
    expect(retries(seen)).toEqual([])
    const other = await begin($, 'a message from another session')
    await arm($)
    // another session of the project turns it off while this compaction runs,
    // after the turn end's own check: the operator's /auto-handoff off here
    // would clear Claude's retry itself.
    seen.during = async () => seen.files.set(SETTING, settingText(false))
    await end($, other)
    await settle($, () => seen.logs.some(line => line.endsWith("Auto-handoff is off, so Claude's own handoff is not retried.")))
    await seen.clock.advance(HOLD)
    await flush($)
    await drain(seen)
    expect(seen.compacts).toEqual([OWN, OWN])
    expect(seen.submits).toEqual([])
  })

  test('a retry held at a turn end is settled when another turn armed in those seconds makes a second safety refusal in a row: only the message to stop is sent', async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    await end($, first, 'refusal')
    await flush($)
    expect(retries(seen)).toEqual([])
    const other = await begin($, 'a message from another session')
    await arm($)
    await end($, other, 'refusal')
    await flush($)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.submits.length > 0)
    await drain(seen)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).toContain('That makes a second safety refusal in a row, so stop retrying')
  })

  test('a retry held at a turn end is settled by Esc at the end of another turn armed in those seconds, before its compaction: it is never sent', { plugins: [ESC_NEXT] }, async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    const first = await begin($)
    await arm($)
    await end($, first)
    await flush($)
    expect(retries(seen)).toEqual([])
    await escNext($, 'before')
    const other = await begin($, 'a message from another session')
    await arm($)
    await end($, other)
    await settle($, () => seen.fills.length > 0)
    await seen.clock.advance(HOLD)
    await flush($)
    await drain(seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.fills).toEqual([`/compact ${HINT}`])
    expect(seen.submits).toEqual([])
  })

  for (const [answer, ending] of [['reject', 'fails'], ['skip', 'ends as a skip']] as const) {
    test(`a retry held at a turn end is settled by Esc during the compaction of another turn armed in those seconds, which then ${ending}: it is never sent`, { plugins: [ESC_NEXT] }, async ($, on) => {
      const seen = await session($, on, { compact: 'reject' })
      const first = await begin($)
      await arm($)
      await end($, first)
      await flush($)
      expect(retries(seen)).toEqual([])
      seen.compact = answer
      await escNext($, 'during')
      const other = await begin($, 'a message from another session')
      await arm($)
      await end($, other)
      await settle($, () => seen.fills.length > 0)
      await seen.clock.advance(HOLD)
      await flush($)
      await drain(seen)
      expect(seen.compacts).toEqual([OWN, OWN])
      expect(seen.logs.some(line => line.includes('was interrupted during compaction'))).toBe(true)
      expect(seen.fills).toEqual([`/compact ${HINT}`])
      expect(seen.submits).toEqual([])
    })
  }

  test('a retry held at a turn end and sent from its timer is not given again as a note in the turn it starts', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    // the second retry comes due while this turn runs, which makes no tool call.
    const busy = await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    await end($, busy)
    await flush($)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 1)
    expect(retries(seen)).toHaveLength(2)
    await begin($, retries(seen)[1])
    expect(await use($)).not.toContain(RETRY)
  })

  test('a retry held at a turn end rides once on the turn that comes', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    await end($, busy)
    await flush($)
    await begin($, 'typed after the turn end')
    const notes = [await use($)]
    await seen.clock.advance(HOLD)
    await flush($)
    notes.push(await use($), await use($))
    expect(notes.filter(note => note.includes(RETRY))).toHaveLength(1)
    expect(retries(seen)).toHaveLength(1)
  })

  test('after the continuation went on its own and its turn ran, a later prompt a hook beneath refuses says nothing', async ($, on) => {
    const seen = await session($, on)
    const open = onItsWay($, seen, TYPED_DROPPED)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    open()
    await flush($)
    await seen.clock.advance(1)
    await settle($, () => seen.submits.length > 0)
    const said = seen.logs.filter(line => line.includes('goes on its own')).length
    await end($, await begin($, CONTINUATION))
    await flush($)
    await prompt($, OPERATOR, LATER_DROPPED)
    await flush($)
    await seen.clock.advance(1)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION])
    expect(seen.logs.filter(line => line.includes('goes on its own')).length).toBe(said)
  })

  test('a prompt on its way at a crossing, refused after the session ended, says nothing in the conversation that follows', async ($, on) => {
    const seen = await session($, on)
    const open = onItsWay($, seen, TYPED_DROPPED)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    open()
    await flush($)
    await seen.clock.advance(1)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('goes on its own'))).toBe(false)
  })
})
