// input queued at the crossing: a prompt on its way carries the continuation.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import { isInFlight } from '../hooks/register'
import type { Seen } from './harness'
import { NEXT, SESSION_ID, session, arm, begin, end, flush, OPERATOR, prompt, settle, drain, QUEUE, refuse, release, beside } from './harness'
import { PEER, CONTINUATION, onItsWayNow, TYPED, TYPED_DROPPED } from './queued-input-shared'
describe('input queued at the crossing', () => {

  // a prompt the engine dequeues as the crossing's compaction ends: the mod's
  // prompt hook begins, and the slow hooks beneath it hold the prompt past the
  // turn end's check, until the test opens its gate (live order, in a
  // probe: hook 35.582, check 35.590, row 36.048).
  function onItsWay($: Engine, seen: Seen, text: string, origin: PromptOrigin = OPERATOR): () => void {
    let open = () => {}
    seen.gates.set(text, new Promise<void>(resolve => (open = resolve)))
    const before = seen.afterCompact
    seen.afterCompact = async () => {
      await before?.()
      void prompt($, origin, text)
    }
    return () => open()
  }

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
    expect(seen.rows.find(row => row.startsWith(TYPED))).toBe(TYPED)
    expect(beside(seen, TYPED)).toContain(NEXT)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('dropped'))).toBe(false)
    // the transcript does not say that it went on its own.
    expect(seen.logs.some(line => line.includes('did not enter'))).toBe(false)
  })

  // the operator's prompt whose hooks beneath began while the compaction ran:
  // the prompt hook had nothing to give it as context then, so no claim was
  // made for it before the crossing's check, and its row carries the
  // continuation once it is stored.
  test("an operator's prompt held in the hooks beneath from before the compaction was done carries the continuation in its row; no copy is sent", async ($, on) => {
    const seen = await session($, on)
    let open = () => {}
    seen.gates.set(TYPED, new Promise<void>(resolve => (open = resolve)))
    seen.during = async () => {
      void prompt($, OPERATOR, TYPED)
      await flush($)
    }
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await settle($, () => seen.rows.some(row => row.startsWith(TYPED)))
    expect(seen.rows.find(row => row.startsWith(TYPED))).toContain(NEXT)
    expect(beside(seen, TYPED)).not.toContain(NEXT)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('did not enter'))).toBe(false)
  })

  const NOTICE = '<task-notification>the helper finished</task-notification>'

  test("a task's notice whose slow hooks still run as the crossing ends has the continuation beside it; no copy is sent", async ($, on) => {
    const seen = await session($, on)
    const open = onItsWay($, seen, NOTICE, { kind: 'task-notification' })
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await settle($, () => seen.rows.some(row => row.startsWith(NOTICE)))
    expect(seen.rows.find(row => row.startsWith(NOTICE))).toBe(NOTICE)
    expect(beside(seen, NOTICE)).toContain(CONTINUATION)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('did not enter'))).toBe(false)
  })

  // the notice passed the mod's prompt hook while the compaction ran, when
  // there was nothing to give it, and its row may not carry: the continuation
  // goes on its own once the notice is through.
  test("a task's notice held in the hooks beneath from before the compaction was done carries nothing; the continuation goes on its own, once", async ($, on) => {
    const seen = await session($, on)
    let open = () => {}
    seen.gates.set(NOTICE, new Promise<void>(resolve => (open = resolve)))
    seen.during = async () => {
      void prompt($, { kind: 'task-notification' }, NOTICE)
      await flush($)
    }
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    open()
    await settle($, () => seen.rows.some(row => row.startsWith(NOTICE)))
    expect(seen.rows.find(row => row.startsWith(NOTICE))).toBe(NOTICE)
    expect(beside(seen, NOTICE)).not.toContain(NEXT)
    await seen.clock.advance(1)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits).toEqual([CONTINUATION])
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION])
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
    expect(seen.rows.find(row => row.startsWith(TYPED))).toBe(TYPED)
    expect(beside(seen, TYPED)).toContain(NEXT)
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
    expect(seen.rows.find(row => row.startsWith(TYPED))).toBe(TYPED)
    expect(beside(seen, TYPED)).toContain(NEXT)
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
    await prompt($, OPERATOR, 'a typed prompt')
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

  // the operator's prompt command, in the form a live session stored its
  // record: its row carries the continuation.
  const COMMAND = '<command-name>/say-hello</command-name>'
  function command($: Engine) {
    return $.session.append({
      message: { type: 'user', content: [{ type: 'text', text: COMMAND }] },
      door: 'command',
      origin: OPERATOR,
      uuid: 'row-command',
    })
  }

  // two inputs that come at once after the compaction: the transcript says
  // once that the continuation came. each claims the continuation before
  // it is changed, and only the one that wins the claim carries it (the test
  // after this one); this test pins the line.
  test('two inputs at once after the compaction: the transcript says once that the continuation came', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    await Promise.all([command($), prompt($, OPERATOR, 'a typed prompt')])
    expect(seen.logs.filter(line => line.startsWith('the continuation came with the first input after the handoff'))).toHaveLength(1)
    await release($)
    await flush($)
  })

  // the same two rows: the continuation rides on one of them, whichever wins
  // the claim, and the other is stored as it came.
  test('two inputs at once after the compaction: one of them holds the continuation, in its row or beside it', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    await Promise.all([command($), prompt($, OPERATOR, 'a typed prompt')])
    expect(seen.rows.filter(row => row.startsWith(COMMAND) || row.startsWith('a typed prompt'))).toHaveLength(2)
    const holders = () => seen.rows.filter(row => row.includes(NEXT)).length + seen.entered.filter(one => one.context.some(each => each.includes(NEXT))).length
    expect(holders()).toBe(1)
    await release($)
    await flush($)
    expect(holders()).toBe(1)
    expect(seen.submits).toEqual([])
  })

  // the operator's input typed over a running turn after the compaction is
  // folded into it, and its row carries the continuation: two at once race
  // for the row's claim.
  test("two of the operator's inputs delivered at once into a running turn after the compaction: one row holds the continuation", { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    const running = await begin($, 'a turn the mod did not start')
    await Promise.all([prompt($, OPERATOR, 'typed over it: one', running), prompt($, OPERATOR, 'typed over it: two', running)])
    expect(seen.rows.filter(row => row.startsWith('typed over it'))).toHaveLength(2)
    expect(seen.rows.filter(row => row.includes(NEXT))).toHaveLength(1)
  })

  // a hook beneath the mod that throws on the row of a prompt it marks. the
  // engine skips a hook that fails and runs the hooks beneath it and its own
  // store in its place, so the mod's own call to store the row still
  // resolves: the row is kept, with the continuation the mod added.
  const BREAKS_ROW: Plugin = {
    name: 'breaks-row',
    tier: 'append',
    register(on) {
      on('session.append', (_$, e, next) => {
        if (e.message.content.some(block => typeof block.text === 'string' && block.text.startsWith('BREAK:'))) throw new Error('the row failed in the test')
        return next(e)
      })
    },
  }

  test('a hook beneath that fails on the row that carries the continuation is skipped: the row keeps it, and the next row carries nothing', { plugins: [QUEUE, BREAKS_ROW] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    // typed over a running turn: its row carries the continuation.
    const running = await begin($, 'a turn the mod did not start')
    await prompt($, OPERATOR, 'BREAK: a typed prompt', running)
    expect(seen.rows.filter(row => row.startsWith('BREAK: a typed prompt'))).toHaveLength(1)
    expect(seen.rows.find(row => row.startsWith('BREAK: a typed prompt'))).toContain(NEXT)
    expect(seen.logs.filter(line => line.startsWith('the continuation came with the first input after the handoff'))).toHaveLength(1)
    expect(seen.logs.some(line => line.includes('was not stored'))).toBe(false)
    await prompt($, OPERATOR, 'a later prompt')
    expect(seen.rows.find(row => row.startsWith('a later prompt'))).not.toContain(NEXT)
    expect(beside(seen, 'a later prompt')).not.toContain(NEXT)
    await release($)
    await flush($)
    expect(seen.rows.filter(row => row.includes(NEXT))).toHaveLength(1)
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
    // the refused copy held the record while that prompt passed the mod's
    // prompt hook, so its row, stored after the copy gave it back, carries it.
    const row = seen.rows.find(one => one.startsWith(TYPED)) ?? ''
    expect(row).toContain(NEXT)
    expect(beside(seen, TYPED)).not.toContain(NEXT)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.rows.filter(one => one.includes(NEXT))).toEqual([row])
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
    expect(seen.rows.find(row => row.startsWith(TYPED))).toBe(TYPED)
    expect(beside(seen, TYPED)).toContain(NEXT)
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

  // the notice took the continuation beside it as the compaction ended, and the
  // crossing left the send to it. it does not enter: nobody is there to send
  // it again, so the mod does.
  const NOTICE_DROPPED = '<task-notification>DROP the helper finished</task-notification>'

  test("a task's notice that took the continuation and is still on its way at the crossing, then dropped beneath the mod: the continuation goes on its own, once", async ($, on) => {
    const seen = await session($, on)
    const open = onItsWay($, seen, NOTICE_DROPPED, { kind: 'task-notification' })
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([])
    const logged = seen.logs.length
    open()
    await flush($)
    await seen.clock.advance(1)
    await settle($, () => seen.submits.length > 0)
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION])
    expect(seen.logs.slice(logged)).toEqual([
      'the input from task-notification that was to carry the continuation did not enter (blocked in the test); the continuation is owed again, and goes on its own.',
    ])
  })

  test('the same when that notice fails on its way beneath the mod', async ($, on) => {
    const seen = await session($, on)
    let open = () => {}
    seen.gates.set(NOTICE, new Promise<void>(resolve => (open = resolve)))
    seen.failing.add(NOTICE)
    let failed: Promise<unknown> = Promise.resolve()
    seen.afterCompact = async () => {
      failed = prompt($, { kind: 'task-notification' }, NOTICE).then(
        () => null,
        (error: unknown) => error,
      )
      await flush($)
    }
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    open()
    expect(await failed).toBeInstanceOf(Error)
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION])
  })

  // the crossing has not sent yet, and will: the give-back sends nothing.
  test("a task's notice dropped beneath the mod before the crossing sends: the crossing sends it, once", async ($, on) => {
    const seen = await session($, on)
    seen.afterCompact = async () => {
      expect((await prompt($, { kind: 'task-notification' }, NOTICE_DROPPED)).drop).toBe('blocked in the test')
      await seen.clock.advance(1)
      await flush($)
      expect(seen.submits).toEqual([])
    }
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await drain(seen)
    expect(seen.submits).toEqual([CONTINUATION])
    expect(seen.logs.at(-1)).toBe('compacted 700000 → 90000 tokens; sending the continuation.')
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
