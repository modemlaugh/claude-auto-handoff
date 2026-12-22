// what holds a correction of the auto-compact window back, and what lets it
// go again, at the edges that the other files of this name leave: a step of a
// handoff that has begun and is in no record yet, a continuation that a
// reload finds, that waits behind another turn or that goes nowhere, two
// checks at once, and a call of the check's own that fails.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { OwedContinuation } from '../types'
import {
  HEADER, IN_FLIGHT, NEXT, OPERATOR, OWN, ROOT, SESSION_ID, acrossReload, arm, begin, beside, command, drain, end, flush, prompt, refusals, refuse,
  settle, use,
} from './harness'
import type { Kept, Seen } from './harness'
import { CLEARED, armedClear, engineClears, start } from './clear-shared'
import { asked, idleSession } from './idle-shared'
import {
  DEFAULT_400, ENV_400, FULL, HELD, NOT_HELD, SAVED_400, corrections, lines, model, opened, resize, settled, soon, turn,
} from './auto-compact-shared'

const NOTICE = '<task-notification>the helper finished</task-notification>'

// what a test holds back until it opens the gate.
function gate(): { isPassed: Promise<void>; opens: () => void } {
  let opens = () => {}
  const isPassed = new Promise<void>(resolve => (opens = resolve))
  return { isPassed, opens: () => opens() }
}

// a turn arms a handoff and ends.
async function handsOff($: Engine) {
  const turnId = await begin($)
  await arm($)
  await end($, turnId)
  await flush($)
}

// an idle handoff that compacted: its continuation waits for the next input.
async function idleHandoff($: Engine, seen: Seen) {
  const turnId = await asked($, seen)
  resize(seen, SAVED_400)
  await arm($)
  await end($, turnId)
  await soon($, seen)
  expect(seen.compacts).toEqual([OWN])
  expect(seen.ran).toEqual([])
}

// the next plain read of the context's usage is held: the crossing makes one
// before the continuation is owed.
function holdsUsage(seen: Seen): { hasStarted: () => boolean; opens: () => void } {
  const { isPassed, opens } = gate()
  let isHeld = false
  seen.inUsage = () => {
    isHeld = true
    return isPassed
  }
  return { hasStarted: () => isHeld, opens }
}

describe('the auto-compact window beside a step of a handoff that no record shows yet', () => {
  test('a check that begins while the arm is being written: no command; the end of the turn that carries the continuation corrects', async ($, on) => {
    let inWrite: (() => Promise<unknown>) | undefined
    on('state.set', { plugin: 'auto-handoff', key: 'pending' }, async (_$, e, next) => {
      const inside = inWrite
      inWrite = undefined
      await inside?.()
      return next(e)
    })
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    const turnId = await begin($, 'some work')
    await model($, seen)
    let asks = 0
    inWrite = async () => {
      const before = seen.breakdowns
      await soon($, seen)
      asks = seen.breakdowns - before
    }
    expect(String((await arm($)).result)).toMatch(/^Armed\./)
    // the check ran to its end inside the write.
    expect(asks).toBe(1)
    expect(seen.ran).toEqual([])
    await end($, turnId)
    await flush($)
    await end($, await begin($, seen.submits.at(-1)))
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('a held-over handoff that crosses from its timer, before it compacts: no command', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    await refuse($)
    await handsOff($)
    await soon($, seen)
    const crossing = holdsUsage(seen)
    await seen.clock.advance(5_000)
    expect(crossing.hasStarted()).toBe(true)
    await model($, seen)
    await soon($, seen)
    expect(seen.compacts).toEqual([])
    expect(seen.ran).toEqual([])
    crossing.opens()
    await settle($, () => seen.submits.length === 1)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.ran).toEqual([])
  })

  test('a clear that never came, before the handoff compacts instead: no command', async ($, on) => {
    const seen = await start($, on)
    await soon($, seen)
    resize(seen, SAVED_400)
    seen.clear = 'hangs'
    await armedClear($)
    const crossing = holdsUsage(seen)
    // the wait for the /clear ends.
    await seen.clock.advance(60_000)
    expect(crossing.hasStarted()).toBe(true)
    await model($, seen)
    await soon($, seen)
    expect(seen.compacts).toEqual([])
    expect(corrections(seen)).toEqual([])
    crossing.opens()
    await settle($, () => seen.submits.length === 1)
    expect(seen.compacts).toEqual([OWN])
    expect(corrections(seen)).toEqual([])
  })
})

describe('the auto-compact window while a continuation is on its way', () => {
  test("a turn that a task's notice starts first does not carry it: nothing runs in that turn; the next input's turn, which carries it, corrects", async ($, on) => {
    const seen = await idleSession($, on)
    await idleHandoff($, seen)
    await prompt($, { kind: 'task-notification' }, NOTICE)
    await begin($, NOTICE)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await prompt($, OPERATOR, 'back again')
    expect(beside(seen, 'back again')).toContain(NEXT)
    await begin($, 'back again')
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  // the copy goes from a callback, past the mod's prompt hook, and can wait
  // in the engine's queue behind another turn.
  test('a copy sent again after a refusal, with another turn first: nothing runs in that turn; the turn the copy starts corrects', async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    seen.refuse = 1
    await handsOff($)
    await settle($, () => seen.submits.length === 1)
    const other = await begin($, NOTICE)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await end($, other)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await begin($, seen.submits[0])
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('a continuation refused 10 times is let go: the next moment corrects, with no turn between', async ($, on) => {
    const seen = await settled($, on)
    seen.refuse = 10
    await handsOff($)
    await drain(seen)
    expect(seen.drops).toHaveLength(10)
    resize(seen, SAVED_400)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test("the operator's /clear before the next input ends it: the start after the /clear corrects", async ($, on) => {
    const seen = await idleSession($, on)
    await idleHandoff($, seen)
    await engineClears($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

// the record of the owed continuation in the kept state, as the test edits it.
function editOwed(kept: Kept, change: Partial<OwedContinuation>) {
  const [at, held] = [...kept.state].find(([key]) => key.includes('owed')) ?? []
  if (at === undefined || held === undefined) throw new Error('no owed record was kept')
  kept.state.set(at, { ...held, value: { ...(held.value as OwedContinuation), ...change } })
}

describe('the auto-compact window over a reload of the mod in a handoff', () => {
  acrossReload(
    'a continuation that waits for the next input: nothing runs before the turn that carries it, whose end corrects',
    {},
    async ($, on, kept) => {
      const seen = await idleSession($, on, { kept })
      await idleHandoff($, seen)
      return seen
    },
    async ($, on, kept) => {
      const seen = await opened($, on, SAVED_400, { kept })
      await soon($, seen)
      expect(seen.breakdowns).toBe(1)
      expect(seen.ran).toEqual([])
      await prompt($, OPERATOR, 'back again')
      expect(beside(seen, 'back again')).toContain(NEXT)
      await end($, await begin($, 'back again'))
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
    },
  )

  acrossReload(
    'a continuation that a prompt on its way had claimed: nothing runs before the turn that carries it',
    {},
    async ($, on, kept) => {
      const seen = await idleSession($, on, { kept })
      await idleHandoff($, seen)
      return seen
    },
    async ($, on, kept) => {
      editOwed(kept, { isGiven: true, isClaimed: true })
      const seen = await opened($, on, SAVED_400, { kept })
      await soon($, seen)
      expect(seen.breakdowns).toBe(1)
      expect(seen.ran).toEqual([])
      await seen.clock.advance(5_000)
      await settle($, () => seen.submits.length === 1)
      expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
      await end($, await begin($, seen.submits[0]))
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
    },
  )

  acrossReload(
    'a continuation that other input carried before it: the start corrects',
    {},
    async ($, on, kept) => {
      const seen = await idleSession($, on, { kept })
      await idleHandoff($, seen)
      return seen
    },
    async ($, on, kept) => {
      editOwed(kept, { isGiven: true })
      const seen = await opened($, on, SAVED_400, { kept })
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
    },
  )

  acrossReload(
    'a held-over handoff that crosses from its timer, before it compacts: no command',
    { plugins: [IN_FLIGHT] },
    async ($, on, kept) => {
      const seen = await opened($, on, SAVED_400, { kept })
      await refuse($)
      await handsOff($)
      expect(refusals(seen)).toBe(1)
      return seen
    },
    async ($, on, kept) => {
      const seen = await opened($, on, SAVED_400, { kept })
      await soon($, seen)
      expect(seen.ran).toEqual([])
      const crossing = holdsUsage(seen)
      await seen.clock.advance(5_000)
      expect(crossing.hasStarted()).toBe(true)
      await model($, seen)
      await soon($, seen)
      expect(seen.compacts).toEqual([])
      expect(seen.ran).toEqual([])
      crossing.opens()
      await settle($, () => seen.submits.length === 1)
      expect(seen.compacts).toEqual([OWN])
      expect(seen.ran).toEqual([])
    },
  )

  acrossReload(
    'an armed handoff: nothing runs',
    {},
    async ($, on, kept) => {
      const seen = await opened($, on, SAVED_400, { kept })
      await begin($, 'some work')
      await arm($)
      return seen
    },
    async ($, on, kept) => {
      const seen = await opened($, on, SAVED_400, { kept })
      await soon($, seen)
      expect(seen.breakdowns).toBe(1)
      expect(seen.ran).toEqual([])
    },
  )
})

describe("the check of the auto-compact window", () => {
  test('two moments close together bring one check, after the second', async ($, on) => {
    const seen = await settled($, on)
    const before = seen.breakdowns
    await model($, seen)
    await seen.clock.advance(1_000)
    await turn($)
    await seen.clock.advance(1_000)
    expect(seen.breakdowns).toBe(before)
    await soon($, seen)
    expect(seen.breakdowns).toBe(before + 1)
  })

  test('/auto-handoff default off is no moment, in a project that is on by its own setting; default on is one', async ($, on) => {
    const seen = await settled($, on)
    await command($, 'on')
    await soon($, seen)
    const before = seen.breakdowns
    await command($, 'default off')
    await soon($, seen)
    expect(seen.breakdowns).toBe(before)
    await command($, 'default on')
    await soon($, seen)
    expect(seen.breakdowns).toBe(before + 1)
  })

  test('Claude Code fails to give the size: nothing is said, and the next moment corrects', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    const said = [...seen.logs]
    seen.inBreakdown = () => Promise.reject(new Error('no size in the test'))
    await soon($, seen)
    expect(seen.ran).toEqual([])
    expect(seen.logs).toEqual(said)
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('at a smaller size, with no response yet, a tool result carries no note on the context', async ($, on) => {
    const seen = await opened($, on, ENV_400)
    await soon($, seen)
    await begin($, 'some work')
    expect(await use($)).toBe('')
    // its partner: with a response, it does.
    seen.usage = { window: 1_000_000, tokens: 260_000, percent: 26 }
    expect(await use($)).toContain("You're at 65% context usage")
  })

  test('a check whose read outlasts the next one brings no second command', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    seen.autocompact = 'hangs'
    const first = gate()
    seen.inBreakdown = () => first.isPassed
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    first.opens()
    await flush($)
    expect(seen.ran).toEqual([FULL])
    await seen.finishAutocompact('sets')
    expect(lines(seen)).toEqual([HELD])
  })

  test('the session ends: the check that waited does not run', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    await $.session.end({ reason: 'other', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await soon($, seen)
    expect(seen.breakdowns).toBe(0)
    expect(seen.ran).toEqual([])
    // its partner: the session starts again, and its check runs.
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('the session ends and starts again in the same process: a model whose correction did not hold is not tried again', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'overridden'
    await soon($, seen)
    expect(lines(seen)).toEqual([NOT_HELD])
    await $.session.end({ reason: 'other', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([NOT_HELD])
  })

  test('no word from Claude Code on the size after the command: nothing is said or remembered, and the next moment tries again', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    seen.isBreakdownMissing = true
    await seen.finishAutocompact('overridden')
    expect(lines(seen)).toEqual([])
    seen.isBreakdownMissing = false
    seen.autocompact = 'sets'
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  test('a /clear crossing whose note of the size cannot be written still gives the cleared conversation its continuation', async ($, on) => {
    let isRefusing = false
    on('state.set', { plugin: 'auto-handoff', key: 'windowNotes' }, async (_$, e, next) =>
      isRefusing ? ({ deny: 'the write failed in the test' } as never) : next(e))
    const seen = await start($, on)
    resize(seen, DEFAULT_400)
    seen.autocompact = 'overridden'
    await soon($, seen)
    expect(lines(seen)).toEqual([NOT_HELD])
    await armedClear($)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    isRefusing = true
    await $.classic.SessionStart({ source: 'clear', session_id: 'session-2', cwd: ROOT } as Parameters<Engine['classic']['SessionStart']>[0])
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
  })
})
