// /auto-handoff metrics: the cost table the calibrated figure comes from,
// its inputs, and where each weight comes from. read-only, for anyone, in
// any mode. the figures expected here were worked out from the cost model's
// rule independently of the mod's code, over the same records.
import { describe, expect, test } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import { session, command } from './harness'
import { CALIBRATION, SEEDED, counts, seeded, liveRecord, stored, twenty } from './calibrate-shared'
import type { Rec, Spend } from './calibrate-shared'
import { SNAPSHOT, amount, calibrate, weight } from '../hooks/calibration'

// the four seeded records and the live one, all five complete.
const FIVE = [...SEEDED, liveRecord(500_000)]

// the same five, with every count on another model.
function onModel(spend: Spend, model: string): Spend {
  return Object.fromEntries(Object.values(spend).map(counted => [model, counted]))
}
const SONNET = FIVE.map(one => ({
  ...one,
  spend: onModel(one.spend, 'claude-sonnet-4-5'),
  prep: onModel(one.prep, 'claude-sonnet-4-5'),
  summary: onModel(one.summary, 'claude-sonnet-4-5'),
  recovery: one.recovery === null ? null : onModel(one.recovery, 'claude-sonnet-4-5'),
}))

async function metrics($: Parameters<typeof command>[0], origin?: PromptOrigin, words = 'metrics'): Promise<string> {
  return String((await command($, words, origin)).text)
}

// twenty(), its newest k records idle handoffs that landed at 150K under the
// 400K figure, all else kept.
function idleNewest(k: number): Rec[] {
  return twenty().map((one, i) => (i >= 20 - k ? { ...one, landing: 150_000, isIdle: true } : one))
}

// why metrics leaves an idle handoff out of the landing gap.
const IDLE_WHY = 'an idle handoff lands where the context stood when the session went idle'

// twenty(), its newest k records the operator's own handoffs that landed at
// 150K under the 400K figure, all else kept.
function operatorsNewest(k: number): Rec[] {
  return twenty().map((one, i) => (i >= 20 - k ? { ...one, landing: 150_000, isOperators: true } : one))
}

// twenty(), its newest k records claude's own handoffs that landed at 150K
// under the 400K figure, all else kept.
function claudesNewest(k: number): Rec[] {
  return twenty().map((one, i) => (i >= 20 - k ? { ...one, landing: 150_000 } : one))
}

// why metrics leaves the operator's own handoff out of the landing gap.
const OPERATOR_WHY = "the operator's own /handoff lands where the operator chose"

// why metrics leaves out a handoff that landed far under the figure.
const FAR_WHY = 'a handoff that landed more than 100K under the figure in force was not led by it'

describe('/auto-handoff metrics', () => {
  test('with fewer than 5 handoffs, it says how many so far, and the figure stays at 400K', async ($, on) => {
    await session($, on, { store: seeded(SEEDED.slice(0, 3)) })
    const text = await metrics($)
    expect(text).toContain('Auto engages after 5 handoffs: 3 of 5 so far. Until then the figure stays at 400K tokens, or half the window if that is smaller.')
    expect(text).not.toContain('<- the cheapest')
  })

  test('with none, it says 0 of 5, and lists no weights', async ($, on) => {
    await session($, on)
    const text = await metrics($)
    expect(text).toContain('Auto engages after 5 handoffs: 0 of 5 so far.')
    expect(text).not.toContain('Weights')
  })

  test('it prints the cost table: where a handoff lands and the figure to set, the 2% edge and the cheapest marked', async ($, on) => {
    await session($, on, { store: seeded(FIVE) })
    const lines = (await metrics($)).split('\n')
    expect(lines).toContain('   lands  figure     cost handoffs per 10,000 requests')
    expect(lines).toContain('    243K    198K   +2.00%      131  <- the 2% edge')
    expect(lines).toContain('    300K    255K   +0.02%       96')
    expect(lines).toContain('    295K    250K   +0.00%       99  <- the cheapest')
    // the rows run from the first 50K step past the floor to the window.
    const rows = lines.filter(line => /^ {2,}\d+K {2,}/.test(line))
    expect(rows[0]).toMatch(/^ {4}100K/)
    expect(rows.at(-1)).toMatch(/^ {3}1000K/)
    // in order of where a handoff lands.
    const lands = rows.map(line => Number(/^ *(\d+)K/.exec(line)?.[1]))
    expect(lands).toEqual([...lands].sort((x, y) => x - y))
    expect(lines).toContain('Auto sets the figure at the 2% edge less the gap: 198K.')
  })

  test("it prints the inputs, and each shape's cheapest landing", async ($, on) => {
    await session($, on, { store: seeded(FIVE) })
    const text = await metrics($)
    expect(text).toContain('Handoffs recorded: 5 (4 compact, 1 clear); the figure uses the last 20.')
    expect(text).toContain('Inputs (sizes in tokens; costs in weighted tokens, at the weights below):')
    expect(text).toContain('Cost per request by where a handoff lands, against the cheapest:')
    expect(text).toContain('floor 87K: the latest floor of each shape, mixed by count (compact 96K, clear 53K)')
    expect(text).toContain('landing gap +45K: the median of how far past the figure in force a handoff landed')
    expect(text).toContain('handoff cost 524K: the median of prep, summary and recovery, mixed by count')
    expect(text).toContain('growth 2.05K tokens per request: the median')
    expect(text).toContain('carrying price 0.050: what reading one token of context costs, per request')
    expect(text).toContain('base cost 6.30K per request: the median of what a request costs besides reading its context')
    expect(text).toContain("Each shape's cheapest landing: compact 306K, clear 249K.")
  })

  test("it names each weight's source and date", async ($, on) => {
    await session($, on, { store: seeded(FIVE) })
    const text = await metrics($)
    expect(text).toContain('Weights, per input token of each model:\nclaude-opus-5-5: output 5, cache write 1.25 (the 5-minute rate), cache read 0.05')
    expect(text).toContain('Prices: list prices from the snapshot the mod ships, dated 2026-12-21.')
    expect(text).toContain('This account uses an API key (it reports no subscription rate-limit windows), so list prices apply.')
  })

  test('on a subscription, it names the plan weight of a cache read, and its date', async ($, on) => {
    const seen = await session($, on, { store: seeded(FIVE) })
    seen.rateLimits = [{ kind: 'five_hour', percentUsed: 12 }]
    const text = await metrics($)
    expect(text).toContain('claude-opus-5-5: output 5, cache write 2 (the 1-hour rate), cache read 0.014')
    expect(text).toContain(
      'This account is on a subscription (it reports rate-limit windows), so a cache read counts 0.28 of its list price: ' +
        'the plan weight, 0.014 of an input token on Opus 5.5, measured 2026-10-17.',
    )
    expect(text).toContain('    348K    303K   +2.00%       79  <- the 2% edge')
  })

  // Sonnet 4.5 reads a cache read at 0.1 of an input token, Opus 5.5 at 0.05.
  test("records on another model are weighed by that model's own list prices", async ($, on) => {
    await session($, on, { store: seeded(SONNET) })
    const text = await metrics($)
    expect(text).toContain('claude-sonnet-4-5: output 5, cache write 1.25 (the 5-minute rate), cache read 0.1\n')
    expect(text).toContain('The 2% edge less the gap comes to 173K, under the latest floor plus 100K (196K), so the figure is 196K.')
  })

  test("on a subscription, records on another model weigh a cache read at the plan's share of that model's list price", async ($, on) => {
    const seen = await session($, on, { store: seeded(SONNET) })
    seen.rateLimits = [{ kind: 'five_hour', percentUsed: 12 }]
    const text = await metrics($)
    expect(text).toContain('claude-sonnet-4-5: output 5, cache write 2 (the 1-hour rate), cache read 0.028\n')
    expect(text).toContain('Auto sets the figure at the 2% edge less the gap: 243K.')
  })

  test('it says when a limit clipped the figure: the latest floor plus 100K', async ($, on) => {
    await session($, on, { store: seeded(FIVE.map((one, i) => (i < 4 ? { ...one, figure: one.landing - 400_000 } : one))) })
    expect(await metrics($)).toContain(
      'The 2% edge less the gap comes to -157K, under the latest floor plus 100K (196K), so the figure is 196K.',
    )
  })

  test('it says when a limit clipped the figure: the ceiling', async ($, on) => {
    // four landed 100K under the figure, the most the gap still counts.
    const seen = await session($, on, { store: seeded(FIVE.map((one, i) => (i < 4 ? { ...one, figure: one.landing + 100_000 } : one))) })
    seen.usage = { window: 500_000 }
    expect(await metrics($)).toContain(
      'The 2% edge less the gap comes to 343K, past the ceiling, 65% of the window (325K), so the figure is 325K.',
    )
  })

  // on a 200K window the latest floor plus 100K, 196K, is past the ceiling, 130K.
  test('where the two limits conflict, the ceiling holds the figure', async ($, on) => {
    const seen = await session($, on, { store: seeded(FIVE) })
    seen.usage = { window: 200_000 }
    expect(await metrics($)).toContain('The 2% edge less the gap comes to 198K, past the ceiling, 65% of the window (130K), so the figure is 130K.')
  })

  test('where the two limits conflict under the edge less the gap, it names the ceiling that set the figure', async ($, on) => {
    const seen = await session($, on, { store: seeded(FIVE.map((one, i) => (i < 4 ? { ...one, figure: one.landing - 400_000 } : one))) })
    seen.usage = { window: 200_000 }
    expect(await metrics($)).toContain(
      'The 2% edge less the gap comes to -157K, under the latest floor plus 100K (196K), which is past the ceiling, ' +
        '65% of the window (130K), so the figure is 130K.',
    )
  })

  test('anyone may run it, and it changes nothing', async ($, on) => {
    const seen = await session($, on, { store: seeded(FIVE) })
    for (const origin of [{ kind: 'plugin', name: 'other' }, { kind: 'sdk' }] as PromptOrigin[]) {
      expect(await metrics($, origin)).toContain('<- the 2% edge')
    }
    expect(stored(seen)).toEqual({ records: FIVE, figure: null, changedAt: null })
    expect(seen.store.has(CALIBRATION)).toBe(true)
  })

  test('it uses the last 20 records of a store that holds more', async ($, on) => {
    await session($, on, { store: seeded([...twenty(), liveRecord(500_000)]) })
    const text = await metrics($)
    expect(text).toContain('Handoffs recorded: 20 (20 compact); the figure uses the last 20.')
    expect(text).toContain('Auto sets the figure at the 2% edge less the gap: 214K.')
  })

  // records with no idle mark, as the store held them before idle handoffs
  // were marked: each counts toward the gap, as it did.
  test('it names how many handoffs the gap is taken over, and how many idle ones it leaves out', async ($, on) => {
    const seen = await session($, on, { store: seeded(FIVE) })
    expect((await metrics($)).split('\n')).toContain(
      'landing gap +45K: the median of how far past the figure in force a handoff landed, over 5 of the 5 handoffs',
    )
    seen.store.set(CALIBRATION, { records: idleNewest(10), figure: null, changedAt: null })
    const lines = (await metrics($)).split('\n')
    expect(lines).toContain('Handoffs recorded: 20 (19 compact, 1 clear); the figure uses the last 20.')
    expect(lines).toContain(
      'landing gap +40K: the median of how far past the figure in force a handoff landed, over 10 of the 20 handoffs, ' +
        `leaving out 10 idle: ${IDLE_WHY}, not past the figure`,
    )
    expect(lines).toContain('Auto sets the figure at the 2% edge less the gap: 210K.')
  })

  // the one handoff the figure led to among the 20 is the clear, 50K past
  // it: that is the gap, and a gap is subtracted.
  test('with one handoff among the last 20 that the figure led to, it takes the gap from that one, and says so', async ($, on) => {
    await session($, on, { store: seeded(idleNewest(19)) })
    const lines = (await metrics($)).split('\n')
    expect(lines).toContain(
      'landing gap +50K: the median of how far past the figure in force a handoff landed, over 1 of the 20 handoffs, ' +
        `leaving out 19 idle: ${IDLE_WHY}, not past the figure`,
    )
    expect(lines).toContain('Auto sets the figure at the 2% edge less the gap: 200K.')
  })

  test('with no handoff among the last 20 that the figure led to, it says that no gap is subtracted, and why', async ($, on) => {
    await session($, on, { store: seeded(FIVE.map(one => ({ ...one, isIdle: true }))) })
    const lines = (await metrics($)).split('\n')
    expect(lines).toContain(`landing gap none: none of the 5 handoffs was led by the figure (${IDLE_WHY}), so no gap is subtracted`)
    expect(lines).toContain('    243K    243K   +2.00%      131  <- the 2% edge')
    expect(lines).toContain('Auto sets the figure at the 2% edge less the gap: 243K.')
  })

  // twenty() with its newest 10 marked as the operator's, landing at 150K:
  // the gap is taken over the other 10. then 5 of those 10 marked idle
  // instead: each kind is named with its count.
  test("it names how many of the operator's own handoffs it leaves out of the gap", async ($, on) => {
    const seen = await session($, on, { store: seeded(operatorsNewest(10)) })
    const lines = (await metrics($)).split('\n')
    expect(lines).toContain(
      'landing gap +40K: the median of how far past the figure in force a handoff landed, over 10 of the 20 handoffs, ' +
        `leaving out 10 of the operator's: ${OPERATOR_WHY}, not past the figure`,
    )
    expect(lines).toContain('Auto sets the figure at the 2% edge less the gap: 210K.')
    // both kinds left out: each is named with its count.
    seen.store.set(CALIBRATION, { records: operatorsNewest(10).map((one, i) => (i >= 15 ? { ...one, isOperators: undefined, isIdle: true } : one)), figure: null, changedAt: null })
    expect((await metrics($)).split('\n')).toContain(
      'landing gap +40K: the median of how far past the figure in force a handoff landed, over 10 of the 20 handoffs, ' +
        `leaving out 5 idle: ${IDLE_WHY}, and 5 of the operator's: ${OPERATOR_WHY}, not past the figure`,
    )
  })

  test("it names how many of claude's own handoffs that landed far under the figure it leaves out of the gap", async ($, on) => {
    const seen = await session($, on, { store: seeded(claudesNewest(10)) })
    expect((await metrics($)).split('\n')).toContain(
      'landing gap +40K: the median of how far past the figure in force a handoff landed, over 10 of the 20 handoffs, ' +
        `leaving out 10 that landed far under it: ${FAR_WHY}, not past the figure`,
    )
    // with every kind left out, each is named with its count, and with none led, why none is subtracted.
    const mixed = claudesNewest(10).map((one, i) => (i >= 17 ? { ...one, isIdle: true } : i >= 14 ? { ...one, isOperators: true } : one))
    seen.store.set(CALIBRATION, { records: mixed, figure: null, changedAt: null })
    expect((await metrics($)).split('\n')).toContain(
      'landing gap +40K: the median of how far past the figure in force a handoff landed, over 10 of the 20 handoffs, ' +
        `leaving out 3 idle: ${IDLE_WHY}, and 3 of the operator's: ${OPERATOR_WHY}, and 4 that landed far under it: ${FAR_WHY}, not past the figure`,
    )
    seen.store.set(CALIBRATION, { records: FIVE.map(one => ({ ...one, landing: one.figure - 100_001 })), figure: null, changedAt: null })
    expect((await metrics($)).split('\n')).toContain(`landing gap none: none of the 5 handoffs was led by the figure (${FAR_WHY}), so no gap is subtracted`)
  })

  test("with only the operator's own handoffs among the last 20, it says that no gap is subtracted, and why", async ($, on) => {
    await session($, on, { store: seeded(FIVE.map(one => ({ ...one, isOperators: true }))) })
    const lines = (await metrics($)).split('\n')
    expect(lines).toContain(`landing gap none: none of the 5 handoffs was led by the figure (${OPERATOR_WHY}), so no gap is subtracted`)
    expect(lines).toContain('Auto sets the figure at the 2% edge less the gap: 243K.')
  })

  test("a stored operator's mark that is no flag is no mark: the handoff counts toward the gap", async ($, on) => {
    const seen = await session($, on)
    for (const mark of ['yes', 1, false, null, {}]) {
      seen.store.set(CALIBRATION, { records: FIVE.map(one => ({ ...one, isOperators: mark })), figure: null, changedAt: null })
      expect((await metrics($)).split('\n'), JSON.stringify(mark)).toContain(
        'landing gap +45K: the median of how far past the figure in force a handoff landed, over 5 of the 5 handoffs',
      )
    }
  })

  test('a stored idle mark that is no flag is no mark: the handoff counts toward the gap', async ($, on) => {
    const seen = await session($, on)
    for (const mark of ['yes', 1, false, null, {}]) {
      seen.store.set(CALIBRATION, { records: FIVE.map(one => ({ ...one, isIdle: mark })), figure: null, changedAt: null })
      expect((await metrics($)).split('\n'), JSON.stringify(mark)).toContain(
        'landing gap +45K: the median of how far past the figure in force a handoff landed, over 5 of the 5 handoffs',
      )
    }
  })

  test('with no reading of the account yet, it takes the one the last calculation saw', async ($, on) => {
    await session($, on, { store: { [CALIBRATION]: { records: FIVE, figure: null, changedAt: null, isPlan: true } } })
    expect(await metrics($)).toContain('This account is on a subscription (it reports rate-limit windows)')
  })

  test('with a reading of the account, it takes that one over the one the store holds', async ($, on) => {
    const seen = await session($, on, { store: { [CALIBRATION]: { records: FIVE, figure: null, changedAt: null, isPlan: false } } })
    seen.rateLimits = [{ kind: 'five_hour', percentUsed: 12 }]
    expect(await metrics($)).toContain('This account is on a subscription (it reports rate-limit windows)')
    seen.store.set(CALIBRATION, { records: FIVE, figure: null, changedAt: null, isPlan: true })
    // a gateway's spend limit is a reading, and no subscription.
    seen.rateLimits = [{ kind: 'spend_limit', percentUsed: 40 }]
    expect(await metrics($)).toContain('This account uses an API key')
  })

  test('a word after metrics other than refresh gets the usage', async ($, on) => {
    await session($, on)
    expect(await metrics($, undefined, 'metrics maybe')).toMatch(/^Usage: \/auto-handoff on\|off\|status/)
  })

  test("with no next context's first request recorded, it says so, and gives no table", async ($, on) => {
    const seen = await session($, on)
    // a floor that does not read is none.
    for (const floor of [null, 'x']) {
      seen.store.set(CALIBRATION, { records: FIVE.map(one => ({ ...one, floor })), figure: null, changedAt: null })
      const text = await metrics($)
      expect(text, String(floor)).toContain("Auto holds the figure it has: no handoff's next context has run its first request yet.")
      expect(text, String(floor)).not.toContain('<- the cheapest')
    }
  })

  test('with no context of two requests, it says so, and gives no table', async ($, on) => {
    const seen = await session($, on)
    // a growth that does not read is none.
    for (const growth of [null, 'fast']) {
      seen.store.set(CALIBRATION, { records: FIVE.map(one => ({ ...one, requests: 1, growth })), figure: null, changedAt: null })
      const text = await metrics($)
      expect(text, String(growth)).toContain('Auto holds the figure it has: no recorded context had two requests to measure its growth from.')
      expect(text, String(growth)).not.toContain('<- the cheapest')
    }
  })

  test('with records that give no cheapest point, it says so, and gives no table', async ($, on) => {
    const seen = await session($, on)
    for (const [why, records] of [
      ['no growth', FIVE.map(one => ({ ...one, growth: 0 }))],
      ['a handoff that cost nothing', FIVE.map(one => ({ ...one, prep: {}, summary: {}, recovery: {} }))],
      ['contexts that read no token', FIVE.map(one => ({ ...one, spend: {} }))],
      // a damaged store's growth, so large that the edge is no number.
      ['growth past measure', FIVE.map(one => ({ ...one, growth: 1e308 }))],
    ] as const) {
      seen.store.set(CALIBRATION, { records, figure: null, changedAt: null })
      const text = await metrics($)
      expect(text, why).toContain('Auto holds the figure it has: the records give no cheapest point.')
      expect(text, why).not.toContain('<- the cheapest')
    }
  })

  test('a stored record that does not read is left out', async ($, on) => {
    const seen = await session($, on)
    const base = SEEDED[0] as Rec
    const spend = (field: string) => ({ 'claude-opus-5-5': { input: 1, output: 1, read: 1, write: 1, [field]: 'x' } })
    for (const bad of [
      null,
      { at: 'x' },
      { ...base, at: 'x' },
      { ...base, figure: 'x' },
      { ...base, landing: 'x' },
      { ...base, requests: 'x' },
      { ...base, shape: 'other' },
      { ...base, spend: spend('input') },
      { ...base, spend: spend('output') },
      { ...base, spend: spend('read') },
      { ...base, spend: spend('write') },
      { ...base, spend: 5 },
      { ...base, spend: { 'claude-opus-5-5': null } },
      // a store edited by hand can hold a number JSON reads as no finite one.
      { ...base, landing: Infinity },
      { ...base, prep: null },
      { ...base, summary: 'x' },
      { ...base, recovery: 'x' },
    ]) {
      seen.store.set(CALIBRATION, { records: [...SEEDED, bad], figure: null, changedAt: null })
      expect(await metrics($), JSON.stringify(bad)).toContain('Auto engages after 5 handoffs: 4 of 5 so far.')
    }
  })

  test('a shape whose latest floor or handoff cost does not read is left out of the mix', async ($, on) => {
    const seen = await session($, on)
    const clear = SEEDED[1] as Rec
    for (const [why, odd] of [
      // the first request's write was lost, and the recovery's was kept.
      ['a clear with a cost and no floor', { ...clear, floor: null }],
      ['a clear with a floor and no cost', { ...clear, recovery: null }],
    ] as const) {
      seen.store.set(CALIBRATION, { records: FIVE.map(one => (one.shape === 'clear' ? odd : one)), figure: null, changedAt: null })
      expect(await metrics($), why).toContain('floor 96K: the latest floor of each shape, mixed by count (compact 96K)')
    }
  })

  // FIVE, the records at `at` unfinished: no edit ended their recovery.
  const unfinished = (...at: number[]) => FIVE.map((one, i) => (at.includes(i) ? { ...one, isPartial: true } : one))
  const COST = ': the median of prep, summary and recovery, mixed by count'
  const UNFINISHED_WHY = 'a recovery is whole at the first edit or commit'

  // the clear, at 1, is the only one of its shape, so its recovery is taken
  // though unfinished, and it is not one left out.
  test('it says how many unfinished recoveries it leaves out of the handoff cost, and none when it leaves none', async ($, on) => {
    const seen = await session($, on, { store: seeded(unfinished(4)) })
    expect((await metrics($)).split('\n')).toContain(`handoff cost 536K${COST}, leaving out 1 unfinished: ${UNFINISHED_WHY}`)
    seen.store.set(CALIBRATION, { records: unfinished(0, 1, 4), figure: null, changedAt: null })
    expect((await metrics($)).split('\n')).toContain(`handoff cost 524K${COST}, leaving out 2 unfinished: ${UNFINISHED_WHY}`)
    // no shape has a whole one: each takes the unfinished, and stays in the mix.
    seen.store.set(CALIBRATION, { records: unfinished(0, 1, 2, 3, 4), figure: null, changedAt: null })
    const lines = (await metrics($)).split('\n')
    expect(lines).toContain(`handoff cost 524K${COST}`)
    expect(lines).toContain('floor 87K: the latest floor of each shape, mixed by count (compact 96K, clear 53K)')
  })

  test('a stored mark of an unfinished recovery that is no flag is no mark: the recovery counts as whole', async ($, on) => {
    const seen = await session($, on)
    for (const mark of ['yes', 1, false, null, {}]) {
      seen.store.set(CALIBRATION, { records: FIVE.map((one, i) => (i === 4 ? { ...one, isPartial: mark } : one)), figure: null, changedAt: null })
      expect((await metrics($)).split('\n'), JSON.stringify(mark)).toContain(`handoff cost 524K${COST}`)
    }
  })

  test('a record with no request, or no token of context, adds nothing to the base cost or the carrying price', async ($, on) => {
    const seen = await session($, on)
    const extra = { ...(SEEDED[0] as Rec), at: 600_000 }
    const texts: string[] = []
    for (const odd of [{ ...extra, requests: 0 }, { ...extra, spend: {} }]) {
      seen.store.set(CALIBRATION, { records: [...FIVE, odd], figure: null, changedAt: null })
      texts.push(await metrics($))
    }
    expect(texts[0]).toContain('<- the cheapest')
    expect(texts[0]).toBe(texts[1])
  })

  test('a context of one request is left out of the growth median', async ($, on) => {
    await session($, on, { store: seeded(FIVE.map((one, i) => (i === 1 ? { ...one, requests: 1, growth: null } : one))) })
    // the median of 2,050, 1,950, 2,000 and 69,000.
    expect(await metrics($)).toContain('growth 2.02K tokens per request: the median')
  })

  test('a handoff cost of a million weighted tokens or more reads in millions', async ($, on) => {
    await session($, on, { store: seeded(FIVE.map(one => ({ ...one, prep: counts(0, 200_000, 0, 0) }))) })
    expect(await metrics($)).toMatch(/\nhandoff cost \d+\.\d\dM: the median of prep, summary and recovery, mixed by count\n/)
  })

  test('it shows the target as status does', async ($, on) => {
    await session($, on, { store: { [CALIBRATION]: { records: FIVE, figure: 208_000, changedAt: 1_000 } } })
    const [title, target] = (await metrics($)).split('\n')
    expect(title).toBe('Auto-handoff metrics for this project.')
    expect(target?.startsWith("The context target is auto: 208K tokens, calibrated from this project's handoffs. It last changed on ")).toBe(true)
    // status's sentence on the target is its last here, word for word.
    expect(String((await command($, 'status')).text).endsWith(` ${target}`)).toBe(true)
  })

  test("the weights list each model a record names, in its spend, prep, summary or recovery", async ($, on) => {
    const last = liveRecord(500_000)
    const one = { input: 10, output: 0, read: 0, write: 0 }
    const mixed = {
      ...last,
      prep: { ...last.prep, 'claude-sonnet-4-5': one },
      summary: { ...last.summary, 'claude-haiku-4-5': one },
      recovery: { ...(last.recovery ?? {}), 'claude-opus-4-5': one },
    }
    await session($, on, { store: seeded([...SEEDED, mixed]) })
    const text = await metrics($)
    for (const model of ['claude-haiku-4-5', 'claude-opus-4-5', 'claude-opus-5-5', 'claude-sonnet-4-5']) expect(text).toContain(`\n${model}: output `)
  })

  for (const part of ['prep', 'summary', 'recovery'] as const) {
    test(`a model the prices lack holds the figure, named in a record's ${part} alone`, async ($, on) => {
      const last = liveRecord(500_000)
      const odd = { ...last, [part]: { ...(last[part] ?? {}), 'claude-opus-7': { input: 10, output: 0, read: 0, write: 0 } } }
      await session($, on, { store: seeded([...SEEDED, odd]) })
      expect(await metrics($)).toContain('Auto holds the figure it has: the prices have no model claude-opus-7.')
    })
  }

  test('with two models the prices lack, it names the first the records hold', async ($, on) => {
    const odd = (one: Rec, model: string) => ({ ...one, spend: onModel(one.spend, model) })
    await session($, on, { store: seeded(FIVE.map((one, i) => (i === 1 ? odd(one, 'claude-opus-7') : i === 3 ? odd(one, 'claude-opus-8') : one))) })
    expect(await metrics($)).toContain('Auto holds the figure it has: the prices have no model claude-opus-7.')
  })

  // where each line stands: the line of each start, in this order, and no
  // other line.
  const order = (text: string, starts: string[]) => {
    const lines = text.split('\n')
    return { count: lines.length, at: starts.map(start => lines.findIndex(line => line.startsWith(start))) }
  }

  test('with fewer than 5 handoffs, the lines run: the title, the target, the count so far, the weights, the prices, the account', async ($, on) => {
    await session($, on, { store: seeded(SEEDED.slice(0, 3)) })
    const starts = ['Auto-handoff metrics for this project.', 'The context target is ', 'Auto engages after 5 handoffs', 'Weights, per input token', 'claude-opus-5-5: output ', 'Prices: ', 'This account ']
    expect(order(await metrics($), starts)).toEqual({ count: starts.length, at: starts.map((_, i) => i) })
  })

  test('held, the lines run: the title, the target, why it holds, each model by name, the prices, the account, the failed refresh', async ($, on) => {
    const odd = (one: Rec, model: string) => ({ ...one, spend: onModel(one.spend, model) })
    const seen = await session($, on, { store: seeded(FIVE.map((one, i) => (i === 1 ? odd(one, 'claude-opus-8') : i === 3 ? odd(one, 'claude-opus-7') : one))) })
    const at = Date.UTC(2026, 11, 24)
    seen.store.set('prices', {
      models: { 'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 } },
      at,
      source: 'page',
      tried: at,
      failure: { at, why: 'the pricing page answered HTTP 503' },
      missing: {},
    })
    const starts = [
      'Auto-handoff metrics for this project.', 'The context target is ', 'Auto holds the figure it has: ', 'Weights, per input token',
      'claude-opus-5-5: output ', 'claude-opus-7: no prices', 'claude-opus-8: no prices', 'Prices: ', 'This account ', 'The last refresh failed on 2026-12-24',
    ]
    expect(order(await metrics($), starts)).toEqual({ count: starts.length, at: starts.map((_, i) => i) })
  })

  // a cheapest point on a row of the table: a cache read at half an input
  // token makes the carrying price 0.5, and with a floor of 50K, a handoff
  // cost of 1M input tokens and a growth of 2,500 the cheapest is
  // 50K + sqrt(2 * 1M * 2,500 / 0.5) = 150K exactly. the marked row comes
  // first, then the table's own.
  test('a cheapest point on a row of the table prints its marked row first', async ($, on) => {
    const TIE = 'claude-tie-1'
    const price = { input: 2, write5m: 2.5, write1h: 4, read: 1, output: 10 }
    const only = (input: number, output: number, read: number, write: number) => ({ [TIE]: { input, output, read, write } })
    const records: Rec[] = [1, 2, 3, 4, 5].map(i => ({
      at: i * 100_000, shape: 'compact', figure: 400_000, landing: 400_000 + i * 1_000, requests: 100, growth: 2_500,
      spend: only(1_000, 10_000, 4_000_000, 100_000), prep: only(400_000, 0, 0, 0), summary: {}, floor: 50_000, recovery: only(600_000, 0, 0, 0),
    }))
    const book = { models: { [TIE]: price }, at: 0, source: 'page' as const, tried: null, failure: null, missing: {}, carried: {} }
    const result = calibrate(records, book, false, 1_000_000)
    if (!('best' in result)) throw new Error(`no figure: ${JSON.stringify(result)}`)
    expect(result.best).toBe(150_000)
    const seen = await session($, on, { store: seeded(records) })
    seen.store.set('prices', { ...book, at: Date.UTC(2026, 11, 24) })
    const rows = (await metrics($)).split('\n').filter(line => line.startsWith('    150K'))
    expect(rows.length).toBe(2)
    expect(rows[0]).toContain('<- the cheapest')
    expect(rows[1]).not.toContain('<-')
  })

  test('a handoff that cost one weighted token still gives a figure', async ($, on) => {
    await session($, on, { store: seeded(FIVE.map(one => ({ ...one, prep: counts(1, 0, 0, 0), summary: {}, recovery: {} }))) })
    const text = await metrics($)
    expect(text).not.toContain('Auto holds')
    expect(text).toContain('so the figure is 196K.')
  })

  test('a growth of one token per request still gives a figure', async ($, on) => {
    await session($, on, { store: seeded(FIVE.map(one => ({ ...one, growth: 1 }))) })
    const text = await metrics($)
    expect(text).not.toContain('Auto holds')
    expect(text).toContain('so the figure is 196K.')
  })

  test('a landing gap of 0 reads +0K', async ($, on) => {
    await session($, on, { store: seeded(FIVE.map(one => ({ ...one, figure: one.landing }))) })
    expect(await metrics($)).toContain('\nlanding gap +0K: the median')
  })

  test('a landing gap just under 0 reads without a plus', async ($, on) => {
    // gaps of -1, -1, -1, 0, 0 and 0: the median is -0.5.
    const six = [...FIVE, liveRecord(600_000)].map((one, i) => ({ ...one, figure: one.landing + (i < 3 ? 1 : 0) }))
    await session($, on, { store: seeded(six) })
    expect(await metrics($)).toContain('\nlanding gap 0K: the median')
  })

  // every floor at 50K: the 100K row's handoffs per 10,000 requests are the
  // growth over 5, and a count of x.5 rounds up.
  function evenFloors(growth: number): Rec[] {
    return FIVE.map(one => ({ ...one, floor: 50_000, growth }))
  }

  test('the table counts handoffs per 10,000 requests, 100.5 rounding to 101', async ($, on) => {
    await session($, on, { store: seeded(evenFloors(502.5)) })
    const lines = (await metrics($)).split('\n')
    expect(lines.find(line => /^ {4}100K .*\d$/.test(line))).toMatch(/ 101$/)
  })

  test('the table counts handoffs per 10,000 requests, just under 100.5 rounding to 100', async ($, on) => {
    await session($, on, { store: seeded(evenFloors(502.49995)) })
    const lines = (await metrics($)).split('\n')
    expect(lines.find(line => /^ {4}100K .*\d$/.test(line))).toMatch(/ 100$/)
  })

  test("the figure's sentence rounds the edge less the gap to 1K as the figure does", async ($, on) => {
    // a gap of 45,030 puts the edge less the gap at 198.35K (worked out
    // independently).
    await session($, on, { store: seeded(FIVE.map(one => ({ ...one, figure: one.landing - 45_030 }))) })
    expect(await metrics($)).toContain('Auto sets the figure at the 2% edge less the gap: 198K.')
  })

  // five records alike whose cheapest point lies 0.00000005 tokens past the
  // 300K row (found by trying values of the growth): float rounding puts that
  // row's cost a hair under the cheapest's, and it still reads +0.00%.
  test('a row whose cost rounds under the cheapest reads +0.00%', async ($, on) => {
    const alike = Array.from({ length: 5 }, (_, i): Rec => ({
      at: 1_000 * (i + 1),
      shape: 'compact',
      figure: 300_000,
      landing: 345_000,
      requests: 100,
      growth: 2000.000000001,
      spend: counts(1_000_000, 0, 0, 0),
      prep: counts(500_000, 0, 0, 0),
      summary: {},
      floor: 100_000,
      recovery: {},
    }))
    await session($, on, { store: seeded(alike) })
    expect((await metrics($)).split('\n')).toContain('    300K    255K   +0.00%      100')
  })
})

// the prices the calculation reads: the snapshot's.
const BOOK = { models: SNAPSHOT, at: Date.UTC(2026, 11, 21), source: 'snapshot' as const, tried: null, failure: null, missing: {}, carried: {} }

// a number to 12 significant digits: a sum's seed or a filter's bound off
// by one moves the calculation's numbers there or sooner, though the figure
// rounds to 1K.
function digits(values: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Number(value.toPrecision(12))]))
}

describe("the calculation's own numbers, against figures worked out independently from the cost model's rule", () => {
  test('the five records, on an API key', () => {
    const result = calibrate(FIVE, BOOK, false, 1_000_000)
    if (!('model' in result)) throw new Error(`no figure: ${JSON.stringify(result)}`)
    const { model } = result
    expect(digits({ a: model.a, b: model.b, F: model.floor, H: model.cost, g: model.growth, gap: result.gap, best: result.best, edge: result.edge, raw: result.raw })).toEqual(
      digits({ a: 6298.1875, b: 0.05, F: 87400, H: 523588, g: 2050, gap: 45000, best: 294605.73351140646, edge: 243380.4917448726, raw: 198380.4917448726 }),
    )
  })

  // the clear and the live compact unfinished: the compacts' cost is the
  // median of the three whole ones, 552,250, and the clear, the only one of
  // its shape, keeps its own, 470,360, in the mix of 4 and 1.
  test("an unfinished recovery is left out of its shape's handoff cost, unless the shape has no whole one", () => {
    const result = calibrate(FIVE.map((one, i) => (i === 1 || i === 4 ? { ...one, isPartial: true } : one)), BOOK, false, 1_000_000)
    if (!('model' in result)) throw new Error(`no figure: ${JSON.stringify(result)}`)
    expect(digits({ H: result.model.cost, F: result.model.floor, edge: result.edge, figure: result.figure })).toEqual(
      digits({ H: 535872, F: 87400, edge: 245330.04427061623, figure: 200_000 }),
    )
    expect(result.shapes.map(one => [one.shape, one.count])).toEqual([['compact', 4], ['clear', 1]])
  })

  test('a context of one request that read one token counts in the base cost', () => {
    const oneToken: Rec = { ...liveRecord(600_000), requests: 1, growth: null, spend: counts(1, 0, 0, 0), prep: {}, summary: {}, floor: null, recovery: null }
    const result = calibrate([...FIVE, oneToken], BOOK, false, 1_000_000)
    if (!('model' in result)) throw new Error(`no figure: ${JSON.stringify(result)}`)
    const { model } = result
    expect(digits({ a: model.a, b: model.b, F: model.floor, H: model.cost })).toEqual(
      digits({ a: 6290.746527777777, b: 0.05, F: 88833.33333333333, H: 525805.8333333334 }),
    )
  })

  // the gap is the median over the handoffs the figure led to, so idle ones
  // move neither it nor the figure while those remain (here, until the 15
  // newest are idle). with every handoff in the gap, 10 idle of 20 make the
  // figure 356K, and 11 make it 500K.
  test('idle handoffs among the last 20 move neither the gap nor the figure', () => {
    for (const k of [0, 1, 4, 8, 10, 11, 12, 15]) {
      const result = calibrate(idleNewest(k), BOOK, false, 1_000_000)
      if (!('model' in result)) throw new Error(`no figure: ${JSON.stringify(result)}`)
      expect({ k, gap: result.gap, figure: result.figure }).toEqual({ k, gap: 40_000, figure: 210_000 })
    }
    // one handoff the figure led to is left, the clear: its gap is the gap.
    const one = calibrate(idleNewest(19), BOOK, false, 1_000_000)
    if (!('model' in one)) throw new Error(`no figure: ${JSON.stringify(one)}`)
    expect({ gap: one.gap, figure: one.figure }).toEqual({ gap: 50_000, figure: 200_000 })
  })

  // the operator's own handoff is no more led by the figure than an idle
  // one: one that lands well under the figure would make the gap negative
  // and raise the figure, and the next such one, measured against the
  // higher figure, raise it again. left out of the gap, they move neither
  // it nor the figure. with every handoff in the gap, 10 of 20 at 150K make
  // the figure 356K, and 11 make it 500K.
  test("the operator's own handoffs among the last 20, landing well under the figure, do not raise it", () => {
    for (const k of [0, 1, 4, 8, 10, 11, 12, 15]) {
      const result = calibrate(operatorsNewest(k), BOOK, false, 1_000_000)
      if (!('model' in result)) throw new Error(`no figure: ${JSON.stringify(result)}`)
      expect({ k, gap: result.gap, figure: result.figure }).toEqual({ k, gap: 40_000, figure: 210_000 })
    }
  })

  // claude's own handoff can land well under the figure too: at an early
  // seam, or told to by text it read. one that lands more than 100K under
  // the figure in force was not led by it, so it is left out of the gap as
  // the operator's are; the same counts that raise the figure to 356K and
  // 500K above do not move it.
  test("claude's own handoffs landing more than 100K under the figure do not raise it", () => {
    for (const k of [0, 1, 4, 8, 10, 11, 12, 15]) {
      const result = calibrate(claudesNewest(k), BOOK, false, 1_000_000)
      if (!('model' in result)) throw new Error(`no figure: ${JSON.stringify(result)}`)
      expect({ k, gap: result.gap, figure: result.figure }).toEqual({ k, gap: 40_000, figure: 210_000 })
    }
    // one that lands just 100K under the figure is in the gap.
    const near = calibrate(twenty().map((one, i) => (i >= 10 ? { ...one, landing: one.figure - 100_000 } : one)), BOOK, false, 1_000_000)
    if (!('model' in near)) throw new Error(`no figure: ${JSON.stringify(near)}`)
    expect(near.led).toBe(20)
  })

  test('with no handoff among the last 20 that the figure led to, no gap is subtracted', () => {
    const allIdle = calibrate(FIVE.map(one => ({ ...one, isIdle: true })), BOOK, false, 1_000_000)
    if (!('model' in allIdle)) throw new Error(`no figure: ${JSON.stringify(allIdle)}`)
    expect(digits({ gap: allIdle.gap, edge: allIdle.edge, raw: allIdle.raw, figure: allIdle.figure })).toEqual(
      digits({ gap: 0, edge: 243380.4917448726, raw: 243380.4917448726, figure: 243_000 }),
    )
    // an older handoff the figure led to, before the last 20, is not among them.
    const older = calibrate([{ ...(SEEDED[0] as Rec), at: 500 }, ...idleNewest(20)], BOOK, false, 1_000_000)
    if (!('model' in older)) throw new Error(`no figure: ${JSON.stringify(older)}`)
    expect({ gap: older.gap, figure: older.figure }).toEqual({ gap: 0, figure: 250_000 })
  })

  test('amounts read in millions from 1M, in thousands from 10K, with two decimals below; weights to four places', () => {
    expect([1_000_000, 999_999, 1_004_999, 1_005_001, 10_000, 9_999].map(amount)).toEqual(['1.00M', '1000K', '1.00M', '1.01M', '10K', '10.00K'])
    expect(weight(0.123456)).toBe('0.1235')
  })
})

describe('the calculation over records on more than one model', () => {
  // Opus 4.5 and Opus 4.6 have the same list prices, so a context that ran
  // on both weighs as one that ran on either: each model's tokens add up.
  test("a record whose tokens span two models adds each model's tokens", () => {
    const part = (n: number) => Math.round(n * 0.3)
    const split = (spend: Spend): Spend => {
      const whole = Object.values(spend)[0]
      if (whole === undefined) return spend
      return {
        'claude-opus-4-5': { input: whole.input - part(whole.input), output: whole.output - part(whole.output), read: whole.read - part(whole.read), write: whole.write - part(whole.write) },
        'claude-opus-4-6': { input: part(whole.input), output: part(whole.output), read: part(whole.read), write: part(whole.write) },
      }
    }
    const on45 = FIVE.map(one => ({
      ...one,
      spend: onModel(one.spend, 'claude-opus-4-5'),
      prep: onModel(one.prep, 'claude-opus-4-5'),
      summary: onModel(one.summary, 'claude-opus-4-5'),
      recovery: one.recovery === null ? null : onModel(one.recovery, 'claude-opus-4-5'),
    }))
    const both = on45.map(one => ({ ...one, spend: split(one.spend), prep: split(one.prep), summary: split(one.summary), recovery: one.recovery === null ? null : split(one.recovery) }))
    const numbers = (records: Rec[]) => {
      const result = calibrate(records, BOOK, false, 1_000_000)
      if (!('model' in result)) throw new Error(`no figure: ${JSON.stringify(result)}`)
      return digits({ a: result.model.a, b: result.model.b, H: result.model.cost, edge: result.edge, figure: result.figure })
    }
    expect(numbers(both)).toEqual(numbers(on45))
  })
})
