// a correction of the auto-compact window never starts while a handoff is in
// progress: armed, crossing by a compaction or by a clear, or with its
// continuation not yet with claude. the next moment after that does it. each
// test here shows both halves, so none passes on a mod that does nothing. a
// moment inside the turn that carries the continuation is in
// auto-compact-delivered.test.ts.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import {
  HEADER, IN_FLIGHT, NEXT, OPERATOR, OWN, TRANSCRIPT, arm, begin, end, flush, goalRow, prompt, refuse, refusals, settle,
} from './harness'
import type { Seen } from './harness'
import { CLEARED, GOAL_A, armedClear, engineClears, start } from './clear-shared'
import { asked, idleSession } from './idle-shared'
import { lose } from './queued-input-shared'
import { FULL, SAVED_400, corrections, lines, model, opened, resize, settled, soon, turn } from './auto-compact-shared'

// a turn arms a handoff and ends; what its end sends goes.
async function handsOff($: Engine) {
  const turnId = await begin($)
  await arm($)
  await end($, turnId)
  await flush($)
}

// the next compaction starts and stays under way until the test ends it. for
// one that the mod starts from a timer: the clock cannot move again inside the
// move that fires that timer.
function compactsSlowly(seen: Seen): { hasStarted: () => boolean; ends: () => void } {
  let isUnderWay = false
  let ends = () => {}
  const isOver = new Promise<void>(resolve => (ends = resolve))
  seen.during = () => {
    isUnderWay = true
    return isOver
  }
  return { hasStarted: () => isUnderWay, ends: () => ends() }
}

// the turn that the mod's last prompt starts, from its start to its end.
async function continues($: Engine, seen: Seen) {
  await end($, await begin($, seen.submits.at(-1)))
}

describe('the auto-compact window while a handoff is in progress', () => {
  test('armed: nothing runs; the turn end where the operator stopped the handoff corrects', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    const turnId = await begin($)
    await arm($)
    await soon($, seen)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await end($, turnId, 'aborted')
    await soon($, seen)
    expect(seen.compacts).toEqual([])
    expect(seen.ran).toEqual([FULL])
  })

  // the partner of the test above: the same turn, with no handoff armed.
  test('a turn that armed nothing: the correction starts in it', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    await begin($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('armed while the mod reads the size: nothing runs; the next moment after the handoff corrects', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    const turnId = await begin($)
    let isArmed = false
    seen.inBreakdown = async () => {
      isArmed = String((await arm($)).result).startsWith('Armed.')
    }
    await soon($, seen)
    expect(isArmed).toBe(true)
    expect(seen.ran).toEqual([])
    await end($, turnId)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await continues($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('crossing by a compaction: nothing runs while it compacts, nor before the continuation starts its turn; the end of that turn corrects', async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    let isPast = false
    seen.during = async () => {
      await model($, seen)
      await soon($, seen)
      isPast = true
    }
    await handsOff($)
    expect(isPast).toBe(true)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await continues($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  // a /model and its check come in each read of the context's usage that the
  // turn end that crosses makes, however many it makes.
  test('a moment at any step of the turn end that crosses: nothing runs; the end of the next turn corrects', async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    let steps = 0
    const step = async () => {
      steps += 1
      await model($, seen)
      await seen.clock.advance(2_000)
      seen.inUsage = step
    }
    const turnId = await begin($)
    await arm($)
    seen.inUsage = step
    await end($, turnId)
    seen.inUsage = undefined
    await flush($)
    expect(steps).toBeGreaterThan(0)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.ran).toEqual([])
    await continues($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('held over for the turn that won the turn end: nothing runs until the continuation starts its turn; its end corrects', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    const winner = await lose($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await end($, winner)
    await soon($, seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.ran).toEqual([])
    await continues($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  // the turn that won never starts, so the handoff crosses from its timer, 5
  // seconds after the turn end.
  test('held over, and crossing from a timer: nothing runs; the end of the continuation\'s turn corrects', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    await refuse($)
    await handsOff($)
    expect(refusals(seen)).toBe(1)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    const compaction = compactsSlowly(seen)
    await seen.clock.advance(5_000)
    await settle($, compaction.hasStarted)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    compaction.ends()
    await settle($, () => seen.submits.length === 1)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await continues($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('the continuation refused, and waiting to go again: nothing runs; the end of its turn corrects', async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    seen.refuse = 2
    await handsOff($)
    await settle($, () => seen.drops.length === 2)
    await soon($, seen)
    await model($, seen)
    await soon($, seen)
    expect(seen.submits).toEqual([])
    expect(seen.ran).toEqual([])
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length === 1)
    expect(seen.ran).toEqual([])
    await continues($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test("an idle handoff's continuation, which waits for the next input: nothing runs; the end of the turn that carries it corrects", async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    resize(seen, SAVED_400)
    await arm($)
    await end($, turnId)
    await soon($, seen)
    expect(seen.compacts).toEqual([OWN])
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await prompt($, OPERATOR, 'back again')
    await end($, await begin($, 'back again'))
    expect(seen.entered.some(one => one.context.join('\n').includes(NEXT))).toBe(true)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('a handoff that failed and waits for its retry is over: the turn end where it failed corrects', async ($, on) => {
    const seen = await settled($, on, { compact: 'skip' })
    resize(seen, SAVED_400)
    await handsOff($)
    expect(seen.compacts).toEqual([OWN])
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

describe('the auto-compact window while a handoff crosses by a /clear', () => {
  test('under a /goal: nothing runs while the /clear is awaited, nor before the first turn after it; the end of that turn corrects', async ($, on) => {
    const seen = await start($, on)
    await soon($, seen)
    resize(seen, SAVED_400)
    seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    await armedClear($)
    await soon($, seen)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual(['clear'])
    const started = await engineClears($)
    expect((started.additionalContext ?? []).join('')).toContain(NEXT)
    expect(seen.ran).toEqual(['clear', `goal ${GOAL_A}`])
    await soon($, seen)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual(['clear', `goal ${GOAL_A}`])
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual(['clear', `goal ${GOAL_A}`, FULL])
  })

  test('with no /goal: nothing runs before the continuation starts its turn; its end corrects', async ($, on) => {
    const seen = await start($, on)
    await soon($, seen)
    resize(seen, SAVED_400)
    await armedClear($)
    await soon($, seen)
    expect(seen.ran).toEqual(['clear'])
    await engineClears($)
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
    await soon($, seen)
    expect(seen.ran).toEqual(['clear'])
    await continues($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual(['clear', FULL])
  })

  test('a /clear that Claude Code refuses, so the handoff compacts: nothing runs until the continuation starts its turn; its end corrects', async ($, on) => {
    const seen = await start($, on)
    await soon($, seen)
    resize(seen, SAVED_400)
    seen.clear = 'refused'
    const compaction = compactsSlowly(seen)
    await armedClear($)
    await settle($, compaction.hasStarted)
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    compaction.ends()
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await continues($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  // the partner of the tests above: the operator's own /clear is no handoff.
  test("the operator's own /clear: its start corrects, before any turn", async ($, on) => {
    const seen = await start($, on)
    await soon($, seen)
    resize(seen, SAVED_400)
    await engineClears($)
    await soon($, seen)
    expect(corrections(seen)).toEqual([FULL])
    expect(lines(seen)).toHaveLength(1)
  })
})
