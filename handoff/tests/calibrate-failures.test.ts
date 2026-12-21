// auto calibration never stands in the session's way. a store that cannot
// be read or written, and a pricing page that fails or never answers, cost at
// most a record, a figure or a fetch, and the transcript says so; the
// handoff, the commands and the requests go on. tests never touch the
// network: the host's fetch here is a plugin's above the mod.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import { ROOT, session, command, begin, end, flush, request, settle, switchLine } from './harness'
import { CALIBRATION, SEEDED, seeded, handOff, stored } from './calibrate-shared'
import { LOG_FOLD_SOURCE } from '../hooks/register'

const URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md'
const DAY = 86_400_000
const SNAPSHOT_AT = Date.UTC(2026, 11, 21)
// prices a refresh read from the page three days after the snapshot.
const PAGE_AT = SNAPSHOT_AT + 3 * DAY
// a pricing page that parses: its table, with one model.
const PAGE =
  '| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |\n' +
  '| :---- | :---------------- | :-------------- | :-------------- | :----------------------- | :------------ |\n' +
  '| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok | $20 / MTok |\n'

// a pricing page that never answers; each fetch asked goes in the
// transcript. a test plugin's hooks run apart from this file, so each plugin
// spells its keys out.
const HANGING_FETCH: Plugin = {
  name: 'hanging-fetch',
  tier: 'prepend',
  register(on) {
    on('http.fetch', async ($, e) => {
      await $.ui.log(`fetch asked: ${e.url}`)
      return new Promise(() => {})
    })
  },
}

// a store that refuses every write of the prices.
const NO_PRICE_WRITES: Plugin = {
  name: 'no-price-writes',
  tier: 'prepend',
  register(on) {
    on('store.set', async (_$, e, next) => (e.key === 'prices' ? { deny: 'disk full' } : next(e)))
  },
}

// a store that refuses every write of the project's calibration.
const NO_CALIBRATION_WRITES: Plugin = {
  name: 'no-calibration-writes',
  tier: 'prepend',
  register(on) {
    on('store.set', async (_$, e, next) => (e.key === 'calibration:/projects/demo' ? { deny: 'disk full' } : next(e)))
  },
}

// a store that refuses only the calculation's own write: the one value that
// holds the account the calculation saw.
const NO_CALCULATION_WRITES: Plugin = {
  name: 'no-calculation-writes',
  tier: 'prepend',
  register(on) {
    on('store.set', async (_$, e, next) =>
      e.key === 'calibration:/projects/demo' && typeof e.value === 'object' && e.value !== null && 'isPlan' in e.value
        ? { deny: 'disk full' }
        : next(e))
  },
}

// a store that cannot be read: the calibration and the prices.
const UNREADABLE: Plugin = {
  name: 'unreadable-store',
  tier: 'prepend',
  register(on) {
    on('store.get', async (_$, e, next) => (e.key === 'calibration:/projects/demo' || e.key === 'prices' ? { deny: 'store unreadable' } : next(e)))
  },
}

// a store that refuses only a failed refresh's write: the one that keeps
// why it failed, as a store over its size limit would.
const NO_FAILURE_WRITES: Plugin = {
  name: 'no-failure-writes',
  tier: 'prepend',
  register(on) {
    on('store.set', async (_$, e, next) =>
      e.key === 'prices' && typeof e.value === 'object' && e.value !== null && (e.value as { failure?: unknown }).failure != null
        ? { deny: 'the store is over 4 MiB' }
        : next(e))
  },
}

// a store that refuses the project's calibration with a reason of 100,000
// spaces and no newline.
const LONG_DENY: Plugin = {
  name: 'long-deny',
  tier: 'prepend',
  register(on) {
    on('store.set', async (_$, e, next) => (e.key === 'calibration:/projects/demo' ? { deny: `x${' '.repeat(100_000)}y` } : next(e)))
  },
}

// resolves as `work` does, or fails when it has not resolved after the
// engine has answered 200 other commands: a hook that waits on a fetch that
// never answers never resolves, and fails the test, not the test run.
async function whole<T>(work: Promise<T>, $: Engine): Promise<T> {
  let isDone = false
  const done = work.then(value => {
    isDone = true
    return value
  })
  await settle($, () => isDone)
  return done
}

describe('auto calibration when the store or the pricing page fails', () => {
  test('a pricing page that never answers does not hold the session start', { plugins: [HANGING_FETCH] }, async ($, on) => {
    const seen = await whole(session($, on, { now: SNAPSHOT_AT + 31 * DAY }), $)
    await settle($, () => seen.logs.includes(`fetch asked: ${URL}`))
  })

  test('a pricing page that never answers does not hold a request on a model the prices lack', { plugins: [HANGING_FETCH] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await whole(request($, seen, turnId, 100_000, { model: 'claude-opus-9' }), $)
    await settle($, () => seen.logs.includes(`fetch asked: ${URL}`))
  })

  // the model's try time is written before its fetch: while that fetch is
  // out, the next request on the model waits the day too.
  test('while a fetch for a model hangs, the next request on that model asks for none', { plugins: [HANGING_FETCH] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await whole(request($, seen, turnId, 100_000, { model: 'claude-opus-9' }), $)
    await settle($, () => seen.logs.includes(`fetch asked: ${URL}`))
    await whole(request($, seen, turnId, 110_000, { model: 'claude-opus-9' }), $)
    for (let i = 0; i < 5; i++) await flush($)
    expect(seen.logs.filter(line => line === `fetch asked: ${URL}`)).toHaveLength(1)
  })

  test("a fetch at the session's start that fails past the page is logged", { plugins: [NO_PRICE_WRITES] }, async ($, on) => {
    const seen = await session($, on, { now: SNAPSHOT_AT + 31 * DAY })
    await settle($, () => seen.logs.some(line => line.startsWith('the fetch of model prices failed: ')))
    expect(seen.fetches).toEqual([URL])
  })

  test('a fetch for a model the prices lack that fails past the page is logged, and the request goes on', { plugins: [NO_PRICE_WRITES] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-9' })
    await settle($, () => seen.logs.some(line => line.startsWith('the fetch of model prices failed: ')))
  })

  test('a refresh the store cannot keep says so, and the mod keeps its prices', { plugins: [NO_PRICE_WRITES] }, async ($, on) => {
    const seen = await session($, on)
    // a page that read, and one that failed: either way the store refuses what the refresh would keep.
    for (const page of [{ status: 200, text: PAGE }, { status: 503, text: 'busy' }]) {
      seen.page = page
      const answer = String((await command($, 'metrics refresh')).text)
      expect(answer.startsWith("Could not refresh the model prices: the plugin's store could not keep them: "), answer).toBe(true)
      expect(answer.endsWith('. The mod keeps its prices: list prices from the snapshot the mod ships, dated 2026-12-21.'), answer).toBe(true)
    }
    expect(seen.fetches).toEqual([URL, URL])
    // prices an earlier refresh read from the page: the answer names them.
    seen.store.set('prices', { models: { 'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.4, output: 20 } }, at: PAGE_AT, source: 'page', tried: PAGE_AT, failure: null, missing: {} })
    const answer = String((await command($, 'metrics refresh')).text)
    expect(answer.endsWith(". The mod keeps its prices: list prices from Anthropic's pricing page, read 2026-12-24."), answer).toBe(true)
  })

  test('a store that refuses the record: the handoff still crosses, and the transcript says so', { plugins: [NO_CALIBRATION_WRITES] }, async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    await handOff($, seen)
    expect(seen.compacts).toHaveLength(1)
    expect(seen.submits).toHaveLength(1)
    expect(seen.logs.filter(line => line.startsWith("could not keep the handoff's record for auto calibration: "))).toHaveLength(1)
    expect(stored(seen).records).toEqual(SEEDED)
  })

  test('a store that refuses the time of a change: the target is still set, and the transcript says so', { plugins: [NO_CALIBRATION_WRITES] }, async ($, on) => {
    const seen = await session($, on)
    expect(String((await command($, 'context-target 300K')).text)).toMatch(/now 300K tokens, fixed/)
    expect(seen.logs.filter(line => line.startsWith('could not keep when the context target changed in the plugin\'s store: '))).toHaveLength(1)
  })

  test('a count that fails goes in the transcript once, and the requests go on', { plugins: [NO_CALCULATION_WRITES] }, async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    // two handoffs: each next context's first request works the figure out,
    // and the store refuses that write.
    for (let i = 0; i < 2; i++) {
      const next = await handOff($, seen)
      await request($, seen, next, 96_000, { write: 70_000, output: 800 })
      await end($, next)
    }
    expect(stored(seen).records).toHaveLength(6)
    expect(stored(seen).figure).toBeNull()
    expect(seen.logs.filter(line => line.startsWith('could not count a model request for auto calibration: '))).toHaveLength(1)
  })

  test('a store that cannot be read: the line, status, metrics and the handoff still work', { plugins: [UNREADABLE] }, async ($, on) => {
    const seen = await session($, on)
    expect(await switchLine($)).toMatch(/Around 400K tokens of context/)
    expect(String((await command($, 'status')).text)).toContain('The context target is auto: 400K tokens')
    expect(String((await command($, 'metrics')).text)).toContain('Prices: list prices from the snapshot the mod ships, dated 2026-12-21.')
    await handOff($, seen)
    expect(seen.submits).toHaveLength(1)
  })

  test('a failure the store refuses still holds the next start within the day', { plugins: [NO_FAILURE_WRITES] }, async ($, on) => {
    const seen = await session($, on, { now: SNAPSHOT_AT + 40 * DAY })
    await settle($, () => seen.logs.some(line => line.startsWith('the fetch of model prices failed: ')))
    await seen.clock.advance(3_600_000)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await flush($)
    expect(seen.fetches).toEqual([URL])
  })

  test('a refresh whose page never answers gives up after 15 s, and says so', { plugins: [HANGING_FETCH] }, async ($, on) => {
    const seen = await session($, on)
    // Claude can ask for the refresh too; it gets the same time limit.
    const answer = command($, 'metrics refresh', { kind: 'sdk' })
    await settle($, () => seen.logs.includes(`fetch asked: ${URL}`))
    await seen.clock.advance(15_000)
    const text = String((await whole(answer, $)).text)
    expect(text.startsWith('Could not refresh the model prices: the pricing page did not answer within 15 s'), text).toBe(true)
    expect(String((await command($, 'metrics')).text)).toContain(': the pricing page did not answer within 15 s.')
  })

  test('a long line with no newline is logged in linear time, and unchanged', { plugins: [LONG_DENY] }, async ($, on) => {
    const seen = await session($, on)
    const started = performance.now()
    await command($, 'context-target 300K')
    expect(performance.now() - started).toBeLessThan(1_000)
    expect(seen.logs.some(line => line.includes(`x${' '.repeat(100_000)}y`))).toBe(true)
  })

  // the test above times the fold on the engine the suite runs on, and the
  // engine of Claude Code 2.1.339 runs \s*\n\s*, which an engine that
  // backtracks reads in the square of a run's length, in linear time. so
  // this test reads the pattern's shape, which no engine changes. the shape
  // that reads each character once: one class (\s, \S, \d, \D, \w, \W, or
  // one in brackets) under one greedy +, with nothing before or after it. a
  // try that starts on the class takes the whole run and is done, since
  // nothing after the run can fail and send the engine back into it; a try
  // that starts anywhere else fails at its first character. a pattern with
  // more in it (a newline it needs inside the run, a second quantifier) can
  // fail after the run, and an engine that backtracks then gives the run
  // back a character at a time and tries again from each start in it.
  test("the log's fold is one class under one quantifier, which no engine reads twice", () => {
    expect(LOG_FOLD_SOURCE).toMatch(/^(?:\\[dDsSwW]|\[(?:[^\]\\]|\\.)*\])\+$/)
  })
})
