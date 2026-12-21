// a correction of the auto-compact window that already waits when a handoff
// is armed changes nothing of the handoff. each case runs twice, as two tests:
// first with nothing to correct, which leaves what the session did, then with
// a correction that waits, which must do the same.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On } from 'claude-code'
import { IN_FLIGHT, NEXT, OWN, TRANSCRIPT, arm, begin, end, enclosed, flush, goalRow, settle } from './harness'
import type { Seen } from './harness'
import { GOAL_A, NEW_ID_AT_CLEAR, armedClear, engineClears, start } from './clear-shared'
import { lose } from './queued-input-shared'
import { DEFAULT_400, FULL, HELD, corrections, lines, resize, soon } from './auto-compact-shared'

// what a crossing did: the compactions, the mod's prompts, the rows of the
// conversation and what each prompt carried beside it, the commands, the
// session ends, and the other lines the operator saw, each in order.
type Did = Pick<Seen, 'compacts' | 'submits' | 'rows' | 'entered' | 'ran' | 'ends' | 'logs' | 'drops' | 'fills'> & { beside: string }

// the handoff. it calls `idle` where Claude Code would run a command that
// waited: when the session is idle for the first time after the arming turn.
// it gives back the context that a /clear's start hands the model.
type Crossing = ($: Engine, seen: Seen, idle: () => Promise<void>) => Promise<string>

function sameWithACorrectionThatWaits(name: string, plugins: Plugin[], crossing: Crossing, check: (did: Did) => void) {
  const run = async ($: Engine, on: On, isWaiting: boolean): Promise<Did> => {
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
    return {
      compacts: seen.compacts, submits: seen.submits, rows: seen.rows, entered: seen.entered, ends: seen.ends, drops: seen.drops, fills: seen.fills,
      ran: seen.ran.filter(line => !line.startsWith('autocompact')),
      logs: seen.logs.filter(line => !own.includes(line)),
      beside,
    }
  }
  let without: Did | null = null
  test(`${name} (with nothing to correct)`, { plugins }, async ($, on) => {
    const did = await run($, on, false)
    check(did)
    without = did
  })
  test(name, { plugins }, async ($, on) => {
    if (without === null) throw new Error('the run with nothing to correct did not finish')
    const did = await run($, on, true)
    check(did)
    expect(did).toEqual(without)
  })
}

// the continuation's own turn, and what comes within 2 seconds of its end.
async function continues($: Engine, seen: Seen) {
  await end($, await begin($, seen.submits.at(-1)))
  await soon($, seen)
}

describe('a handoff armed while a correction of the auto-compact window waits', () => {
  sameWithACorrectionThatWaits(
    'it crosses by a compaction as it would without the correction',
    [],
    async ($, seen, idle) => {
      const turnId = await begin($)
      await arm($)
      await end($, turnId)
      await flush($)
      await idle()
      await continues($, seen)
      return ''
    },
    did => {
      expect(did.compacts).toEqual([OWN])
      expect(did.submits).toHaveLength(1)
      expect(did.submits[0]?.endsWith(`\n\n${enclosed(NEXT)}`)).toBe(true)
      expect(did.rows).toEqual(did.submits)
    },
  )

  sameWithACorrectionThatWaits(
    'it crosses by a compaction at the end of the turn that won, as it would without the correction',
    [IN_FLIGHT],
    async ($, seen, idle) => {
      const winner = await lose($, seen)
      await end($, winner)
      await flush($)
      await idle()
      await continues($, seen)
      return ''
    },
    did => {
      expect(did.compacts).toEqual([OWN])
      expect(did.submits).toHaveLength(1)
      expect(did.rows).toEqual(did.submits)
    },
  )

  sameWithACorrectionThatWaits(
    'it crosses by a /clear as it would without the correction',
    [NEW_ID_AT_CLEAR],
    async ($, seen, idle) => {
      await armedClear($)
      // the correction was queued first, so it runs before the /clear.
      await idle()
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
    },
  )

  sameWithACorrectionThatWaits(
    'it crosses by a /clear and sets the /goal again as it would without the correction',
    [NEW_ID_AT_CLEAR],
    async ($, seen, idle) => {
      seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
      seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
      await armedClear($)
      await idle()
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
    },
  )
})
