import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { PromptOrigin, SessionAppendDoor } from 'claude-code'
import type { Seen } from './harness'
import {
  OWN, HINT, NEXT, HEADER, ROOT, SESSION_ID, SCOUT, session, arm, begin, end, attempt, HOLD, flush, OPERATOR, prompt,
  settle, retries, drain, EARLIER, ESC_DURING_COMPACTION, QUEUE, NO_SESSION_START, IN_FLIGHT, refuse, refusals,
  release, use
} from './harness'

// other input queued at the crossing (a background task's
// notification) starts the first turn after it, and the continuation waits
// behind that turn. the first turn must get the continuation all the same, and
// the queued copy must never enter after it.
describe('the first turn after the crossing', () => {
  // a background task's notification, dequeued while the session is idle: it
  // starts a turn, so it carries no turn id.
  const NOTICE = '<task-notification>the helper finished</task-notification>'
  const TASK: PromptOrigin = { kind: 'task-notification' }
  // the spare copy's drop, as the queue above the mod logs it (the
  // mod logs no line of its own).
  const DROPPED =
    'queue: the continuation did not enter: auto-handoff removed a spare copy of the continuation; the continuation was delivered once, as intended'
  // the turn end's line when a row carried the continuation before it was sent.
  const NOT_SENT = 'the continuation already went with other input, so it is not sent.'

  function notSent(seen: Seen): boolean {
    return seen.logs.some(line => line.includes(NOT_SENT))
  }
  // the continuation as the mod sends it, with no subagent running.
  const CONTINUATION = `${HEADER} What follows is the continuation prompt you wrote for yourself before the compaction:\n\n${NEXT}`

  // the row the engine stored last: the input the model reads.
  function carried(seen: Seen): string {
    return seen.rows.at(-1) ?? ''
  }

  // what the last prompt that entered carried beside it as context.
  function beside(seen: Seen): string {
    return seen.contexts.at(-1)?.join('\n') ?? ''
  }

  // a row the engine stores by another door: a command's record, a plugin's
  // note, a subagent's prompt.
  function row($: Engine, door: SessionAppendDoor, text: string, extra: { type?: 'user' | 'system'; agentId?: string; origin?: PromptOrigin } = {}) {
    return $.session.append({
      message: { type: extra.type ?? 'user', content: [{ type: 'text', text }] },
      door,
      origin: extra.origin ?? { kind: 'engine' },
      uuid: `row-${text}`,
      ...(extra.agentId === undefined ? {} : { agentId: extra.agentId }),
    } as Parameters<Engine['session']['append']>[0])
  }

  // the mod sent the continuation again: its own copy was taken as refused.
  function resent(seen: Seen): boolean {
    return seen.logs.some(line => line.includes('sending it again'))
  }

  // the arming turn ends and crosses; the continuation waits in the queue.
  async function crossQueued($: Engine, seen: Seen) {
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toEqual([])
  }

  test("a notification that starts the first turn after the crossing carries the continuation in its row", { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    await prompt($, TASK, NOTICE)
    // one row: the notification, then the continuation with its lead.
    expect(carried(seen)).toContain(NOTICE)
    expect(carried(seen)).toContain('The auto-handoff plugin: this input started the first turn after the handoff')
    expect(carried(seen)).toContain(CONTINUATION)
    // not beside it as context too, nor on a tool result of the turn it starts.
    expect(beside(seen)).not.toContain(NEXT)
    await begin($, NOTICE)
    expect(await use($)).not.toContain(NEXT)
  })

  test('once a turn got the continuation, the queued copy never enters, and it is not sent again', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    await prompt($, TASK, NOTICE)
    await end($, await begin($, NOTICE))
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
    expect(seen.logs).toContain(DROPPED)
    expect(resent(seen)).toBe(false)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(resent(seen)).toBe(false)
  })

  // live, turn.start's text has the form of the stored row (a command's
  // record, a shell's output row), so the carrying turn may start with the
  // continuation in its text. that start must not clear the record the
  // queued copy's drop reads.
  test('the queued copy is dropped even when the carrying turn starts with the carried row as its text', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain(CONTINUATION)
    await end($, await begin($, carried(seen)))
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
    expect(seen.logs).toContain(DROPPED)
  })

  test('input the engine dequeues as the compaction ends, before the turn end hears it ended, carries it', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    let first = ''
    // live, the engine drains its queue after its SessionStart "compact"
    // hooks, while the mod's own turn-end hook is still at work.
    seen.afterCompact = async () => {
      await prompt($, TASK, NOTICE)
      first = await begin($, NOTICE)
    }
    await crossQueued($, seen)
    expect(seen.afterCompact).toBeUndefined()
    expect(seen.contexts).toHaveLength(1)
    expect(carried(seen)).toContain(CONTINUATION)
    expect(await use($)).not.toContain(NEXT)
    await end($, first)
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
    expect(resent(seen)).toBe(false)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  // at a turn end, live, the carrying turn starts after the turn end's hook
  // (live runs and a probe); at the hold timer's crossing no turn end holds
  // it back, so it may start before the check (not measured live).
  test("at the hold timer's crossing, input dequeued as the compaction ends whose turn starts with the carried row before the check: no copy is sent", { plugins: [IN_FLIGHT, QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    expect(seen.compacts).toEqual([])
    let first = ''
    seen.afterCompact = async () => {
      await prompt($, TASK, NOTICE)
      first = await begin($, carried(seen))
    }
    await seen.clock.advance(HOLD)
    await settle($, () => seen.afterCompact === undefined && first !== '')
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    expect(carried(seen)).toContain(CONTINUATION)
    await end($, first)
    await release($)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([])
    // no copy waited in the queue to be dropped.
    expect(seen.logs).not.toContain(DROPPED)
  })

  test("when the compaction's SessionStart hook does not reach the mod, the turn end marks it, and input carries it", { plugins: [QUEUE, NO_SESSION_START] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain(CONTINUATION)
  })

  test('input from anywhere carries it: a prompt the operator types after the compaction', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    await prompt($, OPERATOR, 'typed after the compaction')
    expect(carried(seen)).toContain(CONTINUATION)
  })

  test('the continuation it carries names the subagents still running at the handoff', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on, { agents: [SCOUT] })
    await crossQueued($, seen)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain('At the handoff, 1 subagent was still running: scan the logs.')
    expect(carried(seen)).toContain(`\n\n${NEXT}`)
  })

  test('input refused before it enters does not use the continuation up', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    // the engine beneath refuses any prompt with DROP in it.
    expect((await prompt($, TASK, 'DROP this notice')).drop).toBeDefined()
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain(CONTINUATION)
  })

  test('a prompt typed during the compaction carries it in its row, and the continuation is not sent', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    seen.during = () => prompt($, OPERATOR, 'typed during the compaction')
    await crossQueued($, seen)
    expect(seen.during).toBeUndefined()
    // its row is stored when the engine dequeues it, after the compaction and
    // before the turn end sends the continuation.
    expect(carried(seen)).toContain('typed during the compaction')
    expect(carried(seen)).toContain(CONTINUATION)
    expect(notSent(seen)).toBe(true)
    const turnId = await begin($, 'typed during the compaction')
    expect(await use($)).not.toContain(NEXT)
    await end($, turnId)
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
    // nothing was queued, so nothing was dropped.
    expect(seen.logs).not.toContain(DROPPED)
    expect(resent(seen)).toBe(false)
  })

  test('a row that carried it before the turn end sent it: the continuation is not sent at all', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    // dequeued after the engine's SessionStart hooks, while the mod's turn
    // end still compacts (every live run).
    seen.afterCompact = () => prompt($, TASK, NOTICE)
    await crossQueued($, seen)
    expect(carried(seen)).toContain(CONTINUATION)
    expect(notSent(seen)).toBe(true)
    expect(seen.logs.some(line => line.includes('sending the continuation'))).toBe(false)
    await end($, await begin($, NOTICE))
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
    expect(seen.logs).not.toContain(DROPPED)
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a prompt typed during the compaction whose turn makes no tool call: the continuation never enters on its own', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    seen.during = () => prompt($, OPERATOR, 'typed during the compaction')
    await crossQueued($, seen)
    expect(carried(seen)).toContain(CONTINUATION)
    await end($, await begin($, 'typed during the compaction'))
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test('a prompt typed over the first turn carries nothing more: the row that started the turn did', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    seen.during = () => prompt($, OPERATOR, 'typed during the compaction')
    await crossQueued($, seen)
    expect(carried(seen)).toContain(CONTINUATION)
    const turnId = await begin($, 'typed during the compaction')
    // typed while that turn runs: folded into it, by door delivery.
    await prompt($, OPERATOR, 'typed over the turn', turnId)
    expect(carried(seen)).toContain('typed over the turn')
    expect(carried(seen)).not.toContain(NEXT)
  })

  test('a command that starts the first turn carries it in its row', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    // a custom prompt command's record, as Claude Code stores it (a probe).
    await row($, 'command', '<command-name>/probe-say</command-name>', { origin: OPERATOR })
    expect(carried(seen)).toContain('<command-name>/probe-say</command-name>')
    expect(carried(seen)).toContain(CONTINUATION)
  })

  test("rows no turn starts from carry nothing: a local command, a plugin command's context; the next prompt carries it", { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    // a local command's record is a system row by door command; a plugin
    // command's context is a note (a probe).
    await row($, 'command', '<command-name>/usage</command-name>', { type: 'system' })
    expect(carried(seen)).not.toContain(NEXT)
    await row($, 'note', 'a plugin command answered with this context')
    expect(carried(seen)).not.toContain(NEXT)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain(CONTINUATION)
  })

  test("a subagent's row carries nothing; the main conversation's next prompt carries it", { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    await row($, 'prompt', 'a prompt to the subagent', { agentId: SCOUT.id })
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain(CONTINUATION)
  })

  test('a row stored while the compaction runs carries nothing; the first stored after it carries it', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    seen.during = () => row($, 'prompt', 'stored while the compaction ran', { origin: TASK })
    await crossQueued($, seen)
    expect(seen.rows.find(text => text.startsWith('stored while the compaction ran'))).not.toContain(NEXT)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain(CONTINUATION)
  })

  test('when the SessionStart mark comes late, a prompt folded into the first turn carries it', { plugins: [QUEUE, NO_SESSION_START] }, async ($, on) => {
    const seen = await session($, on)
    let first = ''
    // dequeued before the turn end marks the compaction done: its row is
    // stored too early to carry the continuation.
    seen.afterCompact = async () => {
      await prompt($, TASK, NOTICE)
      first = await begin($, NOTICE)
    }
    await crossQueued($, seen)
    expect(carried(seen)).not.toContain(NEXT)
    await prompt($, OPERATOR, 'typed over the turn', first)
    expect(carried(seen)).toContain(CONTINUATION)
    await end($, first)
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
  })

  test('a continuation refused at the crossing is not sent again once input carried it', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    // refused at once, and again at once; the next try waits 30 seconds.
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain(CONTINUATION)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.drops).toHaveLength(2)
    expect(seen.logs).not.toContain(DROPPED)
  })

  test('a crossing that input carried resets the failure count', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).toContain(CONTINUATION)
    // the next handoff fails: it is the first failure in a row.
    seen.compact = 'reject'
    await attempt($, seen)
    expect(seen.logs.some(line => line.startsWith('handoff failed') && line.includes('(1 of 10)'))).toBe(true)
  })

  test('a continuation refused 10 times is owed no more: later input carries nothing', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 10
    await end($, turnId)
    await drain(seen)
    expect(seen.drops).toHaveLength(10)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).not.toContain(NEXT)
    // nor the message that says it was lost: its row came first, and a row
    // that carried it would have used it up before the prompt above.
    expect(seen.rows.some(row => row.includes(NEXT))).toBe(false)
  })

  test('when the continuation starts its own turn, later input and tool results carry nothing', async ($, on) => {
    const seen = await session($, on)
    await attempt($, seen)
    expect(seen.submits).toEqual([CONTINUATION])
    // and it does not carry a second copy of itself.
    expect(carried(seen)).not.toContain('The auto-handoff plugin: this input started')
    // a turn the continuation started: the engine may give it no text.
    const turnId = await begin($)
    expect(await use($)).not.toContain(NEXT)
    await end($, turnId)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).not.toContain(NEXT)
  })

  test('a continuation sent again after a wait skips the prompt hook; the turn it starts still ends what is owed', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length >= 2)
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits).toEqual([CONTINUATION])
    // a submit the mod's timer raised skips the mod's own prompt hook, live
    // and in the test engine; its turn begins with its text.
    const own = await begin($, CONTINUATION)
    expect(await use($)).not.toContain(NEXT)
    await end($, own)
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).not.toContain(NEXT)
  })

  test('after Esc during the compaction, later input carries nothing', { plugins: [ESC_DURING_COMPACTION] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await settle($, () => seen.fills.length > 0)
    expect(seen.fills).toEqual([NEXT])
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).not.toContain(NEXT)
    await begin($, NOTICE)
    expect(await use($)).not.toContain(NEXT)
  })

  test('after a compaction that failed, later input carries nothing, even after another compaction', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    expect(retries(seen)).toHaveLength(1)
    // the engine's own compaction runs the SessionStart "compact" hooks.
    seen.compact = 'compacted'
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).not.toContain(NEXT)
    const later = await begin($, NOTICE)
    expect(await use($)).not.toContain(NEXT)
    await end($, later)
  })

  test('after a compaction that was skipped, later input carries nothing, even after another compaction', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    expect(retries(seen)).toHaveLength(1)
    seen.compact = 'compacted'
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).not.toContain(NEXT)
  })

  test('the session ending ends what is owed', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await prompt($, TASK, NOTICE)
    expect(carried(seen)).not.toContain(NEXT)
    await release($)
    await flush($)
  })
})
