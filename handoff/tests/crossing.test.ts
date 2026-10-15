import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import { isCanceled } from '../hooks/register'
import type { Seen } from './harness'
import {
  OWN, HINT, NEXT, HEADER, TELL, ROOT, SETTING, SESSION_ID, LAST, SCOUT, WRITER, FINISHED, settingText, session, arm, begin,
  end, attempt, HOLD, flush, command, typed, prompt, settle, retries, drain, SELF, EARLIER, ESC_BEFORE_COMPACTION,
  ESC_DURING_COMPACTION, note
} from './harness'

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

describe('crossing', () => {
  test('a normal main turn end compacts with the hint, then submits the continuation once', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    expect(seen.submits[0]).not.toContain('subagent')
    expect(seen.submits[0]?.endsWith(`\n\n${NEXT}`)).toBe(true)
    expect(seen.logs).toContain('compacted 700000 → 90000 tokens; sending the continuation.')
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
  })

  test('a summary computed ahead of time is noted, and the continuation still goes', async ($, on) => {
    const seen = await session($, on, { compact: 'reused' })
    await attempt($, seen)
    expect(seen.submits).toHaveLength(1)
    expect(seen.logs.some(line => line.includes('may predate the retention hint'))).toBe(true)
  })

  test('an automatic compaction in the arming turn takes the hint, and the crossing still compacts with the hint', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    expect(seen.compacts).toEqual([`the engine rules\n\n${HINT}`])
    await end($, turnId)
    expect(seen.compacts).toEqual([`the engine rules\n\n${HINT}`, OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    expect(seen.logs).toContain('compacted 700000 → 90000 tokens; sending the continuation.')
  })

  test('an automatic compaction with nothing armed keeps its own instructions', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    expect(seen.compacts).toEqual(['the engine rules'])
  })

  test('the header names the subagents still running at the handoff', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.agents = [SCOUT, WRITER, FINISHED]
    await end($, turnId)
    expect(seen.submits[0]).toContain(
      `${HEADER} At the handoff, 2 subagents were still running: scan the logs, writer. ` +
        'Their results may arrive in this context. What follows is the continuation prompt',
    )
  })

  test('a turn end with nothing armed does nothing', async ($, on) => {
    const seen = await session($, on)
    await end($, await begin($))
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([])
  })

  test('a subagent turn end is ignored, and the main one still crosses', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'answer', 'agent-1')
    expect(seen.compacts).toEqual([])
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
  })

  test('the arm is spent once crossed: a new arm is accepted', async ($, on) => {
    await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
  })

  test('an arm from a turn that never ended does not cross at a later turn end', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    await end($, await begin($))
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes('dropped a stale handoff'))).toBe(true)
  })

  test('two ends of the same turn at once cross only once', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await Promise.all([end($, turnId), end($, turnId)])
    expect(seen.compacts).toEqual([OWN])
  })

  test('Esc during the compaction stops the continuation', { plugins: [ESC_DURING_COMPACTION] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await settle($, () => seen.fills.length > 0 || seen.submits.length > 0)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([])
    expect(seen.fills).toEqual([NEXT])
    expect(
      seen.logs.some(
        line =>
          line.startsWith('handoff stopped: ') &&
          line.includes('was interrupted during compaction') &&
          line.endsWith('The handoff compacted; the continuation prompt was not sent.'),
      ),
    ).toBe(true)
  })

  test('Esc right at the turn end, before the compaction, stops it all', { plugins: [ESC_BEFORE_COMPACTION] }, async ($, on) => {
    const seen = await session($, on)
    await attempt($, seen)
    await settle($, () => seen.fills.length > 0)
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([])
    expect(seen.fills).toEqual([`/compact ${HINT}`])
  })

  test('a refused continuation is sent again, at once and then after a wait', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    expect(seen.drops).toHaveLength(2)
    expect(seen.submits).toEqual([])
    expect(seen.logs.some(line => line.includes('sending it again now (1 of 10)'))).toBe(true)
    expect(seen.logs.some(line => line.includes('sending it again in 30 seconds (2 of 10)'))).toBe(true)
    await seen.clock.advance(29_999)
    expect(seen.submits).toEqual([])
    await seen.clock.advance(1)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    expect(seen.fills).toEqual([])
  })

  test('a continuation refused 10 times: claude is told to carry on, and the box is left alone', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 10
    await end($, turnId)
    await drain(seen)
    expect(seen.drops).toHaveLength(10)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).toContain('Carry on with the work from the summary')
    expect(seen.fills).toEqual([])
    expect(seen.logs.some(line => line.includes('10 failures in a row'))).toBe(true)
  })

  test('when nothing at all enters, the continuation goes in the prompt box', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 100
    await end($, turnId)
    await drain(seen)
    expect(seen.drops).toHaveLength(11)
    expect(seen.fills).toEqual([NEXT])
  })
})

describe('failures and retries', () => {
  test('a turn the operator interrupted is not retried, and the prompts go back', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.compacts).toEqual([])
    // a retry raised at a turn end goes a few seconds later.
    await seen.clock.advance(HOLD)
    await flush($)
    expect(retries(seen)).toEqual([])
    expect(seen.fills).toEqual([`/compact ${HINT}`])
  })

  test('a turn that ended as error is compacted anyway, and crosses', async ($, on) => {
    const seen = await session($, on)
    await attempt($, seen, 'error')
    expect(seen.compacts).toEqual([OWN])
    expect(retries(seen)).toEqual([])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
  })

  test('a turn that ended as error, whose compaction then fails, is retried', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen, 'error')
    await settle($, () => retries(seen).length > 0)
    expect(retries(seen)[0]).toContain('The handoff failed: the turn ended as error, and compaction was skipped')
  })

  test('a context no compaction can bring under the window is never retried: claude is told nothing, the operator is told to clear', async ($, on) => {
    const seen = await session($, on, { compact: 'too-long' })
    await attempt($, seen, 'error')
    await settle($, () => seen.logs.some(line => line.startsWith('No prompt can enter this context')))
    await drain(seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([])
    expect(seen.fills).toEqual([])
    expect(
      seen.logs.some(
        line =>
          line.startsWith('handoff stopped: ') &&
          line.endsWith('no compaction can bring this context under the window. The handoff did not compact.'),
      ),
    ).toBe(true)
    expect(seen.logs).toContain(HINT)
    expect(seen.logs).toContain(NEXT)
    expect(seen.logs).toContain(
      'No prompt can enter this context, so Claude is told nothing. Run /clear, then send the continuation prompt.',
    )
  })

  test('a safety refusal asks for both prompts rewritten', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'refusal')
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    expect(seen.compacts).toEqual([])
    expect(retries(seen)).toEqual([
      'The handoff failed: the turn ended in a safety refusal. Nothing was compacted. Rewrite both prompts in plain, ' +
        'descriptive wording, then call the handoff tool with them and end your turn. A second refusal in a row stops ' +
        'the retries. (Failure 1 of at most 10 in a row.)',
    ])
    expect(seen.fills).toEqual([])
  })

  test('a second safety refusal in a row stops the retries', async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    await end($, first, 'refusal')
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    const retry = await begin($, retries(seen)[0])
    await arm($)
    await end($, retry, 'refusal')
    await flush($)
    // not from the turn end: input the engine dequeued there may start a turn.
    expect(retries(seen)).toHaveLength(1)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 1)
    const told = retries(seen)
    expect(told).toHaveLength(2)
    expect(told[1]).toContain('That makes a second safety refusal in a row, so stop retrying')
    await drain(seen)
    expect(retries(seen)).toHaveLength(2)
  })

  test('a skipped compaction is retried, and the continuation is not sent', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(retries(seen)[0]).toContain('compaction was skipped: vetoed in the test')
    expect(seen.fills).toEqual([])
  })

  test('a rejected compaction is retried, and the continuation is not sent', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    expect(seen.submits).toHaveLength(1)
    // a throwing hook is skipped, so the rejection text is the engine's;
    // the branch is told apart by the mod's own wording.
    expect(retries(seen)[0]).toContain('The handoff failed: compaction failed')
    expect(seen.fills).toEqual([])
  })

  for (const answer of ['skip', 'reject'] as const) {
    test(`Esc during a compaction that ends as ${answer} is not retried`, { plugins: [ESC_DURING_COMPACTION] }, async ($, on) => {
      const seen = await session($, on, { compact: answer })
      await attempt($, seen)
      await settle($, () => seen.fills.length > 0 || seen.submits.length > 0)
      expect(seen.submits).toEqual([])
      expect(seen.fills).toEqual([`/compact ${HINT}`])
      expect(seen.logs.some(line => line.includes('was interrupted during compaction'))).toBe(true)
    })
  }

  // live, Esc during the compaction leaves the turn's signal clear: the call
  // rejects with the engine's cancel text, wrapped. a throwing hook is
  // skipped here, so no test can make the call reject with that text; the
  // check is tested alone; its use is checked only live, by hand.
  test("the engine's cancel text reads as Esc; its other compaction failures do not", () => {
    expect(isCanceled(new Error('auto-handoff: $.session.compact: Compaction canceled.'))).toBe(true)
    expect(isCanceled('Compaction canceled.')).toBe(true)
    expect(isCanceled(new Error('auto-handoff: $.session.compact: a turn is running (turn-1); the conversation compacts between turns'))).toBe(false)
    expect(isCanceled(new Error('Compaction failed · conversation could not be reduced below the context limit'))).toBe(false)
    expect(isCanceled(new Error('Error during compaction: overloaded'))).toBe(false)
    expect(isCanceled(new Error('No messages to compact'))).toBe(false)
  })

  test('a retry turn that ends in a second refusal without calling the tool sends the message to stop a few seconds after its end', async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    await end($, first, 'refusal')
    await flush($)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    const retry = await begin($, retries(seen)[0])
    await end($, retry, 'refusal')
    await flush($)
    // not from the turn end: input the engine dequeued there may start a turn.
    expect(retries(seen)).toHaveLength(1)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 1)
    expect(retries(seen)[1]).toContain('That makes a second safety refusal in a row, so stop retrying')
  })

  test('retries are spaced: the first a few seconds after the turn end, then after 30 seconds', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    const first = await begin($)
    await arm($)
    await end($, first)
    await flush($)
    expect(retries(seen)).toHaveLength(0)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    expect(retries(seen)).toHaveLength(1)
    await attempt($, seen)
    expect(retries(seen)).toHaveLength(1)
    expect(seen.logs.some(line => line.includes('Claude is told to try again in 30 seconds (2 of 10)'))).toBe(true)
    // the attempt's own wait counts toward the 30 seconds.
    await seen.clock.advance(29_999 - HOLD)
    expect(retries(seen)).toHaveLength(1)
    await seen.clock.advance(1)
    await settle($, () => retries(seen).length > 1)
    expect(retries(seen)[1]).toContain('(Failure 2 of at most 10 in a row.)')
  })

  test('a retry turn that ends without calling the tool counts as a failure, and is retried', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    expect(seen.logs.some(line => line.includes('the retry turn ended without calling the handoff tool'))).toBe(true)
    await drain(seen, 1)
    expect(retries(seen)[1]).toContain('The handoff failed: the retry turn ended without calling the handoff tool.')
    expect(retries(seen)[1]).toContain('(Failure 2 of at most 10 in a row.)')
  })

  test('Esc in the retry turn stops the retries, and the prompts go back', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]), 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.fills).toEqual([`/compact ${HINT}`])
    await drain(seen)
    expect(retries(seen)).toHaveLength(1)
  })

  // Esc ends the row of refusals; the failure count runs on until a crossing.
  test('after Esc in a retry turn, a later safety refusal asks for both prompts rewritten: it is not a second refusal in a row', async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    await end($, first, 'refusal')
    await flush($)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    await end($, await begin($, retries(seen)[0]), 'aborted')
    await settle($, () => seen.fills.length > 0)
    const later = await begin($, 'later work')
    await arm($)
    await end($, later, 'refusal')
    await flush($)
    // the second failure's retry is spaced 30 seconds; a stop would go at HOLD.
    await seen.clock.advance(30_000)
    await settle($, () => retries(seen).length > 1)
    await drain(seen)
    expect(retries(seen)).toHaveLength(2)
    expect(retries(seen)[1]).toContain('Rewrite both prompts in plain, descriptive wording')
    expect(retries(seen)[1]).toContain('(Failure 2 of at most 10 in a row.)')
  })

  test('an unrelated turn is not a retry turn', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    const ended = () => seen.logs.filter(line => line.includes('the retry turn ended')).length
    await attempt($, seen)
    // failure 1's retry message goes a few seconds after the turn end; a notification's turn starts before its own.
    await prompt($, { kind: 'task-notification' }, 'the build finished')
    await end($, await begin($, 'the build finished'))
    expect(ended()).toBe(0)
    // the retry message's own turn is still the retry turn.
    await end($, await begin($, retries(seen)[0]))
    expect(ended()).toBe(1)
    // failure 2's retry waits 30 seconds; a notification's turn runs first.
    await prompt($, { kind: 'task-notification' }, 'the tests finished')
    await end($, await begin($, 'the tests finished'))
    expect(ended()).toBe(1)
  })

  test('a retry sent after a wait gets its own retry turn too', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    await attempt($, seen)
    // failure 2's retry message comes from the timer.
    await drain(seen, 1)
    expect(retries(seen)).toHaveLength(2)
    await end($, await begin($, retries(seen)[1]))
    await drain(seen, 1)
    expect(retries(seen)[2]).toContain('The handoff failed: the retry turn ended without calling the handoff tool.')
    expect(retries(seen)[2]).toContain('(Failure 3 of at most 10 in a row.)')
  })

  test('after 10 failures in a row, claude is told to stop, and the box is left alone', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    for (let i = 0; i < 10; i++) {
      await attempt($, seen)
      await drain(seen, 1)
    }
    const told = retries(seen)
    expect(told).toHaveLength(10)
    expect(told.slice(0, 9).every(text => text.includes('Try the handoff again'))).toBe(true)
    expect(told[8]).toContain('(Failure 9 of at most 10 in a row.)')
    expect(told[9]).toContain('That makes 10 failures in a row, so stop retrying')
    expect(told[9]).toContain('leave the operator a note')
    expect(seen.logs[seen.logs.indexOf('retention hint:') + 1]).toBe(HINT)
    expect(seen.logs.some(line => line.includes('the prompt box is left alone'))).toBe(true)
    expect(seen.fills).toEqual([])
  })

  test('at the limit, if the message to stop does not enter, the box gets the prompts', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    for (let i = 0; i < 9; i++) {
      await attempt($, seen)
      await drain(seen, 1)
    }
    seen.refuse = 1
    await attempt($, seen)
    await settle($, () => seen.fills.length > 0)
    expect(seen.fills).toEqual([`/compact ${HINT}`])
  })

  test('past the limit, each failure goes straight back', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    for (let i = 0; i < 11; i++) {
      await attempt($, seen)
      await drain(seen, 1)
    }
    expect(retries(seen)[10]).toContain('That makes 11 failures in a row, so stop retrying')
  })

  test('a handoff that crosses resets the count', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    for (let i = 0; i < 9; i++) {
      await attempt($, seen)
      await drain(seen, 1)
    }
    seen.compact = 'compacted'
    await attempt($, seen)
    await settle($, () => seen.submits.some(text => text.startsWith(HEADER)))
    seen.compact = 'skip'
    await attempt($, seen)
    expect(retries(seen)[9]).toContain('(Failure 1 of at most 10 in a row.)')
  })

  test('a crossing settles a retry still waiting', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    await attempt($, seen)
    seen.compact = 'compacted'
    await attempt($, seen)
    await drain(seen)
    expect(retries(seen)).toHaveLength(1)
  })

  test('a stale retry message never enters', async ($, on) => {
    await session($, on)
    const sent = await prompt($, SELF, 'The handoff failed: x. Nothing was compacted. Try the handoff again. (Failure 3 of at most 10 in a row.)')
    expect(sent.drop).toBeDefined()
  })

  test('the session ending resets the count, and stops a waiting retry', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    await attempt($, seen)
    await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
    await drain(seen)
    expect(retries(seen)).toHaveLength(1)
    await attempt($, seen)
    expect(retries(seen)[1]).toContain('(Failure 1 of at most 10 in a row.)')
  })

  test("off stops the retries of claude's own handoff", async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    await attempt($, seen)
    await command($, 'off')
    await drain(seen)
    expect(retries(seen)).toHaveLength(1)
  })

  test('a retry message that is refused gives the handoff back', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    const turnId = await begin($)
    await arm($)
    seen.refuse = 1
    await end($, turnId)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.fills.length > 0)
    expect(seen.fills).toEqual([`/compact ${HINT}`])
    expect(seen.logs.some(line => line.includes('the retry message was refused'))).toBe(true)
  })

  test('a failed abnormal crossing leaves nothing armed', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await end($, turnId)
    expect(seen.compacts).toEqual([])
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
  })

  test('the session ending clears an armed handoff', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
    await end($, turnId)
    expect(seen.compacts).toEqual([])
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam.')
  })
})

describe('handing back', () => {
  // $.ui.log takes one line: live, the engine stores a newline as U+FFFD.
  test('a prompt of several lines goes to the transcript a line per row', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($, { retention_hint: 'line one\n\nline two', continuation_prompt: 'next one\nnext two' })
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    const at = seen.logs.indexOf('retention hint:')
    expect(seen.logs.slice(at, at + 3)).toEqual(['retention hint:', 'line one', 'line two'])
    const next = seen.logs.indexOf('continuation prompt:')
    expect(seen.logs.slice(next, next + 3)).toEqual(['continuation prompt:', 'next one', 'next two'])
    expect(seen.logs.filter(line => line.includes('\n'))).toEqual([])
  })

  test('both prompts go in the transcript, with where the safety copy is', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.logs[seen.logs.indexOf('retention hint:') + 1]).toBe(HINT)
    expect(seen.logs[seen.logs.indexOf('continuation prompt:') + 1]).toBe(NEXT)
    expect(seen.logs.some(line => line.includes('The prompt box holds /compact with the retention hint'))).toBe(true)
    expect(seen.logs).toContain(`Both prompts are also in ${LAST}.`)
  })

  test("in a worktree, the hand-back names the safety copy's full path in the main checkout", async ($, on) => {
    const seen = await session($, on, { worktree: `${ROOT}/.claude/worktrees/side` })
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.files.has(LAST)).toBe(true)
    expect(seen.logs).toContain(`Both prompts are also in ${LAST}.`)
  })

  test("the operator's draft in the prompt box is never replaced", async ($, on) => {
    const seen = await session($, on, { draft: 'a half-typed note' })
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await settle($, () => seen.logs.some(line => line.includes('holds a draft')))
    expect(seen.fills).toEqual([])
    expect(seen.logs.some(line => line.includes('The prompt box holds a draft, so /compact with the retention hint was not put there'))).toBe(true)
  })

  test('a prompt box that does not take the text is reported', async ($, on) => {
    const seen = await session($, on, { isBoxBlocked: true })
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await settle($, () => seen.logs.some(line => line.includes('did not take')))
    // the cause reaches the mod from the engine's own refusal alone; the
    // fixture's is a hook's, which carries none.
    expect(seen.logs.some(line => line.includes('The prompt box did not take /compact with the retention hint.'))).toBe(true)
    expect(seen.fills).toEqual([])
  })

  test('without a safety copy, the hand-back does not claim one', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.logs.some(line => line.includes('The prompt box holds'))).toBe(true)
    expect(seen.logs.some(line => line.includes('Both prompts are also in'))).toBe(false)
  })
})
