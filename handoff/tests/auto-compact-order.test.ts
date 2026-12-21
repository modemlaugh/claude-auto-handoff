// a correction of the auto-compact window that already waits when a handoff
// is armed changes nothing of the handoff. each case runs twice, as two tests:
// first with nothing to correct, which leaves what the session did, then with
// a correction that waits, which must do the same. each case also says
// where in the handoff the correction ends.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On } from 'claude-code'
import { IN_FLIGHT, NEXT, OWN, TRANSCRIPT, arm, begin, end, enclosed, flush, goalRow, refusals, refuse, settle } from './harness'
import type { Seen } from './harness'
import { GOAL_A, NEW_ID_AT_CLEAR, armedClear, engineClears, start } from './clear-shared'
import { CONTINUATION, PEER, lose } from './queued-input-shared'
import { DEFAULT_400, FULL, HELD, corrections, lines, resize, soon } from './auto-compact-shared'

// what a crossing did: the compactions, the mod's prompts, the rows of the
// conversation and what each prompt carried beside it, the commands, the
// session ends, and the other lines the operator saw, each in order; and all
// that happened, in one order over every kind (seen.order).
type Did = Pick<Seen, 'compacts' | 'submits' | 'rows' | 'entered' | 'ran' | 'ends' | 'logs' | 'drops' | 'fills' | 'order'> & { beside: string }

// the handoff. it calls `corrects` where Claude Code runs the command that
// waited, and that command ends there. it gives back the context that a
// /clear's start hands the model.
type Crossing = ($: Engine, seen: Seen, corrects: () => Promise<void>) => Promise<string>

// `between`: what happened just before the correction's end and just after
// it, so each case shows that the correction ended where the case says.
function sameWithACorrectionThatWaits(
  name: string,
  plugins: Plugin[],
  crossing: Crossing,
  check: (did: Did) => void,
  between: (did: Did) => [string, string],
) {
  const run = async ($: Engine, on: On, isWaiting: boolean): Promise<{ did: Did; whole: string[] }> => {
    const seen = await start($, on)
    if (isWaiting) {
      resize(seen, DEFAULT_400)
      seen.autocompact = 'hangs'
    }
    await soon($, seen)
    expect(corrections(seen)).toEqual(isWaiting ? [FULL] : [])
    const beside = await crossing($, seen, async () => {
      if (isWaiting) expect(lines(seen)).toEqual([])
      await seen.finishAutocompact('sets')
      await flush($)
    })
    expect(corrections(seen)).toEqual(isWaiting ? [FULL] : [])
    expect(lines(seen)).toEqual(isWaiting ? [HELD] : [])
    const own = lines(seen)
    const did = {
      compacts: seen.compacts, submits: seen.submits, rows: seen.rows, entered: seen.entered, ends: seen.ends, drops: seen.drops, fills: seen.fills,
      ran: seen.ran.filter(line => !line.startsWith('autocompact')),
      logs: seen.logs.filter(line => !own.includes(line)),
      order: seen.order.filter(what => !what.startsWith('autocompact')),
      beside,
    }
    return { did, whole: seen.order }
  }
  let without: Did | null = null
  test(`${name} (with nothing to correct)`, { plugins }, async ($, on) => {
    const { did, whole } = await run($, on, false)
    check(did)
    expect(whole).toEqual(did.order)
    without = did
  })
  test(name, { plugins }, async ($, on) => {
    if (without === null) throw new Error('the run with nothing to correct did not finish')
    const { did, whole } = await run($, on, true)
    check(did)
    expect(did).toEqual(without)
    expect(whole.filter(what => what.startsWith('autocompact'))).toEqual(['autocompact asked', 'autocompact ends'])
    const at = whole.indexOf('autocompact ends')
    expect([whole[at - 1], whole[at + 1]]).toEqual(between(did))
  })
}

// a turn arms a handoff that compacts, and ends; what its end sends goes.
async function handsOff($: Engine) {
  const turnId = await begin($)
  await arm($)
  await end($, turnId)
  await flush($)
}

// the continuation's own turn, and what comes within 2 seconds of its end.
async function continues($: Engine, seen: Seen) {
  await end($, await begin($, seen.submits.at(-1)))
  await soon($, seen)
}

// a crossing by a compaction, from the end of the turn that armed it.
function compactedOnce(did: Did, turns: string[] = ['turn']) {
  expect(did.compacts).toEqual([OWN])
  expect(did.submits).toEqual([CONTINUATION])
  expect(did.rows).toEqual([CONTINUATION])
  expect(did.order).toEqual([...turns, 'compaction starts', 'compaction ends', `prompt ${CONTINUATION}`, `turn ${CONTINUATION}`])
}

describe('a handoff armed while a correction of the auto-compact window waits', () => {
  sameWithACorrectionThatWaits(
    'it crosses by a compaction as it would without the correction',
    [],
    async ($, seen, corrects) => {
      await handsOff($)
      await corrects()
      await continues($, seen)
      return ''
    },
    did => compactedOnce(did),
    () => [`prompt ${CONTINUATION}`, `turn ${CONTINUATION}`],
  )

  sameWithACorrectionThatWaits(
    'it crosses by a compaction as it would without the correction, which ends while the compaction is under way',
    [],
    async ($, seen, corrects) => {
      seen.during = corrects
      await handsOff($)
      await continues($, seen)
      return ''
    },
    did => compactedOnce(did),
    () => ['compaction starts', 'compaction ends'],
  )

  sameWithACorrectionThatWaits(
    'it crosses by a compaction at the end of the turn that won, as it would without the correction',
    [IN_FLIGHT],
    async ($, seen, corrects) => {
      const winner = await lose($, seen)
      await end($, winner)
      await flush($)
      await corrects()
      await continues($, seen)
      return ''
    },
    did => compactedOnce(did, ['turn', `turn ${PEER}`]),
    () => [`prompt ${CONTINUATION}`, `turn ${CONTINUATION}`],
  )

  // the turn that won never starts, so the session is idle with the handoff
  // still armed, and Claude Code runs the command that waited. the handoff
  // crosses from its own timer, 5 seconds after the turn end.
  sameWithACorrectionThatWaits(
    'held over, it crosses from its timer as it would without the correction, which ends before that timer fires',
    [IN_FLIGHT],
    async ($, seen, corrects) => {
      await refuse($)
      await handsOff($)
      expect(refusals(seen)).toBe(1)
      await corrects()
      expect(seen.order).not.toContain('compaction starts')
      await seen.clock.advance(5_000)
      await settle($, () => seen.submits.length === 1)
      await continues($, seen)
      return ''
    },
    did => compactedOnce(did),
    () => ['turn', 'compaction starts'],
  )

  sameWithACorrectionThatWaits(
    'it crosses by a /clear as it would without the correction',
    [NEW_ID_AT_CLEAR],
    async ($, seen, corrects) => {
      await armedClear($)
      // the correction was queued first, so it runs before the /clear.
      await corrects()
      await engineClears($)
      await settle($, () => seen.submits.length === 1)
      await continues($, seen)
      return ''
    },
    did => {
      expect(did.ran).toEqual(['clear'])
      expect(did.compacts).toEqual([])
      expect(did.ends).toEqual(['clear'])
      expect(did.submits).toHaveLength(1)
      expect(did.submits[0]?.endsWith(`\n\n${enclosed(NEXT)}`)).toBe(true)
      expect(did.rows).toEqual(did.submits)
      expect(did.order).toEqual(['turn', 'clear asked', 'clear runs', `prompt ${did.submits[0]}`, `turn ${did.submits[0]}`])
    },
    () => ['clear asked', 'clear runs'],
  )

  sameWithACorrectionThatWaits(
    'it crosses by a /clear and sets the /goal again as it would without the correction',
    [NEW_ID_AT_CLEAR],
    async ($, seen, corrects) => {
      seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
      seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
      await armedClear($)
      await corrects()
      const started = await engineClears($)
      await end($, await begin($, 'the goal'))
      await soon($, seen)
      return (started.additionalContext ?? []).join('')
    },
    did => {
      expect(did.ran).toEqual(['clear', `goal ${GOAL_A}`])
      expect(did.compacts).toEqual([])
      expect(did.submits).toEqual([])
      expect(did.beside.endsWith(`\n\n${enclosed(NEXT)}`)).toBe(true)
      expect(did.order).toEqual(['turn', 'clear asked', 'clear runs', `goal ${GOAL_A}`, 'turn the goal'])
    },
    () => ['clear asked', 'clear runs'],
  )
})
