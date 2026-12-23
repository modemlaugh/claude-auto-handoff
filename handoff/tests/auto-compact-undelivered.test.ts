// when a handoff's continuation counts as with claude, for a correction of
// the auto-compact window, at the edges that auto-compact-delivered.test.ts
// and auto-compact-guards.test.ts leave: a continuation that reaches claude
// inside a turn that runs already, one that goes with a /goal set again after
// a clear, over a reload of the mod, and a correction that ends inside the
// crossing.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { NEXT, OPERATOR, OWN, QUEUE, TRANSCRIPT, acrossReload, arm, begin, beside, end, flush, goalRow, prompt, release, settle } from './harness'
import type { Kept, Options, Seen } from './harness'
import { GOAL_A, armedClear, engineClears, start } from './clear-shared'
import { asked, idleSession } from './idle-shared'
import { DEFAULT_400, FULL, HELD, SAVED_400, corrections, lines, model, opened, resize, settled, soon } from './auto-compact-shared'

const NOTICE = '<task-notification>the helper finished</task-notification>'

// a moment, and the time within which its check is done.
async function moment($: Engine, seen: Seen) {
  await model($, seen)
  await soon($, seen)
}

// an idle handoff that compacted: its continuation waits for the next input.
async function idleHandoff($: Engine, on: On): Promise<Seen> {
  const seen = await idleSession($, on)
  const turnId = await asked($, seen)
  resize(seen, SAVED_400)
  await arm($)
  await end($, turnId)
  await soon($, seen)
  expect(seen.compacts).toEqual([OWN])
  expect(seen.ran).toEqual([])
  return seen
}

// a turn that a task's notice starts without the continuation: the notice
// passed the mod's prompt hook before the compaction was done.
async function noticed($: Engine): Promise<string> {
  return begin($, NOTICE)
}

// the row that holds `text` carries the continuation too.
function carries(seen: Seen, text: string): boolean {
  return seen.rows.some(row => row.includes(text) && row.includes(NEXT))
}

describe('the auto-compact window when the continuation reaches claude inside a turn that runs already', () => {
  test('after an idle handoff, on what the person types into that turn: nothing before it, and the end of that turn corrects', async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await noticed($)
    await moment($, seen)
    expect(seen.ran).toEqual([])
    await prompt($, OPERATOR, 'back again', turnId)
    expect(carries(seen, 'back again')).toBe(true)
    await end($, turnId)
    await flush($)
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('after a compaction whose continuation was refused and waits to go again: the same', async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    seen.refuse = 2
    const first = await begin($, 'some work')
    await arm($)
    await end($, first)
    await settle($, () => seen.drops.length === 2)
    const turnId = await noticed($)
    await prompt($, OPERATOR, 'also look at b.txt', turnId)
    expect(carries(seen, 'also look at b.txt')).toBe(true)
    await end($, turnId)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('a moment inside that turn, once the continuation is in it, corrects', async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await noticed($)
    await prompt($, OPERATOR, 'back again', turnId)
    await moment($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  // the partner of the tests above: a row that starts a turn of its own is
  // stored before that turn starts.
  test('a row that carries the continuation ahead of its own turn: nothing before that turn starts; a moment inside it corrects', async ($, on) => {
    const seen = await idleHandoff($, on)
    await $.session.append({
      message: { type: 'user', content: [{ type: 'text', text: 'back again' }] },
      door: 'prompt',
      origin: OPERATOR,
      uuid: 'row-back-again',
    } as Parameters<Engine['session']['append']>[0])
    expect(carries(seen, 'back again')).toBe(true)
    await moment($, seen)
    expect(seen.ran).toEqual([])
    await begin($, 'back again')
    await moment($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

// a notice took the continuation beside it, and another turn started while
// that notice was still on its way. it does not enter, so claude does not
// have the continuation yet.
describe('the auto-compact window when a notice that took the continuation does not enter', () => {
  test('after a turn that started meanwhile: nothing runs until the turn that brings the continuation', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    const first = await begin($, 'some work')
    await arm($)
    await end($, first)
    await flush($)
    const dropped = '<task-notification>DROP the helper finished</task-notification>'
    let open = () => {}
    seen.gates.set(dropped, new Promise<void>(resolve => (open = resolve)))
    const notice = prompt($, { kind: 'task-notification' }, dropped)
    await flush($)
    const turnId = await begin($, 'a turn the mod did not start')
    open()
    expect((await notice).drop).toBeDefined()
    await end($, turnId)
    await soon($, seen)
    await moment($, seen)
    expect(seen.ran).toEqual([])
    await release($)
    await flush($)
    await begin($, seen.submits.at(-1) ?? '')
    await moment($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test("after a later handoff whose continuation reached claude with the operator's input: the earlier notice's refusal holds nothing back", async ($, on) => {
    const seen = await idleHandoff($, on)
    const dropped = '<task-notification>DROP the helper finished</task-notification>'
    let open = () => {}
    seen.gates.set(dropped, new Promise<void>(resolve => (open = resolve)))
    const notice = prompt($, { kind: 'task-notification' }, dropped)
    await flush($)
    const turnId = await begin($, 'the later turn')
    await arm($, { continuation_prompt: 'the later plan' })
    await end($, turnId)
    await flush($)
    await prompt($, OPERATOR, 'back again')
    expect(beside(seen, 'back again')).toContain('the later plan')
    await begin($, 'back again')
    open()
    expect((await notice).drop).toBeDefined()
    expect(seen.ran).toEqual([])
    await moment($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test("refused while a /clear ends the session: the cleared conversation's check is not held back", async ($, on) => {
    let hold: Promise<void> | null = null
    on('state.get', { plugin: 'auto-handoff', key: 'owed' }, async (_$, e, next) => {
      const waits = hold
      hold = null
      if (waits !== null) await waits
      return next(e)
    })
    const seen = await idleHandoff($, on)
    const dropped = '<task-notification>DROP the helper finished</task-notification>'
    let refuseNotice = () => {}
    seen.gates.set(dropped, new Promise<void>(resolve => (refuseNotice = resolve)))
    const notice = prompt($, { kind: 'task-notification' }, dropped)
    await flush($)
    let letRead = () => {}
    hold = new Promise<void>(resolve => (letRead = resolve))
    const cleared = engineClears($)
    await flush($)
    expect(hold).toBe(null)
    refuseNotice()
    expect((await notice).drop).toBeDefined()
    letRead()
    await cleared
    expect(seen.ran).toEqual([])
    await moment($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

// the continuation is owed again once the turn that took it failed, so it has
// not reached claude: no correction runs ahead of its new turn.
describe('the auto-compact window when the turn that took the continuation fails', () => {
  test("after an idle handoff, a notice's turn that ends in an error: nothing runs until the continuation's own turn", async ($, on) => {
    const seen = await idleHandoff($, on)
    await prompt($, { kind: 'task-notification' }, NOTICE)
    await end($, await noticed($), 'error')
    await soon($, seen)
    await moment($, seen)
    expect(seen.ran).toEqual([])
    await begin($, seen.submits.at(-1) ?? '')
    await moment($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

// a handoff clears under a /goal, and the mod set the goal again: the cleared
// conversation has its continuation beside it, and no turn has started. gives
// back what the clear's start hands the model.
async function clearsUnderAGoal($: Engine, seen: Seen): Promise<string> {
  seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
  seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
  await armedClear($)
  const started = await engineClears($)
  return (started.additionalContext ?? []).join('')
}

const CROSSED = ['clear', `goal ${GOAL_A}`]

describe('the auto-compact window over a reload of the mod after a /clear under a /goal', () => {
  async function crossed($: Engine, on: On, kept: Kept): Promise<Seen> {
    const seen = await start($, on, { kept })
    await soon($, seen)
    resize(seen, SAVED_400)
    expect(await clearsUnderAGoal($, seen)).toContain(NEXT)
    expect(seen.ran).toEqual(CROSSED)
    return seen
  }
  const reloaded = ($: Engine, on: On, options: Options) => opened($, on, SAVED_400, options)

  acrossReload(
    'before the first turn: nothing runs until that turn starts; a moment inside it corrects',
    {},
    crossed,
    async ($, on, kept) => {
      const seen = await reloaded($, on, { kept })
      await soon($, seen)
      expect(seen.breakdowns).toBe(1)
      expect(seen.ran).toEqual([])
      await moment($, seen)
      expect(seen.ran).toEqual([])
      await begin($, 'the goal')
      await moment($, seen)
      expect(seen.ran).toEqual([FULL])
      expect(lines(seen)).toEqual([HELD])
      // that turn's start ended the note, so another reload finds none.
      expect([...kept.state].filter(([key]) => key.includes('undelivered')).map(([, { value }]) => value)).toEqual([null])
    },
  )

  acrossReload(
    'inside the first turn: the start corrects, as the continuation is with claude',
    {},
    async ($, on, kept) => {
      const seen = await crossed($, on, kept)
      await begin($, 'the goal')
      await flush($)
      expect(seen.ran).toEqual(CROSSED)
      return seen
    },
    async ($, on, kept) => {
      const seen = await reloaded($, on, { kept })
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
    },
  )

  acrossReload(
    'the first turn starts before the mod has taken up what the old module left: the start corrects',
    {},
    crossed,
    async ($, on, kept) => {
      const seen = await reloaded($, on, { kept, beforeStart: () => begin($, 'the goal') })
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
    },
  )

  test('the note for a reload cannot be written: the cleared conversation still gets its continuation and its /goal', async ($, on) => {
    on('state.set', { plugin: 'auto-handoff', key: 'undelivered' }, async (_$, e, next) =>
      e.value === true ? ({ deny: 'the write failed in the test' } as never) : next(e))
    const seen = await start($, on)
    expect(await clearsUnderAGoal($, seen)).toContain(NEXT)
    expect(seen.ran).toEqual(CROSSED)
  })
})

describe('a correction of the auto-compact window that ends inside a crossing', () => {
  // the size is smaller again once the correction is through, so a moment
  // that nothing held back would correct it.
  async function correctsAndShrinks(seen: Seen, $: Engine) {
    await seen.finishAutocompact('sets')
    await flush($)
    expect(lines(seen)).toEqual([HELD])
    resize(seen, SAVED_400)
    seen.autocompact = 'sets'
  }

  test('by a compaction: nothing more runs before the continuation starts its turn; a moment inside it corrects', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    const turnId = await begin($)
    await arm($)
    seen.during = () => correctsAndShrinks(seen, $)
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    await soon($, seen)
    await moment($, seen)
    expect(seen.ran).toEqual([FULL])
    await begin($, seen.submits[0])
    await moment($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
  })

  test('by a /clear under a /goal, while the /clear is awaited: nothing more runs before the first turn after it; a moment inside it corrects', async ($, on) => {
    const seen = await start($, on)
    resize(seen, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    await armedClear($)
    await correctsAndShrinks(seen, $)
    await moment($, seen)
    expect(corrections(seen)).toEqual([FULL])
    await engineClears($)
    await soon($, seen)
    expect(corrections(seen)).toEqual([FULL])
    await begin($, 'the goal')
    await moment($, seen)
    expect(corrections(seen)).toEqual([FULL, FULL])
  })

  test('by a /clear under a /goal, after the /clear: the same', async ($, on) => {
    const seen = await start($, on)
    resize(seen, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    expect(await clearsUnderAGoal($, seen)).toContain(NEXT)
    await correctsAndShrinks(seen, $)
    await moment($, seen)
    expect(corrections(seen)).toEqual([FULL])
    await begin($, 'the goal')
    await moment($, seen)
    expect(corrections(seen)).toEqual([FULL, FULL])
  })
})
