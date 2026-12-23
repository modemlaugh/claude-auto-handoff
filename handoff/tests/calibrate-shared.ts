// helpers that the calibration test files share: the records a test seeds
// in the project's store, and one handoff run live through the engine. the
// figures the tests expect were worked out from the cost model's rule
// independently of the mod's code, over these same records.
import type { Engine } from 'claude-code/testing'
import type { ModelUsage } from 'claude-code'
import { ROOT, ARM_CALL, SKILL_CALL, EARLIER, OPERATOR, arm, begin, end, flush, prompt, request, settle } from './harness'
import type { Seen } from './harness'

export const CALIBRATION = `calibration:${ROOT}`
export const MODEL = 'claude-opus-5-5'

export type Counts = { input: number; output: number; read: number; write: number }
export type Spend = Record<string, Counts>

export function counts(input: number, output: number, read: number, write: number): Spend {
  return { [MODEL]: { input, output, read, write } }
}

export type Rec = {
  at: number
  shape: 'compact' | 'clear'
  figure: number
  landing: number
  requests: number
  growth: number | null
  spend: Spend
  prep: Spend
  summary: Spend
  floor: number | null
  recovery: Spend | null
  isIdle?: boolean
  isOperators?: boolean
  isPartial?: boolean
}

function rec(
  at: number, shape: Rec['shape'], landing: number, requests: number, growth: number,
  spend: Spend, prep: Spend, summary: Spend, floor: number, recovery: Spend,
): Rec {
  return { at, shape, figure: 400_000, landing, requests, growth, spend, prep, summary, floor, recovery }
}

// four handoffs of a project, oldest first: three compacts and a clear.
export const SEEDED: Rec[] = [
  rec(100_000, 'compact', 440_000, 170, 2_050, counts(2_000, 120_000, 45_000_000, 400_000),
    counts(50, 5_000, 2_200_000, 10_000), counts(0, 28_000, 440_000, 0), 95_000, counts(200, 12_000, 1_300_000, 94_000)),
  rec(200_000, 'clear', 450_000, 160, 2_150, counts(1_800, 110_000, 42_000_000, 380_000),
    counts(60, 6_000, 2_600_000, 12_000), {}, 53_000, counts(300, 20_000, 2_400_000, 60_000)),
  rec(300_000, 'compact', 470_000, 180, 1_950, counts(2_100, 125_000, 48_000_000, 420_000),
    counts(40, 4_000, 1_800_000, 9_000), counts(0, 32_000, 452_000, 0), 97_000, counts(150, 10_000, 1_100_000, 90_000)),
  rec(400_000, 'compact', 438_000, 175, 2_000, counts(1_900, 118_000, 46_000_000, 410_000),
    counts(55, 5_500, 2_300_000, 11_000), counts(0, 29_000, 438_000, 0), 96_500, counts(180, 11_000, 1_200_000, 92_000)),
]

// the store as a project with these records left it: auto, no figure yet.
export function seeded(records: Rec[]): Record<string, unknown> {
  return { [CALIBRATION]: { records, figure: null, changedAt: null } }
}

// the live handoff's requests: each 10 uncached, then (size, written, output).
const LIVE: [number, number, number][] = [
  [100_000, 60_000, 1_000], [200_000, 2_000, 1_000], [300_000, 2_000, 1_000],
  [400_000, 2_000, 1_000], [440_000, 2_000, 2_000], [445_000, 1_000, 100],
]

function sum(rows: [number, number, number][]): Spend {
  return counts(
    rows.length * 10,
    rows.reduce((total, [, , output]) => total + output, 0),
    rows.reduce((total, [size, write]) => total + size - 10 - write, 0),
    rows.reduce((total, [, write]) => total + write, 0),
  )
}

// the compaction's own request: it reads the old context and writes the summary.
export const SUMMARY: ModelUsage = { input_tokens: 0, output_tokens: 30_000, cache_read_input_tokens: 445_000, cache_creation_input_tokens: 0 }

// a record as the store holds it until the next context's first edit.
export function unfinished(one: Rec): Rec {
  return { ...one, isPartial: true }
}

// the record the live handoff leaves once its recovery is whole. after the
// next context's first request alone, it is that record, unfinished.
export function liveRecord(at: number): Rec {
  return {
    at,
    shape: 'compact',
    figure: 400_000,
    landing: 445_000,
    requests: 6,
    growth: 69_000,
    spend: sum(LIVE),
    prep: sum(LIVE.slice(3)),
    summary: counts(0, 30_000, 445_000, 0),
    floor: 96_000,
    recovery: counts(10, 800, 96_000 - 10 - 70_000, 70_000),
  }
}

// a context's work and its handoff: six requests, the fourth loads the
// handoff skill and the fifth calls the handoff tool, which arms; the turn
// ends, and the mod compacts. the compaction reads 445K and writes a 30K
// summary. returns the turn the continuation then starts, before its
// first request.
export async function handOff($: Engine, seen: Seen): Promise<string> {
  const turnId = await begin($)
  for (const [i, [size, write, output]] of LIVE.entries()) {
    await request($, seen, turnId, size, { write, output, tools: i === 3 ? [SKILL_CALL] : i === 4 ? [ARM_CALL] : [] })
    if (i === 4) await arm($)
  }
  seen.outcome = { tokensBefore: 445_000, tokensAfter: 96_000, usage: SUMMARY }
  await end($, turnId)
  await flush($)
  return begin($, 'the continuation')
}

// the live handoff, then the next context's first request: 96K, 70K of it
// written to the cache. that request measures the floor.
export async function liveHandoff($: Engine, seen: Seen): Promise<string> {
  const next = await handOff($, seen)
  await request($, seen, next, 96_000, { write: 70_000, output: 800 })
  return next
}

// an idle handoff's requests, as LIVE's: the operator's turn makes the
// first two; the asked turn arms in the third.
const IDLE: [number, number, number][] = [[100_000, 60_000, 1_000], [150_000, 2_000, 1_000], [152_000, 1_000, 500]]

// when Claude Code's idle compactor fires: at the last request plus 0.9 of
// the one-hour prompt cache's life (2.1.303's code).
const IDLE_AFTER = 54 * 60_000

// the idle compaction's own request: it reads 152K and writes a 12K summary.
const IDLE_SUMMARY: ModelUsage = { input_tokens: 0, output_tokens: 12_000, cache_read_input_tokens: 152_000, cache_creation_input_tokens: 0 }

// the record the idle handoff leaves, once the next context's first request ran.
export function idleRecord(at: number): Rec {
  return {
    at,
    shape: 'compact',
    figure: 400_000,
    landing: 152_000,
    requests: 3,
    growth: 26_000,
    spend: sum(IDLE),
    prep: sum(IDLE.slice(2)),
    summary: counts(0, 12_000, 152_000, 0),
    floor: 60_000,
    recovery: counts(10, 600, 60_000 - 10 - 45_000, 45_000),
    isIdle: true,
  }
}

// an idle handoff, under the 400K figure: the operator's turn works up to
// 150K and ends, and the session sits idle until Claude Code's idle
// compactor fires. the mod holds that compaction back and asks claude to
// hand off; the asked turn arms in its one request, at 152K, and the
// compaction reads 152K. the operator comes back, and the next context's
// first request, 60K with 45K written, measures the floor. returns that
// context's turn.
export async function idleHandoff($: Engine, seen: Seen): Promise<string> {
  await prompt($, OPERATOR, 'the work')
  const work = await begin($, 'the work')
  for (const [size, write, output] of IDLE.slice(0, 2)) await request($, seen, work, size, { write, output })
  await end($, work)
  await seen.clock.advance(IDLE_AFTER)
  const held = await $.session.compact({ trigger: 'auto', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
  if (held.skip === undefined) throw new Error('the idle compaction was not held back')
  await settle($, () => seen.submits.length === 1)
  const asked = await begin($, seen.submits[0])
  const [size, write, output] = IDLE[2] as [number, number, number]
  await request($, seen, asked, size, { write, output, tools: [ARM_CALL] })
  await arm($)
  seen.outcome = { tokensBefore: 152_000, tokensAfter: 60_000, usage: IDLE_SUMMARY }
  await end($, asked)
  await flush($)
  await prompt($, OPERATOR, 'back again')
  const next = await begin($, 'back again')
  await request($, seen, next, 60_000, { write: 45_000, output: 600 })
  return next
}

// the project's calibration as the store holds it.
export function stored(seen: Seen): { records: Rec[]; figure: number | null; changedAt: number | null } {
  return seen.store.get(CALIBRATION) as { records: Rec[]; figure: number | null; changedAt: number | null }
}

// the oldest record a clear, then 19 compacts (the compact seeds in turn).
export function twenty(): Rec[] {
  const compacts = [SEEDED[0], SEEDED[2], SEEDED[3]] as Rec[]
  return [
    { ...(SEEDED[1] as Rec), at: 1_000 },
    ...Array.from({ length: 19 }, (_, i) => ({ ...(compacts[i % 3] as Rec), at: 2_000 + i * 1_000 })),
  ]
}
