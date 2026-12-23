// auto calibration: the mod keeps one record per handoff in the project's
// store, and from 5 records on it sets the context target itself, at each
// handoff, to the left edge of the cost curve's valley floor (2% over the
// cheapest) less the median gap between the figure and where handoffs
// land. the figures expected here were worked out from the cost model's rule
// independently of the mod's code, over the same records.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On } from 'claude-code'
import {
  CONTEXT, EARLIER, EDIT_CALL, SKILL_CALL, ARM_CALL, OPERATOR, ROOT, session, arm, attempt, begin, end, flush, prompt, request, settle, typed, switchLine,
  turnEnd, command, acrossReload,
} from './harness'
import { CALIBRATION, SEEDED, SUMMARY, counts, seeded, liveRecord, handOff, liveHandoff, idleHandoff, idleRecord, stored, twenty, unfinished } from './calibrate-shared'
import type { Rec } from './calibrate-shared'
import { start, engineClears } from './clear-shared'

// the figure in the system-prompt line.
async function figure($: Engine): Promise<string | undefined> {
  return /Around (\d+K) tokens of context/.exec((await switchLine($)) ?? '')?.[1]
}

async function metrics($: Engine): Promise<string> {
  return String((await command($, 'metrics')).text)
}

// what metrics says of an account on a subscription.
const SUBSCRIPTION = 'This account is on a subscription (it reports rate-limit windows)'

// a plugin above the mod that logs each write of the request count.
const METER_WRITES: Plugin = {
  name: 'meter-writes',
  tier: 'prepend',
  register(on) {
    on('state.set', { plugin: 'auto-handoff', key: 'meter' }, async ($, e, next) => {
      await $.ui.log('state.set meter')
      return next(e)
    })
  },
}

// another session of the project kept its record after this one's, and that
// record's next context has not run yet: the newest record has no floor when
// this handoff's next context works the figure out.
async function newerRecordWithNoFloor($: Engine, on: On, records: Rec[], figureOf: (one: Rec) => number = one => one.figure) {
  const seen = await session($, on, { store: seeded(records) })
  const next = await handOff($, seen)
  const other = SEEDED[3] as Rec
  const now = stored(seen)
  seen.store.set(CALIBRATION, { ...now, records: [...now.records, { ...other, at: 1_000_000_000_000, figure: figureOf(other), floor: null, recovery: null }] })
  await request($, seen, next, 96_000, { write: 70_000, output: 800 })
  return seen
}

// an operator's /compact: not a handoff, so no record, and a new context.
function operatorCompacts($: Engine) {
  return $.session.compact({ trigger: 'manual', instructions: '', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
}

describe('calibration records', () => {
  test("a crossing writes one record of the context that ended to the project's store", async ($, on) => {
    const seen = await session($, on)
    await handOff($, seen)
    const { records } = stored(seen)
    expect(records).toEqual([{ ...liveRecord(0), at: expect.any(Number), floor: null, recovery: null }])
  })

  test("the next context's first request measures the floor, and starts the recovery", async ($, on) => {
    const seen = await session($, on)
    await liveHandoff($, seen)
    expect(stored(seen).records).toEqual([{ ...unfinished(liveRecord(0)), at: expect.any(Number) }])
  })

  test('the recovery runs to the first edit: the first request and the reads after it', async ($, on) => {
    const seen = await session($, on)
    const next = await liveHandoff($, seen)
    await request($, seen, next, 100_000, { write: 3_000, output: 500 })
    await request($, seen, next, 104_000, { write: 3_000, output: 500 })
    await request($, seen, next, 108_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    // what comes after the first edit is work, not recovery.
    await request($, seen, next, 112_000, { write: 3_000, output: 500 })
    await request($, seen, next, 116_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    const reads = counts(20, 1_000, 100_000 - 10 - 3_000 + 104_000 - 10 - 3_000, 6_000)
    const first = liveRecord(0).recovery as Record<string, { input: number; output: number; read: number; write: number }>
    const both = Object.fromEntries(
      Object.entries(first).map(([model, one]) => {
        const more = reads[model] as { input: number; output: number; read: number; write: number }
        return [model, { input: one.input + more.input, output: one.output + more.output, read: one.read + more.read, write: one.write + more.write }]
      }),
    )
    expect(stored(seen).records[0]?.recovery).toEqual(both)
  })

  test('a commit through the shell ends the recovery as an edit does', async ($, on) => {
    const seen = await session($, on)
    const next = await liveHandoff($, seen)
    await request($, seen, next, 100_000, { write: 3_000, output: 500 })
    await request($, seen, next, 104_000, { write: 3_000, output: 500, tools: [{ name: 'Bash', input: { command: 'git commit -m "step"' } }] })
    await request($, seen, next, 108_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    const first = (liveRecord(0).recovery ?? {})['claude-opus-5-5'] as { input: number; output: number; read: number; write: number }
    expect(stored(seen).records[0]?.recovery).toEqual(
      counts(first.input + 10, first.output + 500, first.read + 100_000 - 10 - 3_000, first.write + 3_000),
    )
  })

  // the other tools that write files end the recovery as Edit does.
  for (const tool of [
    { name: 'Write', input: { file_path: `${ROOT}/b.txt`, content: 'b' } },
    { name: 'NotebookEdit', input: { notebook_path: `${ROOT}/c.ipynb`, new_source: 'c' } },
  ]) {
    test(`a ${tool.name} ends the recovery as an Edit does`, async ($, on) => {
      const seen = await session($, on)
      const next = await liveHandoff($, seen)
      await request($, seen, next, 100_000, { write: 3_000, output: 500 })
      await request($, seen, next, 104_000, { write: 3_000, output: 500, tools: [tool] })
      await request($, seen, next, 108_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
      const first = (liveRecord(0).recovery ?? {})['claude-opus-5-5'] as { input: number; output: number; read: number; write: number }
      expect(stored(seen).records[0]?.recovery).toEqual(
        counts(first.input + 10, first.output + 500, first.read + 100_000 - 10 - 3_000, first.write + 3_000),
      )
    })
  }

  // each command tells the commit pattern from a looser one: with no word
  // boundary before git or after commit, with anything between the two
  // words, or with nothing between them.
  test('a shell command that names git and commit but makes no commit is no edit: the recovery runs on', async ($, on) => {
    const seen = await session($, on)
    const next = await liveHandoff($, seen)
    const commands = ['echo legit commit', 'grep -rn "git commits" docs', 'git log --grep commit', 'echo gitcommit']
    for (const [i, command] of commands.entries()) {
      await request($, seen, next, 100_000 + 4_000 * i, { write: 3_000, output: 500, tools: [{ name: 'Bash', input: { command } }] })
    }
    await request($, seen, next, 116_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    const first = (liveRecord(0).recovery ?? {})['claude-opus-5-5'] as { input: number; output: number; read: number; write: number }
    const reads = 100_000 + 104_000 + 108_000 + 112_000 - 4 * (10 + 3_000)
    expect(stored(seen).records[0]?.recovery).toEqual(counts(first.input + 40, first.output + 2_000, first.read + reads, first.write + 12_000))
  })

  test('a first request that edits is the whole recovery', async ($, on) => {
    const seen = await session($, on)
    const next = await handOff($, seen)
    await request($, seen, next, 96_000, { write: 70_000, output: 800, tools: [EDIT_CALL] })
    await request($, seen, next, 100_000, { write: 3_000, output: 500 })
    await request($, seen, next, 104_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    expect(stored(seen).records[0]?.floor).toBe(96_000)
    expect(stored(seen).records[0]?.recovery).toEqual(liveRecord(0).recovery)
  })

  // until that first edit the record holds less than the recovery costs, and
  // it stays so when the process ends there, or the context never edits.
  test('the record says its recovery is not whole until the first edit, which takes the mark off', async ($, on) => {
    const seen = await session($, on)
    const next = await liveHandoff($, seen)
    expect(stored(seen).records[0]?.isPartial).toBe(true)
    await request($, seen, next, 100_000, { write: 3_000, output: 500 })
    expect(stored(seen).records[0]?.isPartial).toBe(true)
    await request($, seen, next, 104_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    expect('isPartial' in (stored(seen).records[0] as Rec)).toBe(false)
  })

  // with that edit at the first request the live handoff's cost is in the
  // compacts' median at once: 524K and 198K, where an unfinished one is left
  // out, for 536K and 200K.
  test('a first request that edits counts in the handoff cost at once', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    const next = await handOff($, seen)
    await request($, seen, next, 96_000, { write: 70_000, output: 800, tools: [EDIT_CALL] })
    expect('isPartial' in (stored(seen).records[4] as Rec)).toBe(false)
    expect(stored(seen).figure).toBe(198_000)
    expect(await metrics($)).toContain('\nhandoff cost 524K: the median of prep, summary and recovery, mixed by count\n')
  })

  test('with no edit, the recovery is the first request alone', async ($, on) => {
    const seen = await session($, on)
    const next = await liveHandoff($, seen)
    await request($, seen, next, 100_000, { write: 3_000, output: 500 })
    await request($, seen, next, 104_000, { write: 3_000, output: 500 })
    expect(stored(seen).records[0]?.recovery).toEqual(liveRecord(0).recovery)
  })

  test("the operator's /handoff turn is prep from its first request", async ($, on) => {
    const seen = await session($, on)
    await typed($)
    const turnId = await begin($, '/handoff')
    await request($, seen, turnId, 300_000, { write: 5_000, output: 2_000 })
    await request($, seen, turnId, 310_000, { write: 1_000, output: 1_000, tools: [ARM_CALL] })
    await arm($)
    await request($, seen, turnId, 311_000, { write: 1_000, output: 100 })
    await end($, turnId)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual(counts(30, 3_100, 300_000 - 10 - 5_000 + 310_000 - 10 - 1_000 + 311_000 - 10 - 1_000, 7_000))
  })

  test('a turn that took a handoff step and did not cross leaves no prep to the next', async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await request($, seen, first, 300_000, { write: 5_000, output: 2_000, tools: [SKILL_CALL] })
    await end($, first)
    const second = await begin($)
    await request($, seen, second, 320_000, { write: 1_000, output: 1_000, tools: [ARM_CALL] })
    await arm($)
    await request($, seen, second, 321_000, { write: 1_000, output: 100 })
    await end($, second)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual(counts(20, 1_100, 320_000 - 10 - 1_000 + 321_000 - 10 - 1_000, 2_000))
  })

  test("a subagent's requests are not the main context's", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { write: 60_000 })
    await request($, seen, 'sub-1', 900_000, { write: 50_000, output: 9_000, agentId: 'agent-1' })
    await request($, seen, turnId, 101_000, { write: 1_000, tools: [ARM_CALL] })
    await arm($)
    await end($, turnId)
    await flush($)
    const [only] = stored(seen).records
    expect(only?.requests).toBe(2)
    expect(only?.spend).toEqual(counts(20, 2_000, 100_000 - 10 - 60_000 + 101_000 - 10 - 1_000, 61_000))
  })

  test('a clear crossing writes its record when the clear happens, with no summary', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 200_000, { write: 50_000, output: 1_000 })
    await request($, seen, turnId, 300_000, { write: 2_000, output: 1_000, tools: [ARM_CALL] })
    await arm($, { shape: 'clear' })
    await request($, seen, turnId, 301_000, { write: 1_000, output: 100 })
    await turnEnd($)
    await end($, turnId)
    expect(seen.store.get(CALIBRATION)).toBeUndefined()
    await engineClears($)
    const next = await begin($, 'the continuation')
    await request($, seen, next, 53_000, { write: 40_000, output: 700 })
    expect(stored(seen).records).toEqual([
      {
        at: expect.any(Number),
        shape: 'clear',
        figure: 400_000,
        landing: 301_000,
        requests: 3,
        growth: 50_500,
        spend: counts(30, 2_100, 200_000 - 10 - 50_000 + 300_000 - 10 - 2_000 + 301_000 - 10 - 1_000, 53_000),
        prep: counts(20, 1_100, 300_000 - 10 - 2_000 + 301_000 - 10 - 1_000, 3_000),
        summary: {},
        floor: 53_000,
        recovery: counts(10, 700, 53_000 - 10 - 40_000, 40_000),
        isPartial: true,
      },
    ])
  })

  test('a compaction that is not a handoff writes no record, and starts a new context', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 500_000, { write: 1_000 })
    await end($, turnId)
    await operatorCompacts($)
    const after = await begin($)
    await request($, seen, after, 120_000, { write: 80_000 })
    await request($, seen, after, 130_000, { write: 2_000, tools: [ARM_CALL] })
    await arm($)
    await end($, after)
    await flush($)
    const { records } = stored(seen)
    expect(records).toHaveLength(1)
    expect(records[0]?.requests).toBe(2)
    expect(records[0]?.growth).toBe(10_000)
    // where it landed is the compaction's own count of the context.
    expect(records[0]?.landing).toBe(700_000)
  })

  test("an operator's compaction before the first edit after a handoff ends its recovery: the next context measures no floor", async ($, on) => {
    const seen = await session($, on)
    await liveHandoff($, seen)
    await operatorCompacts($)
    const after = await begin($)
    await request($, seen, after, 50_000, { write: 30_000, output: 300 })
    await request($, seen, after, 52_000, { write: 2_000, output: 300, tools: [EDIT_CALL] })
    // and its record stays marked: that recovery never became whole.
    expect(stored(seen).records).toEqual([{ ...unfinished(liveRecord(0)), at: expect.any(Number) }])
  })

  test('a context of one request has no growth', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 300_000, { write: 1_000, tools: [ARM_CALL] })
    await arm($)
    await end($, turnId)
    await flush($)
    expect(stored(seen).records[0]?.growth).toBeNull()
  })

  test('a crossing with no request counted since its context began writes no record', async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await request($, seen, first, 500_000, { write: 1_000 })
    await end($, first)
    await operatorCompacts($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    // the operator's compaction, then the crossing's.
    expect(seen.compacts).toHaveLength(2)
    expect(seen.store.get(CALIBRATION)).toBeUndefined()
  })

  test('a request that reported no usage counts nothing', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { write: 60_000 })
    await request($, seen, turnId, 120_000, { isUnreported: true })
    await request($, seen, turnId, 101_000, { write: 1_000, tools: [ARM_CALL] })
    await arm($)
    await end($, turnId)
    await flush($)
    expect(stored(seen).records[0]?.requests).toBe(2)
    expect(seen.logs.filter(line => line.startsWith('could not count'))).toEqual([])
  })

  test('a session with no person at the prompt counts nothing', { plugins: [METER_WRITES] }, async ($, on) => {
    const seen = await session($, on, { isInteractive: false })
    const turnId = await begin($)
    await request($, seen, turnId, 100_000)
    expect(seen.logs.filter(line => line.startsWith('state.set meter'))).toEqual([])
    expect(seen.fetches).toEqual([])
  })

  test('the summary is priced from the compaction\'s own usage', async ($, on) => {
    const seen = await session($, on)
    await handOff($, seen)
    expect(stored(seen).records[0]?.summary).toEqual({
      'claude-opus-5-5': {
        input: SUMMARY.input_tokens, output: SUMMARY.output_tokens, read: SUMMARY.cache_read_input_tokens, write: SUMMARY.cache_creation_input_tokens,
      },
    })
  })

  // the compaction's usage names no model: it ran on the context's last.
  test('after a switch of model in the context, the summary is priced on the model the context ended on', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { write: 60_000 })
    await request($, seen, turnId, 110_000, { write: 10_000, model: 'claude-sonnet-4-5', tools: [ARM_CALL] })
    await arm($)
    seen.outcome = { tokensBefore: 110_000, tokensAfter: 40_000, usage: SUMMARY }
    await end($, turnId)
    await flush($)
    expect(Object.keys(stored(seen).records[0]?.summary ?? {})).toEqual(['claude-sonnet-4-5'])
  })

  test('a store with a record that does not read: the next write keeps only the ones that do', async ($, on) => {
    const seen = await session($, on, { store: seeded([...SEEDED, { at: 'x' } as unknown as Rec]) })
    await liveHandoff($, seen)
    expect(stored(seen).records).toEqual([...SEEDED, { ...unfinished(liveRecord(0)), at: expect.any(Number) }])
    expect(stored(seen).figure).toBe(200_000)
  })

  test('a stored figure that is no target, and a time that is no time, are left out', async ($, on) => {
    await session($, on, { store: { [CALIBRATION]: { records: [], figure: 50, changedAt: 'x' } } })
    expect(await figure($)).toBe('400K')
    expect((await command($, 'context-target')).text).toBe(
      "Auto-handoff's context target for this project is auto: 400K tokens, or half the window if that is smaller, " +
        'until 5 handoffs are recorded here (0 so far).',
    )
  })

  test('the store keeps the last 20 records', async ($, on) => {
    const seen = await session($, on, { store: seeded(twenty()) })
    await liveHandoff($, seen)
    const { records } = stored(seen)
    expect(records).toHaveLength(20)
    expect(records[0]?.at).toBe(2_000)
    expect(records[19]).toEqual({ ...unfinished(liveRecord(0)), at: expect.any(Number) })
  })

  test('a stored calibration that is no object, or records that are no list, read as none, and the handoff still crosses', async ($, on) => {
    const seen = await session($, on)
    for (const bad of [null, { records: { 0: 'x' }, figure: null, changedAt: null }]) {
      seen.store.set(CALIBRATION, bad)
      expect((await command($, 'context-target')).text, JSON.stringify(bad)).toBe(
        "Auto-handoff's context target for this project is auto: 400K tokens, or half the window if that is smaller, " +
          'until 5 handoffs are recorded here (0 so far).',
      )
    }
    await handOff($, seen)
    expect(seen.submits).toHaveLength(1)
    expect(stored(seen).records).toEqual([{ ...liveRecord(0), at: expect.any(Number), floor: null, recovery: null }])
  })

  test('a stored account that is no flag is not written back', async ($, on) => {
    const seen = await session($, on, { store: { [CALIBRATION]: { records: [], figure: null, changedAt: null, isPlan: 'yes' } } })
    await handOff($, seen)
    expect(stored(seen).records).toHaveLength(1)
    expect('isPlan' in stored(seen)).toBe(false)
  })

  test('the account the calculation saw is kept through the first edit after it, and through the next handoff', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    seen.rateLimits = [{ kind: 'five_hour', percentUsed: 12 }]
    const next = await liveHandoff($, seen)
    // from here on no reading of the account, as in a session before its
    // first: metrics takes the account from the store.
    seen.rateLimits = []
    await request($, seen, next, 100_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    expect(await metrics($)).toContain(SUBSCRIPTION)
    await end($, next)
    await flush($)
    await handOff($, seen)
    expect(stored(seen).records).toHaveLength(6)
    expect(await metrics($)).toContain(SUBSCRIPTION)
  })

  test('a calculation on an API key replaces a subscription the store held', async ($, on) => {
    const seen = await session($, on, { store: { [CALIBRATION]: { records: SEEDED, figure: null, changedAt: null, isPlan: true } } })
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(200_000)
    expect(await metrics($)).toContain('This account uses an API key')
  })

  test("the account the calculation saw is kept when the operator sets the target", async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    seen.rateLimits = [{ kind: 'five_hour', percentUsed: 12 }]
    await liveHandoff($, seen)
    seen.rateLimits = []
    await seen.clock.advance(60_000)
    await command($, 'context-target 300K')
    expect(stored(seen).changedAt).toBe(seen.clock.now())
    expect(await metrics($)).toContain(SUBSCRIPTION)
  })

  test('a tool call whose input is no object, or a Skill call that names no skill, counts as any request', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { write: 60_000, tools: [{ name: 'Bash', input: null }, { name: 'Read', input: undefined }] })
    await request($, seen, turnId, 101_000, { write: 1_000, tools: [{ name: 'Skill', input: { skill: 7 } }] })
    await request($, seen, turnId, 102_000, { write: 1_000, tools: [ARM_CALL] })
    await arm($)
    await end($, turnId)
    await flush($)
    const [only] = stored(seen).records
    expect(only?.requests).toBe(3)
    // the Skill call that names no skill is no handoff step: the prep starts at the handoff tool.
    expect(only?.prep).toEqual(counts(10, 1_000, 102_000 - 10 - 1_000, 1_000))
  })

  test('a handoff with no request counted in the session crosses, and writes no record', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toHaveLength(1)
    expect(seen.submits).toHaveLength(1)
    expect(seen.store.get(CALIBRATION)).toBeUndefined()
  })

  test('after a clear, a handoff with no request counted since writes no record', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 300_000, { write: 2_000, tools: [ARM_CALL] })
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await end($, turnId)
    await engineClears($)
    // the cleared conversation's one request reports no usage, and it hands off.
    const next = await begin($, 'the continuation')
    await request($, seen, next, 53_000, { isUnreported: true })
    await arm($)
    await end($, next)
    await flush($)
    expect(seen.compacts).toHaveLength(1)
    expect(stored(seen).records.map(one => one.shape)).toEqual(['clear'])
  })

  test('the handoff step: the handoff skill, with or without its slash, and no other skill', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    // a slash anywhere but first is part of another skill's name.
    const others = [{ name: 'Skill', input: { skill: 'review' } }, { name: 'Skill', input: { skill: 'handoff/' } }]
    await request($, seen, turnId, 300_000, { write: 5_000, output: 2_000, tools: others })
    await request($, seen, turnId, 310_000, { write: 1_000, output: 1_000, tools: [{ name: 'Skill', input: { skill: '/handoff' } }] })
    await request($, seen, turnId, 311_000, { write: 1_000, output: 100, tools: [ARM_CALL] })
    await arm($)
    await end($, turnId)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual(counts(20, 1_100, 310_000 - 10 - 1_000 + 311_000 - 10 - 1_000, 2_000))
  })

  // installed from a marketplace, the skill is named with its plugin.
  test('the handoff step: the handoff skill under its plugin name', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 300_000, { write: 5_000, output: 2_000 })
    await request($, seen, turnId, 310_000, { write: 1_000, output: 1_000, tools: [{ name: 'Skill', input: { skill: 'auto-handoff:handoff' } }] })
    await request($, seen, turnId, 311_000, { write: 1_000, output: 100, tools: [ARM_CALL] })
    await arm($)
    await end($, turnId)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual(counts(20, 1_100, 310_000 - 10 - 1_000 + 311_000 - 10 - 1_000, 2_000))
  })

  test("the operator's /handoff turn is prep from its first request only: with that one uncounted, the prep starts at the handoff step", async ($, on) => {
    const seen = await session($, on)
    await typed($)
    const turnId = await begin($, '/handoff')
    await request($, seen, turnId, 290_000, { isUnreported: true })
    await request($, seen, turnId, 300_000, { write: 5_000, output: 2_000 })
    await request($, seen, turnId, 310_000, { write: 1_000, output: 1_000, tools: [ARM_CALL] })
    await arm($)
    await end($, turnId)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual(counts(10, 1_000, 310_000 - 10 - 1_000, 1_000))
  })

  test('a command of a tool other than the shell is no commit, and the recovery runs on', async ($, on) => {
    const seen = await session($, on)
    const next = await liveHandoff($, seen)
    await request($, seen, next, 100_000, { write: 3_000, output: 500, tools: [{ name: 'Monitor', input: { command: 'git commit -m "step"' } }] })
    await request($, seen, next, 104_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    const first = (liveRecord(0).recovery ?? {})['claude-opus-5-5'] as { input: number; output: number; read: number; write: number }
    expect(stored(seen).records[0]?.recovery).toEqual(
      counts(first.input + 10, first.output + 500, first.read + 100_000 - 10 - 3_000, first.write + 3_000),
    )
  })

  test('an edit with no handoff before it writes nothing to the store', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { write: 60_000, tools: [EDIT_CALL] })
    await flush($)
    expect(seen.store.get(CALIBRATION)).toBeUndefined()
  })

  test("the first edit after a handoff closes that handoff's recovery alone", async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    const next = await liveHandoff($, seen)
    await request($, seen, next, 100_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    expect(stored(seen).records.slice(0, 4)).toEqual(SEEDED)
    expect(stored(seen).records[4]?.recovery).toEqual(liveRecord(0).recovery)
  })

  test('a handoff whose handoff step no counted request took keeps an empty prep', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { write: 60_000 })
    await request($, seen, turnId, 101_000, { write: 1_000 })
    await arm($)
    await end($, turnId)
    await flush($)
    expect(stored(seen).records[0]?.prep).toEqual({})
  })
})

describe('the calibrated figure', () => {
  test('a fresh install is in auto, and the line gives the bootstrap figure', async ($, on) => {
    await session($, on)
    expect(await figure($)).toBe('400K')
    expect((await command($, 'context-target')).text).toMatch(/^Auto-handoff's context target for this project is auto: 400K tokens/)
  })

  test('with fewer than 5 records, the figure stays at 400K', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED.slice(0, 3)) })
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBeNull()
    expect(stored(seen).changedAt).toBeNull()
    await operatorCompacts($)
    expect(await figure($)).toBe('400K')
    expect((await command($, 'context-target')).text).toBe(
      "Auto-handoff's context target for this project is auto: 400K tokens, or half the window if that is smaller, " +
        'until 5 handoffs are recorded here (4 so far).',
    )
  })

  test('from 5 records on, the figure is the 2% left edge of the valley floor less the median landing gap', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(200_000)
    expect(stored(seen).changedAt).toEqual(expect.any(Number))
  })

  test("the operator's setting of the target keeps the calibrated figure: the next context takes it", async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    await liveHandoff($, seen)
    await command($, 'context-target 300K')
    await command($, 'context-target auto')
    expect(stored(seen).figure).toBe(200_000)
    await operatorCompacts($)
    expect(await figure($)).toBe('200K')
    expect((await command($, 'status')).text).toContain("The context target is auto: 200K tokens, calibrated from this project's handoffs.")
  })

  test('the first edit after a handoff keeps the figure and when it changed, and the next handoff puts the figure in force', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    const next = await liveHandoff($, seen)
    const { changedAt } = stored(seen)
    await request($, seen, next, 100_000, { write: 3_000, output: 500, tools: [EDIT_CALL] })
    expect(stored(seen).figure).toBe(200_000)
    expect(stored(seen).changedAt).toBe(changedAt)
    await end($, next)
    await flush($)
    await handOff($, seen)
    expect(await figure($)).toBe('200K')
    expect((await command($, 'status')).text).toContain("The context target is auto: 200K tokens, calibrated from this project's handoffs.")
  })

  test('the figure moves only at a handoff, never in the middle of a context', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    const next = await liveHandoff($, seen)
    // the context the handoff started keeps the line it began with.
    expect(await figure($)).toBe('400K')
    await request($, seen, next, 150_000, { write: 2_000 })
    expect(await figure($)).toBe('400K')
    expect((await command($, 'context-target')).text).toMatch(
      new RegExp(
        "^Auto-handoff's context target for this project is auto: 400K tokens, or half the window if that is smaller, in this context; " +
          "from the next handoff on, 200K, calibrated from this project's handoffs\\. It last changed on ",
      ),
    )
    // another session of the project moves the figure: this context keeps its line.
    seen.store.set(CALIBRATION, { ...stored(seen), figure: 260_000 })
    expect(await figure($)).toBe('400K')
    // from the next context on, the figure is the project's.
    await operatorCompacts($)
    expect(await figure($)).toBe('260K')
    seen.store.set(CALIBRATION, { ...stored(seen), figure: 270_000 })
    expect((await command($, 'context-target')).text).toMatch(
      /^Auto-handoff's context target for this project is auto: 260K tokens, calibrated from this project's handoffs; from the next handoff on, 270K\. It last changed on /,
    )
  })

  test('after a clear, the cleared conversation keeps the figure it started with', async ($, on) => {
    const seen = await start($, on, { store: seeded(SEEDED) })
    const turnId = await begin($)
    await request($, seen, turnId, 200_000, { write: 50_000, output: 1_000 })
    await request($, seen, turnId, 445_000, { write: 2_000, output: 1_000, tools: [ARM_CALL] })
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await end($, turnId)
    await engineClears($)
    const next = await begin($, 'the continuation')
    await request($, seen, next, 53_000, { write: 40_000, output: 700 })
    expect(stored(seen).records).toHaveLength(5)
    expect(stored(seen).figure).not.toBeNull()
    expect(await figure($)).toBe('400K')
  })

  // a reload loads the module again, a fresh instance, and starts the
  // session again; the session's state stays.
  acrossReload(
    'a reload of the mod keeps the figure of the context in force',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept, store: { [CALIBRATION]: { records: [], figure: 260_000, changedAt: 1_000 } } })
      expect(await figure($)).toBe('260K')
      seen.store.set(CALIBRATION, { records: [], figure: 280_000, changedAt: 2_000 })
      return seen
    },
    async ($, on, kept) => {
      await session($, on, { kept })
      expect(await figure($)).toBe('260K')
    },
  )

  test('the context tool and status give the calibrated figure from the next context on', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    await liveHandoff($, seen)
    await operatorCompacts($)
    expect(await figure($)).toBe('200K')
    // a response gives the gauge its reading: 90K, so the floor's lift
    // (its size plus 100K) stays under the figure.
    seen.usage = { window: 1_000_000, tokens: 90_000, percent: 9 }
    await end($, await begin($))
    expect(String((await $.tool.call({ tool: CONTEXT } as Parameters<Engine['tool']['call']>[0])).result)).toContain('Around 200K, a clean seam')
    expect((await command($, 'status')).text).toContain('around 200K, a clean seam is a good time to hand off')
  })

  test('on a subscription, the cache read is priced at the plan weight', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    seen.rateLimits = [{ kind: 'five_hour', percentUsed: 12 }, { kind: 'seven_day', percentUsed: 30 }]
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(305_000)
  })

  test("a gateway's spend limit is not a subscription: list prices", async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    seen.rateLimits = [{ kind: 'spend_limit', percentUsed: 40 }]
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(200_000)
  })

  test('the figure comes from the last 20 records, with the mix of shapes among them', async ($, on) => {
    const seen = await session($, on, { store: seeded(twenty()) })
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(214_000)
  })

  test('the limits clip the figure: never under the latest floor plus 100K', async ($, on) => {
    const records = SEEDED.map(one => ({ ...one, figure: one.landing - 400_000 }))
    const seen = await session($, on, { store: seeded(records) })
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(196_000)
  })

  // the ceiling is the window's, and sessions of one project may run on
  // models with different windows: the store keeps the figure past it, and
  // each window's ceiling clips it where it is used. each record landed
  // 100K under its figure, the most the gap still counts: the 2% edge,
  // 245.3K, less a gap of -100K is 345K.
  test('the limits clip the figure: never past the ceiling, where it is used', async ($, on) => {
    const records = SEEDED.map(one => ({ ...one, figure: one.landing + 100_000 }))
    const seen = await session($, on, { store: seeded(records) })
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(345_000)
    seen.usage = { window: 500_000 }
    await operatorCompacts($)
    expect(await figure($)).toBe('325K')
    expect((await command($, 'status')).text).toContain("The context target is auto: 325K tokens, calibrated from this project's handoffs.")
  })

  test('the ceiling is the window\'s: a smaller window clips lower', async ($, on) => {
    const records = SEEDED.map(one => ({ ...one, figure: one.landing + 100_000 }))
    const seen = await session($, on, { store: seeded(records) })
    seen.usage = { window: 400_000 }
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(345_000)
    await operatorCompacts($)
    expect(await figure($)).toBe('260K')
  })

  // on a 200K window the latest floor plus 100K, 196K, is past the ceiling,
  // 130K: the ceiling holds the figure where it is used. the store keeps the
  // figure no window clipped, 200K.
  test('where the two limits conflict, the ceiling holds the figure: in the line and status, not the store', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    const next = await handOff($, seen)
    // the next context runs on a model with a 200K window.
    seen.usage = { window: 200_000 }
    await request($, seen, next, 96_000, { write: 70_000, output: 800 })
    expect(stored(seen).figure).toBe(200_000)
    await operatorCompacts($)
    expect(await figure($)).toBe('130K')
    expect((await command($, 'status')).text).toContain("The context target is auto: 130K tokens, calibrated from this project's handoffs.")
    // a figure the project's next calculation set is clipped the same way:
    // on this window it is no change.
    seen.store.set(CALIBRATION, { ...stored(seen), figure: 300_000 })
    expect((await command($, 'status')).text).toContain("The context target is auto: 130K tokens, calibrated from this project's handoffs.")
    // on a 400K window, the ceiling is 260K.
    seen.usage = { window: 400_000 }
    expect((await command($, 'status')).text).toContain(
      "The context target is auto: 200K tokens, calibrated from this project's handoffs; from the next handoff on, 260K.",
    )
  })

  // the time the figure last changed is the figure in force's, on the
  // window that worked it out: on a 200K window a calculation that moves the
  // stored figure but leaves the window's figure at its ceiling, 130K,
  // changes nothing there.
  test("a calculation that leaves the window's figure at its ceiling keeps when it last changed", async ($, on) => {
    const seen = await session($, on, { store: { [CALIBRATION]: { records: SEEDED, figure: 250_000, changedAt: null } } })
    seen.usage = { window: 200_000 }
    await liveHandoff($, seen)
    expect(stored(seen).figure).not.toBe(250_000)
    expect(stored(seen).changedAt).toBeNull()
    await operatorCompacts($)
    const text = String((await command($, 'status')).text)
    expect(text).toContain("The context target is auto: 130K tokens, calibrated from this project's handoffs.")
    expect(text).not.toContain('It last changed on')
  })

  // a stored figure under the ceiling: the calculation moves the window's
  // figure to 130K, and the time is kept.
  test("a calculation that moves the window's figure is stamped", async ($, on) => {
    const seen = await session($, on, { store: { [CALIBRATION]: { records: SEEDED, figure: 120_000, changedAt: null } } })
    seen.usage = { window: 200_000 }
    await liveHandoff($, seen)
    expect(stored(seen).changedAt).toEqual(expect.any(Number))
    await operatorCompacts($)
    expect((await command($, 'status')).text).toContain("The context target is auto: 130K tokens, calibrated from this project's handoffs. It last changed on ")
  })

  // a project used with a 200K model and a 1M model: the figure the 200K
  // session worked out is not held to the 200K window's ceiling for the 1M
  // sessions after it.
  test("a figure worked out on a 200K window gives a context on a 1M window the 1M window's figure", async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    const next = await handOff($, seen)
    seen.usage = { window: 200_000 }
    await request($, seen, next, 96_000, { write: 70_000, output: 800 })
    // the next context runs on a model with a 1M window.
    seen.usage = { window: 1_000_000 }
    await operatorCompacts($)
    expect(await figure($)).toBe('200K')
    expect((await command($, 'status')).text).toContain("The context target is auto: 200K tokens, calibrated from this project's handoffs.")
    seen.usage = { window: 1_000_000, tokens: 90_000, percent: 9 }
    await end($, await begin($))
    expect(String((await $.tool.call({ tool: CONTEXT } as Parameters<Engine['tool']['call']>[0])).result)).toContain('Around 200K, a clean seam')
    expect((await command($, 'status')).text).toContain('around 200K, a clean seam is a good time to hand off')
  })

  test('a fixed target keeps the line; calibration still records, and keeps the figure auto would set', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    await command($, 'context-target 500K')
    const setAt = stored(seen).changedAt
    await seen.clock.advance(60_000)
    await liveHandoff($, seen)
    // the live record keeps the figure in force, 500K, so its gap is -55K
    // and the median gap 40K.
    expect(stored(seen).records).toHaveLength(5)
    expect(stored(seen).records[4]?.figure).toBe(500_000)
    expect(stored(seen).figure).toBe(205_000)
    // the figure in force is the fixed one: it last changed when the operator set it.
    expect(stored(seen).changedAt).toBe(setAt)
    await operatorCompacts($)
    expect(await figure($)).toBe('500K')
    await command($, 'context-target auto')
    expect(await figure($)).toBe('205K')
  })

  test("the record keeps the figure the line gave, lifted to a fresh context's size plus 100K", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000 }
    await attempt($, seen)
    // the first reading after that compaction measures a 350K floor; the
    // next compaction's line takes it up.
    seen.usage = { window: 1_000_000, tokens: 350_000, percent: 35 }
    await end($, await begin($))
    await attempt($, seen)
    expect(await figure($)).toBe('450K')
    await handOff($, seen)
    expect(stored(seen).records.at(-1)?.figure).toBe(450_000)
  })

  test('a newer record with no floor yet: each shape keeps its latest measured floor', async ($, on) => {
    const seen = await newerRecordWithNoFloor($, on, SEEDED)
    expect(stored(seen).figure).toBe(204_000)
  })

  test('a newer record with no floor yet: the floor limit keeps the latest measured floor plus 100K', async ($, on) => {
    const seen = await newerRecordWithNoFloor($, on, SEEDED.map(one => ({ ...one, figure: one.landing - 400_000 })), one => one.landing - 400_000)
    expect(stored(seen).figure).toBe(196_000)
  })

  // an idle handoff lands where the context stood when the session went
  // idle, not past the figure: here 152K under 400K. it is recorded, marked,
  // and counts toward the handoff cost, the floor, the growth and the mix
  // of shapes, but not toward the landing gap: the gap is the four seeded
  // handoffs' median, 45K, and the figure 173K. with the idle handoff in the
  // gap, the gap is 40K and the figure 178K.
  // the next context's first edit rewrites the record with its whole
  // recovery: the idle mark stays, and the gap still leaves the handoff out.
  test('an idle handoff is recorded, and left out of the landing gap alone', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    const next = await idleHandoff($, seen)
    expect(stored(seen).records).toEqual([...SEEDED, { ...unfinished(idleRecord(0)), at: expect.any(Number) }])
    expect(stored(seen).figure).toBe(173_000)
    const text = await metrics($)
    expect(text).toContain('Handoffs recorded: 5 (4 compact, 1 clear); the figure uses the last 20.')
    expect(text).toContain('\nfloor 59K: the latest floor of each shape, mixed by count (compact 60K, clear 53K)\n')
    expect(text).toContain(
      '\nlanding gap +45K: the median of how far past the figure in force a handoff landed, over 4 of the 5 handoffs, ' +
        'leaving out 1 idle: an idle handoff lands where the context stood when the session went idle, not past the figure\n',
    )
    expect(text).toContain(
      '\nhandoff cost 536K: the median of prep, summary and recovery, mixed by count, leaving out 1 unfinished: a recovery is whole at the first edit or commit\n',
    )
    expect(text).toContain('\ngrowth 2.05K tokens per request: the median\n')
    expect(text).toContain('\nAuto sets the figure at the 2% edge less the gap: 173K.\n')
    await request($, seen, next, 64_000, { write: 4_000, output: 500 })
    await request($, seen, next, 66_000, { write: 1_000, output: 300, tools: [EDIT_CALL] })
    const recovery = counts(20, 1_100, 60_000 - 10 - 45_000 + 64_000 - 10 - 4_000, 49_000)
    expect(stored(seen).records).toEqual([...SEEDED, { ...idleRecord(0), at: expect.any(Number), recovery }])
    expect(await metrics($)).toContain(
      '\nlanding gap +45K: the median of how far past the figure in force a handoff landed, over 4 of the 5 handoffs, ' +
        'leaving out 1 idle: an idle handoff lands where the context stood when the session went idle, not past the figure\n',
    )
  })

  // no idle handoff clears: the idle request's turn is the mod's own, so the
  // operator's /handoff gives it no shape (a turn another source started
  // never gets the operator's permission), and an idle arm compacts.
  // a handoff of the operator's held over for a turn that never starts is
  // crossed by the hold timer within seconds, long before an idle request.

  // an operator-typed handoff is no idle one, and no more led by the
  // figure: it carries the operator's mark, not the idle one, and its
  // landing is left out of the gap, by compaction as by clear.
  test("the operator's /handoff, by compaction and then by clear, is recorded as the operator's, and left out of the gap", async ($, on) => {
    const seen = await start($, on, { store: seeded(SEEDED) })
    await typed($)
    const first = await begin($, '/handoff')
    await request($, seen, first, 300_000, { write: 5_000, output: 2_000 })
    await request($, seen, first, 310_000, { write: 1_000, output: 1_000, tools: [ARM_CALL] })
    await arm($)
    seen.outcome = { tokensBefore: 310_000, tokensAfter: 96_000, usage: SUMMARY }
    await end($, first)
    await flush($)
    const next = await begin($, 'the continuation')
    await request($, seen, next, 96_000, { write: 70_000, output: 800 })
    await request($, seen, next, 250_000, { write: 2_000, output: 1_000 })
    await end($, next)
    await typed($, OPERATOR, 'clear')
    const second = await begin($, '/handoff clear')
    await request($, seen, second, 260_000, { write: 1_000, output: 1_000, tools: [ARM_CALL] })
    await arm($)
    await turnEnd($)
    await end($, second)
    await engineClears($)
    const cleared = await begin($, 'the continuation')
    await request($, seen, cleared, 53_000, { write: 40_000, output: 700 })
    expect(stored(seen).records.slice(4).map(one => [one.shape, 'isIdle' in one, one.isOperators])).toEqual([['compact', false, true], ['clear', false, true]])
    expect(stored(seen).records.slice(0, 4).every(one => !('isOperators' in one))).toBe(true)
    expect(await metrics($)).toContain(
      '\nlanding gap +45K: the median of how far past the figure in force a handoff landed, over 4 of the 6 handoffs, ' +
        "leaving out 2 of the operator's: the operator's own /handoff lands where the operator chose, not past the figure\n",
    )
  })

  test('a record from another session of the project counts at the next calculation', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED.slice(0, 3)) })
    const next = await handOff($, seen)
    // another session wrote its record while this one compacted.
    const now = stored(seen)
    seen.store.set(CALIBRATION, { ...now, records: [...now.records.slice(0, 3), SEEDED[3] as Rec, ...now.records.slice(3)] })
    await request($, seen, next, 96_000, { write: 70_000, output: 800 })
    expect(stored(seen).records).toHaveLength(5)
    expect(stored(seen).figure).toBe(200_000)
  })
})
