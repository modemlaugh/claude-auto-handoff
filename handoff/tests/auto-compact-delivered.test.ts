// when a handoff no longer holds back a correction of the auto-compact
// window: once the turn that carries its continuation has started. a moment
// inside that turn corrects, and does not wait for the turn's end. that
// nothing runs before that turn, and that its end corrects where no moment
// came inside it, is in auto-compact-handoff.test.ts.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { NEXT, OPERATOR, OWN, TRANSCRIPT, arm, begin, beside, end, flush, goalRow, prompt, settle } from './harness'
import type { Seen } from './harness'
import { CLEARED, GOAL_A, armedClear, engineClears, start } from './clear-shared'
import { asked, idleSession } from './idle-shared'
import { FULL, HELD, SAVED_400, lines, model, resize, settled, soon } from './auto-compact-shared'

// the turn with this text starts, and a /model in it corrects within 2
// seconds, while the turn still runs; its end and its time bring nothing
// more. `before`: the commands that ran until then.
async function correctsInside($: Engine, seen: Seen, text: string | undefined, before: string[]) {
  expect(seen.ran).toEqual(before)
  const turnId = await begin($, text)
  await model($, seen)
  await flush($)
  expect(seen.ran).toEqual(before)
  await soon($, seen)
  expect(seen.ran).toEqual([...before, FULL])
  expect(lines(seen)).toEqual([HELD])
  await end($, turnId)
  await soon($, seen)
  expect(seen.ran).toEqual([...before, FULL])
  expect(lines(seen)).toEqual([HELD])
}

describe('the auto-compact window once the continuation of a handoff has reached Claude', () => {
  test("after a compaction: a /model inside the continuation's turn corrects, once", async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await soon($, seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    await correctsInside($, seen, seen.submits[0], [])
  })

  test('after a /clear under a /goal: a /model inside the first turn of the cleared conversation corrects, once', async ($, on) => {
    const seen = await start($, on)
    await soon($, seen)
    resize(seen, SAVED_400)
    seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    await armedClear($)
    const started = await engineClears($)
    expect((started.additionalContext ?? []).join('')).toContain(NEXT)
    await soon($, seen)
    await correctsInside($, seen, 'the goal', ['clear', `goal ${GOAL_A}`])
  })

  test("after a /clear with no /goal: a /model inside the continuation's turn corrects, once", async ($, on) => {
    const seen = await start($, on)
    await soon($, seen)
    resize(seen, SAVED_400)
    await armedClear($)
    await engineClears($)
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
    await soon($, seen)
    await correctsInside($, seen, seen.submits[0], ['clear'])
  })

  test("after an idle handoff: a /model inside the turn of the person's next input, which carries the continuation, corrects, once", async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    resize(seen, SAVED_400)
    await arm($)
    await end($, turnId)
    await soon($, seen)
    expect(seen.compacts).toEqual([OWN])
    await prompt($, OPERATOR, 'back again')
    expect(beside(seen, 'back again')).toContain(NEXT)
    await correctsInside($, seen, 'back again', [])
  })

  // the check of the turn end that crossed comes up to 2 seconds after it. a
  // continuation whose turn starts sooner has reached Claude by then.
  test("the continuation's turn starts right after the compaction: the check of the turn end that crossed corrects, inside that turn", async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    const next = await begin($, seen.submits[0])
    await flush($)
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    await end($, next)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([HELD])
  })
})
