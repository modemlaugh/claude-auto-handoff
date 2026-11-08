// a turn end under way. input the engine dequeued as a main turn ended
// starts its turn only after the turn-end hooks have returned, and it passed
// the mod's prompt hook earlier, while the turn ran, so the mod never counted
// it as on its way (live: the prompt dequeued at 53.521, the mod's turn-end
// hook done at 53.557, the prompt's turn.start at 53.558). a message for
// claude that comes due in that window, from a timer or from a callback,
// waits as one the turn end makes does: submitted then, it would wait in the
// queue behind that input's turn.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import {
  OPERATOR, PRESENTATION, HOLD, LONG_LIMIT, ESC_NEXT, acrossReload, arm, attempt, begin, drain, end, escNext, flush, offElsewhere, prompt,
  retries, session, settle, subagentBegins, use,
} from './harness'
import { engineClears } from './clear-shared'

// two hooks above the mod, at the next main turn end once /turn-end-late
// arms them. the upper one settles at once, as at Esc, and the engine goes on
// without the hooks beneath it; the lower one waits for that abort, and only
// then passes the turn end on, so the mod's hook begins with its signal
// already aborted. the kit allows that call: the lower hook has not settled,
// it lingers (a call from a hook that has settled is refused: "next() after
// it settled"). a plugin runs in a scope of its own, so each is armed by a
// command.
const SETTLES_FIRST: Plugin = {
  name: 'settles-first',
  tier: 'prepend',
  register(on) {
    let isArmed = false
    on('command.run', { command: 'turn-end-late' }, (_$, e, next) => {
      isArmed = true
      return next(e)
    })
    on('turn.complete', (_$, e, next) => {
      if (!isArmed || e.agentId !== undefined) return next(e)
      isArmed = false
      void next(e).catch(() => undefined)
      return { text: e.answer }
    })
  },
}
const PASSES_ON_LATE: Plugin = {
  name: 'passes-on-late',
  tier: 'prepend',
  register(on) {
    let isArmed = false
    on('command.run', { command: 'turn-end-late' }, () => {
      isArmed = true
      return { text: '' }
    })
    on('turn.complete', async (_$, e, next) => {
      if (!isArmed || e.agentId !== undefined) return next(e)
      isArmed = false
      if (!next.signal.aborted) await new Promise<void>(resolve => next.signal.addEventListener('abort', () => resolve(), { once: true }))
      return next(e)
    })
  },
}

function turnEndLate($: Engine) {
  return $.command.run({ command: 'turn-end-late', args: '', origin: OPERATOR, presentation: PRESENTATION })
}

// a prompt typed after the last tool call of a running turn: it passed the
// prompt hooks at once with that turn's id, and the engine dequeues it as
// that turn ends.
const TYPED_OVER = 'typed after the last tool call'

// a task's notice queued over a running turn, dequeued as that turn ends.
// unlike the operator's prompt, it carries no owed continuation.
const NOTICE = 'a background task finished'

// the wait before the second try of a failed handoff.
const SECOND_TRY = 30_000

// the wait before the tenth send of a refused continuation, after the ninth.
const TENTH_SEND = 600_000

describe('a turn end under way', () => {
  test("a held message whose timer fires while the end of a turn a prompt was typed over is at work, after it cleared the turn, is not sent then: it rides on the turn that prompt starts", async ($, on) => {
    const seen = await session($, on)
    const armed = await begin($)
    await arm($)
    offElsewhere(seen)
    await end($, armed)
    await flush($)
    expect(seen.submits).toEqual([])
    // the message timer is due a few seconds after that end.
    const busy = await begin($, 'other work')
    await prompt($, OPERATOR, TYPED_OVER, busy)
    seen.inUsage = () => seen.clock.advance(HOLD)
    await end($, busy)
    await flush($)
    expect(seen.inUsage).toBeUndefined()
    expect(seen.submits).toEqual([])
    await begin($, TYPED_OVER)
    expect(await use($)).toContain('Your handoff was cancelled')
    await drain(seen)
    expect(seen.submits).toEqual([])
  })

  test("a retry whose timer fires once the end of a turn a prompt was typed over has returned, before that prompt's turn starts, is not sent then: it rides on that turn", async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    // the retry's turn ends without calling the tool: the next try waits.
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(SECOND_TRY - 1)
    await flush($)
    await prompt($, OPERATOR, TYPED_OVER, busy)
    await end($, busy)
    await flush($)
    // the retry comes due 1 ms after the turn-end hooks returned, when the
    // typed prompt's turn starts (live).
    await seen.clock.advance(1)
    await flush($)
    expect(retries(seen)).toHaveLength(1)
    await begin($, TYPED_OVER)
    await seen.clock.advance(HOLD)
    await flush($)
    expect(await use($)).toContain('Try the handoff again')
    expect(retries(seen)).toHaveLength(1)
  })

  test('the message after a lost continuation, whose last refusal comes back while the end of a turn a notice was queued over is at work, rides on the turn that notice starts', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    const armed = await begin($)
    await arm($)
    seen.refuse = 10
    await end($, armed)
    await flush($)
    for (let i = 0; i < 400 && seen.drops.length < 9; i++) await seen.clock.advance(10_000)
    expect(seen.drops).toHaveLength(9)
    const busy = await begin($, 'other work')
    await prompt($, { kind: 'task-notification' }, NOTICE, busy)
    seen.inUsage = () => seen.clock.advance(TENTH_SEND)
    await end($, busy)
    await flush($)
    expect(seen.inUsage).toBeUndefined()
    expect(seen.drops).toHaveLength(10)
    expect(seen.submits).toEqual([])
    await begin($, NOTICE)
    expect(await use($)).toContain('Your continuation prompt could not be delivered')
    expect(seen.submits).toEqual([])
  })

  test('a retry whose timer fires just after a turn end with nothing on its way waits a few seconds, and goes when no turn has started', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    await seen.clock.advance(SECOND_TRY - 1)
    await flush($)
    await end($, busy)
    await flush($)
    await seen.clock.advance(1)
    await flush($)
    // the engine may still start the turn of input it dequeued at that end.
    expect(retries(seen)).toHaveLength(1)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 1)
    expect(retries(seen)).toHaveLength(2)
  })

  // a subagent's run is a turn of its own: its end is no main turn end, and
  // the engine dequeues nothing there.
  test("a retry whose timer fires just after a background subagent's turn ends, with no main turn running, goes at once", async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    const busy = await begin($, 'other work')
    const sub = await subagentBegins($)
    await end($, busy)
    await flush($)
    await seen.clock.advance(SECOND_TRY - 1)
    await flush($)
    await end($, sub, 'answer', 'agent-1')
    await flush($)
    await seen.clock.advance(1)
    await settle($, () => retries(seen).length > 1)
    expect(retries(seen)).toHaveLength(2)
  })

  // a turn end the engine went on without (a hook above settled first, as at
  // Esc), whose own hook then waits for good on a compaction that never
  // answers: the engine's dispatch is over, so its record ends a moment
  // later, and a message for claude is not held for good.
  test('a retry whose timer fires after the engine went on without a turn end whose compaction never answers goes then', { plugins: [ESC_NEXT] }, async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    // the retry's turn ends without calling the tool: the next try waits.
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    seen.compact = 'compacted'
    const busy = await begin($, 'other work')
    await arm($)
    await escNext($, 'during')
    seen.during = () => new Promise(() => {})
    await end($, busy)
    await flush($)
    expect(seen.compacts).toHaveLength(2)
    expect(retries(seen)).toHaveLength(1)
    await seen.clock.advance(SECOND_TRY)
    await settle($, () => retries(seen).length > 1)
    expect(retries(seen)).toHaveLength(2)
  })

  // the same, when the engine went on before the mod's hook began: a hook
  // above passed the turn end on only after the dispatch was abandoned, so
  // the signal was already aborted, and no abort is to come.
  test("a held message whose timer fires after the engine went on without a turn end before the mod's hook began, a hook that then waits for good, goes then", { plugins: [SETTLES_FIRST, PASSES_ON_LATE] }, async ($, on) => {
    const seen = await session($, on)
    const armed = await begin($)
    await arm($)
    offElsewhere(seen)
    await end($, armed)
    await flush($)
    expect(seen.submits).toEqual([])
    const busy = await begin($, 'other work')
    await turnEndLate($)
    seen.inUsage = () => new Promise(() => {})
    await end($, busy)
    await flush($)
    // the mod's hook began, and waits on its read of the context's usage.
    expect(seen.inUsage).toBeUndefined()
    expect(seen.submits).toEqual([])
    await seen.clock.advance(HOLD)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits.filter(text => text.startsWith('Your handoff was cancelled'))).toHaveLength(1)
  })

  // an earlier turn end the engine went on without, whose own hook returns
  // late, while a later turn end's hook is at work: the record is the later
  // one's, and only its own end ends it.
  test("an earlier turn end's hook that returns late, while the end of a turn a prompt was typed over is at work, leaves that turn end's record: a held message rides on the prompt's turn", { plugins: [ESC_NEXT] }, async ($, on) => {
    const seen = await session($, on)
    const armed = await begin($)
    await arm($)
    offElsewhere(seen)
    await end($, armed)
    await flush($)
    // the earlier turn end: the engine goes on without it, and its hook waits.
    const early = await begin($, 'other work')
    let releaseEarly = () => {}
    await escNext($, 'before')
    seen.inUsage = () => new Promise<void>(resolve => (releaseEarly = resolve))
    await end($, early)
    await flush($)
    expect(seen.inUsage).toBeUndefined()
    // the later turn end: inside its hook, the earlier one returns, then the
    // message timer comes due.
    const busy = await begin($, 'more work')
    await prompt($, OPERATOR, TYPED_OVER, busy)
    seen.inUsage = async () => {
      releaseEarly()
      await seen.clock.settle()
      await seen.clock.advance(HOLD)
    }
    await end($, busy)
    await flush($)
    expect(seen.inUsage).toBeUndefined()
    expect(seen.submits).toEqual([])
    await begin($, TYPED_OVER)
    expect(await use($)).toContain('Your handoff was cancelled')
  })

  // module variables last through a /clear: a turn end's timer from the
  // conversation that ended must not end the record of a turn end of the one
  // that follows.
  test("a turn end's timer from before a /clear, due while a turn end after it is at work, leaves that turn end's record: the retry it makes waits", async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await end($, await begin($, 'before the clear'))
    await engineClears($)
    const turnId = await begin($)
    await arm($)
    seen.inUsage = () => seen.clock.advance(1_000)
    await end($, turnId)
    await flush($)
    expect(seen.inUsage).toBeUndefined()
    expect(seen.compacts).toHaveLength(1)
    expect(retries(seen)).toEqual([])
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    expect(retries(seen)).toHaveLength(1)
  })

  // a reload of the mod comes as a turn ends; one in this window starts the
  // module over with no turn end under way, so nothing it held stays held.
  acrossReload(
    "a reload of the mod in a turn end's window leaves no turn end behind: a retry due then goes",
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept, compact: 'reject' })
      await attempt($, seen)
      await end($, await begin($, retries(seen)[0]))
      await flush($)
      const busy = await begin($, 'other work')
      await seen.clock.advance(SECOND_TRY - 1)
      await flush($)
      await end($, busy)
      await flush($)
      expect(retries(seen)).toHaveLength(1)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept, compact: 'reject' })
      // at once, or a few seconds later: never held for good.
      await seen.clock.advance(2 * HOLD)
      await settle($, () => retries(seen).length > 0)
      expect(retries(seen)).toHaveLength(1)
    },
  )
})
