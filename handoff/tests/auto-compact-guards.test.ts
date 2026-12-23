// what holds a correction of the auto-compact window back, and what lets it
// go again, at the edges that the other files of this name leave: a step of a
// handoff that has begun and is in no record yet, a continuation that a
// reload finds, that waits behind another turn or that goes nowhere, two
// checks at once, a call of the check's own that fails, a moment whose own
// work takes longer than the check waits, a step that throws, and a /model
// while auto-handoff is off.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { OwedContinuation } from '../types'
import {
  HEADER, IN_FLIGHT, NEXT, OPERATOR, OWN, ROOT, SESSION_ID, acrossReload, arm, begin, beside, command, drain, end, flush, overheard, prompt, refusals,
  refuse, settle, switchLine, use,
} from './harness'
import type { HostCalls, Kept, Seen } from './harness'
import { CLEARED, armedClear, engineClears, start } from './clear-shared'
import { asked, idleSession } from './idle-shared'
import {
  DEFAULT_400, ENV_400, FULL, HELD, MOMENTS, NOT_HELD, SAVED_400, SONNET, corrections, lines, model, opened, resize, settled, soon, turn,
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
  test("a turn that a task's notice starts with it beside the notice corrects", async ($, on) => {
    const seen = await idleSession($, on)
    await idleHandoff($, seen)
    await prompt($, { kind: 'task-notification' }, NOTICE)
    expect(beside(seen, NOTICE)).toContain(NEXT)
    await begin($, NOTICE)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  // the notice passed the mod's prompt hook before the compaction was done.
  test("a turn that a task's notice starts without it: nothing runs in that turn; the next input's turn, which carries it, corrects", async ($, on) => {
    const seen = await idleSession($, on)
    await idleHandoff($, seen)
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

// the check waits 1.5 seconds after its moment, and the work of a moment can
// take longer: a slow disk, a slow hook, a handoff's compaction. a check that
// came inside that work would find the setting not yet saved or a handoff's
// step under way, or run its command inside a hook, which Claude Code refuses,
// and nothing would come after it.
describe('the auto-compact window at a moment whose own work takes 10 seconds', () => {
  const START: (typeof MOMENTS)[number] = [
    "the session's start",
    async $ => {
      await $.session.end({ reason: 'other', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
      await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    },
  ]
  const TURNED_ON: typeof MOMENTS = [
    ['/auto-handoff on', $ => command($, 'on')],
    ['/auto-handoff default on', $ => command($, 'default on')],
  ]
  // the calls that take the time: `slow` of the moment's work, by name, once.
  const cases: [string, (typeof MOMENTS)[number][1], string[], { store?: Record<string, unknown> }][] = [
    ...[START, ...MOMENTS].map(([what, comes]) => [what, comes, ['tool.register', 'session.root', 'command.run', 'turn.complete'], {}] as (typeof cases)[number]),
    ...TURNED_ON.map(([what, comes]) => [what, comes, ['store.set'], { store: { 'default-setting': { enabled: false } } }] as (typeof cases)[number]),
  ]
  for (const [what, comes, slow, options] of cases) {
    test(`${what}: nothing runs inside that work, and the check comes after it`, async ($, on) => {
      const calls: HostCalls = {}
      const seen = await settled($, overheard(on, calls), options)
      resize(seen, SAVED_400)
      let isSlow = false
      calls.inside = async name => {
        if (!slow.includes(name)) return
        calls.inside = undefined
        isSlow = true
        await seen.clock.advance(10_000)
      }
      await comes($, seen)
      expect(isSlow).toBe(true)
      await flush($)
      expect(seen.ran).toEqual([])
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
    })
  }

  // a handoff that failed holds nothing back, so the end of its turn is the
  // moment that corrects.
  test("a main turn's end whose handoff compacts for 10 seconds and fails: the check comes after it", async ($, on) => {
    const seen = await settled($, on, { compact: 'skip' })
    resize(seen, SAVED_400)
    seen.during = () => seen.clock.advance(10_000)
    await handsOff($)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

describe('the auto-compact window after a step that throws', () => {
  test('the write of the arm fails: the end of that turn corrects', async ($, on) => {
    let isRefusing = false
    on('state.set', { plugin: 'auto-handoff', key: 'pending' }, async (_$, e, next) =>
      isRefusing ? ({ deny: 'the write failed in the test' } as never) : next(e))
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    const turnId = await begin($, 'some work')
    isRefusing = true
    // how the call ends is the engine's matter: it armed nothing.
    const armed = await arm($).then(one => String(one.result), () => '')
    isRefusing = false
    expect(armed).not.toMatch(/^Armed\./)
    await end($, turnId)
    await soon($, seen)
    expect(seen.compacts).toEqual([])
    expect(seen.ran).toEqual([FULL])
  })

  test("the turn end's own work fails: that turn end is a moment all the same", async ($, on) => {
    let refused = 0
    let isRefusing = false
    on('state.get', { plugin: 'auto-handoff', key: 'pending' }, async (_$, e, next) => {
      if (!isRefusing) return next(e)
      refused += 1
      return { deny: 'the read failed in the test' } as never
    })
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    const turnId = await begin($, 'some work')
    isRefusing = true
    await end($, turnId).catch(() => undefined)
    isRefusing = false
    expect(refused).toBeGreaterThan(0)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('the read after the command fails: nothing is said, and the next moment tries again', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    seen.inBreakdown = () => Promise.reject(new Error('no size in the test'))
    await seen.finishAutocompact('overridden')
    expect(lines(seen)).toEqual([])
    seen.autocompact = 'sets'
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
    expect(lines(seen)).toEqual([HELD])
  })
})

describe('the size the context is counted against while auto-handoff is off', () => {
  const OF_400 = '(268K of 400K tokens)'
  const OF_1M = '(268K of 1000K tokens)'

  async function gauge($: Engine, seen: Seen): Promise<string> {
    seen.usage = { window: 1_000_000, tokens: 268_000, percent: 27 }
    await prompt($, OPERATOR)
    return seen.contexts.at(-1)?.find(text => text.startsWith('[Context gauge]')) ?? ''
  }

  // 400K that no command moves, read while auto-handoff was on; then off.
  async function offAt400($: Engine, seen: Seen) {
    await soon($, seen)
    await command($, 'off')
    expect(await gauge($, seen)).toContain(OF_400)
  }

  test("after a /model, the last read is another model's: the gauge counts against the window; turned on again, against the size read then", async ($, on) => {
    const seen = await opened($, on, ENV_400)
    await offAt400($, seen)
    const before = seen.breakdowns
    await model($, seen, { raw: 1_000_000, source: 'settings', model: SONNET })
    await soon($, seen)
    expect(seen.breakdowns).toBe(before)
    expect(await gauge($, seen)).toContain(OF_1M)
    resize(seen, ENV_400)
    await command($, 'on')
    await soon($, seen)
    expect(await gauge($, seen)).toContain(OF_400)
  })

  test('auto-handoff turned off right after the /model, before its check: the same', async ($, on) => {
    const seen = await opened($, on, ENV_400)
    await soon($, seen)
    await model($, seen, { raw: 1_000_000, source: 'settings', model: SONNET })
    await command($, 'off')
    await soon($, seen)
    expect(await gauge($, seen)).toContain(OF_1M)
  })

  test('with no /model, the last read stays, over a turn and a /clear', async ($, on) => {
    const seen = await opened($, on, ENV_400)
    await offAt400($, seen)
    await turn($)
    await soon($, seen)
    expect(await gauge($, seen)).toContain(OF_400)
    // a cleared conversation has no reading yet; the ceiling shows the size.
    await engineClears($)
    await soon($, seen)
    expect(await switchLine($)).toContain('65% of the window (260K)')
  })

  test('a /model whose own check read the size, and then off: that read stays', async ($, on) => {
    const seen = await opened($, on, ENV_400)
    await soon($, seen)
    await model($, seen)
    await offAt400($, seen)
    await turn($)
    await soon($, seen)
    expect(await gauge($, seen)).toContain(OF_400)
  })
})
