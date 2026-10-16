// the guards at the crossing and on failure.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { Seen } from './harness'
import { OWN, HINT, NEXT, HEADER, TELL, SETTING, SESSION_ID, settingText, session, arm, begin, end, attempt, HOLD, flush, command, typed, prompt, settle, retries, drain, EARLIER, note } from './harness'
describe('guards at the crossing and on failure', () => {
  const CANCELLED =
    'Your handoff was cancelled: auto-handoff is off for this project. Keep working; once the context reaches ' +
    `65% of the window, ${TELL}.`

  // the prompt box cannot be read, so the hand-back fails part way.
  const UNREADABLE_BOX: Plugin = {
    name: 'unreadable-box',
    tier: 'prepend',
    register(on) {
      on('prompt.read', () => ({ deny: 'the box is gone' }))
    },
  }

  // the same, with an error text of several lines.
  const UNREADABLE_BOX_LINES: Plugin = {
    name: 'unreadable-box-lines',
    tier: 'prepend',
    register(on) {
      on('prompt.read', () => ({ deny: 'the box is gone;\n  try again later' }))
    },
  }

  // the engine compacts on its own: the main conversation, or a subagent's.
  function autoCompact($: Engine, agentId?: string) {
    return $.session.compact({
      trigger: 'auto',
      instructions: 'the engine rules',
      messages: EARLIER,
      ...(agentId === undefined ? {} : { agentId }),
    } as Parameters<Engine['session']['compact']>[0])
  }

  // the reminder at 65% is given, then a compaction runs; what comes back:
  // the note at the same fill afterwards, and whether status shows a new floor.
  async function afterCompaction($: Engine, seen: Seen, compact: () => Promise<unknown>) {
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    expect(await note($)).toContain("You're at 66%")
    await compact()
    seen.usage = { window: 1_000_000, tokens: 112_000, percent: 11 }
    await note($)
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    const again = await note($)
    const status = String((await command($, 'status')).text)
    return { again, hasFloor: status.includes('A fresh context here started at 112K.') }
  }

  function endSession($: Engine) {
    return $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
  }

  test('claude is told when its own arm is cancelled at the turn end because auto-handoff is off', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    // another session of the project turns it off; this one's command never runs.
    seen.files.set(SETTING, settingText(false))
    await end($, turnId)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.submits.length > 0)
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(CANCELLED)).toBe(true)
  })

  test("the operator's arm found off at the turn end still crosses, and no cancellation is sent", async ($, on) => {
    const seen = await session($, on)
    await typed($)
    const turnId = await begin($)
    await arm($)
    seen.files.set(SETTING, settingText(false))
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    // a message held at a turn end goes a few seconds later.
    await seen.clock.advance(HOLD)
    await flush($)
    expect(seen.submits.some(text => text.startsWith(CANCELLED))).toBe(false)
  })

  test("the main thread's automatic compaction takes the hint, re-arms the reminders and asks for a floor", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const after = await afterCompaction($, seen, () => autoCompact($))
    expect(seen.compacts).toEqual([`the engine rules\n\n${HINT}`])
    expect(after.again).toContain("You're at 66%")
    expect(after.hasFloor).toBe(true)
    await end($, turnId)
    expect(seen.compacts).toEqual([`the engine rules\n\n${HINT}`, OWN])
  })

  test("a subagent's compaction leaves the hint, the reminders, the floor and the arm alone", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const after = await afterCompaction($, seen, () => autoCompact($, 'agent-1'))
    expect(seen.compacts).toEqual(['the engine rules'])
    expect(after.again).toBeUndefined()
    expect(after.hasFloor).toBe(false)
    await end($, turnId)
    expect(seen.compacts).toEqual(['the engine rules', OWN])
  })

  test('a compaction that is skipped does none of the steps after it', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const after = await afterCompaction($, seen, async () => {
      seen.compact = 'skip'
      await autoCompact($)
      seen.compact = 'compacted'
    })
    expect(after.again).toBeUndefined()
    expect(after.hasFloor).toBe(false)
    await end($, turnId)
    expect(seen.compacts).toEqual([`the engine rules\n\n${HINT}`, OWN])
  })

  test('a hand-back cut short by a failing engine call is logged, and nothing throws', { plugins: [UNREADABLE_BOX] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    // the hook answers as usual; a rejection nothing handles would also fail
    // the file.
    expect((await end($, turnId, 'aborted')).text).toBe('done')
    await settle($, () => seen.logs.some(line => line.includes('could not finish handing the prompts back')))
    expect(seen.logs[seen.logs.indexOf('retention hint:') + 1]).toBe(HINT)
    expect(
      seen.logs.some(line => line.startsWith('the handoff could not finish handing the prompts back: ') && line.includes('the box is gone')),
    ).toBe(true)
    expect(seen.fills).toEqual([])
  })

  // $.ui.log takes one line: live, the engine stores a newline as U+FFFD.
  test('a failure line built from an error of several lines goes to the transcript as one row', { plugins: [UNREADABLE_BOX_LINES] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await settle($, () => seen.logs.some(line => line.includes('could not finish handing the prompts back')))
    expect(
      seen.logs.some(
        line => line.startsWith('the handoff could not finish handing the prompts back: ') && line.includes('the box is gone; try again later'),
      ),
    ).toBe(true)
    expect(seen.logs.filter(line => line.includes('\n'))).toEqual([])
  })

  test('the session ending stops a continuation resend that was waiting', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    expect(seen.logs.some(line => line.includes('sending it again in 30 seconds (2 of 10)'))).toBe(true)
    await endSession($)
    await drain(seen)
    expect(seen.drops).toHaveLength(2)
    expect(seen.submits).toEqual([])
  })

  test('a continuation resend waiting when the session ends never fires in the conversation that follows', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    // its resend is due in 30 seconds; the session ends first.
    await endSession($)
    await seen.clock.advance(20_000)
    // the conversation that follows crosses with the same continuation, and
    // it is refused twice too: its own resend is due 30 seconds on.
    seen.refuse = 2
    const later = await begin($)
    await arm($)
    await end($, later)
    await settle($, () => seen.drops.length >= 4)
    // the old resend's time comes. the record clears at the session's end,
    // but this conversation owes the same text, so only the cancel stops it.
    await seen.clock.advance(10_000)
    expect(seen.submits).toEqual([])
    // this conversation's own resend still comes due.
    await seen.clock.advance(20_000)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).toContain(NEXT)
  })

  test('a retry waiting when the session ends never fires in the conversation that follows', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    await attempt($, seen)
    // failure 2's retry is due in 30 seconds; the session ends first.
    await endSession($)
    // each attempt lets the turn end's wait pass, so the old retry would
    // come due 10 s after the new failure 2's turn end.
    await seen.clock.advance(10_000)
    await attempt($, seen)
    await attempt($, seen)
    // the same message is due again, 30 seconds after this failure 2. the
    // advance settles the event loop, so the old retry would have fired by
    // now (a wait for a third retry here ran its full 200 round trips).
    await seen.clock.advance(10_000)
    expect(retries(seen)).toHaveLength(2)
    await seen.clock.advance(20_000)
    await settle($, () => retries(seen).length > 2)
    expect(retries(seen)).toHaveLength(3)
  })
})
