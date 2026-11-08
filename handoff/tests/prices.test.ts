// the prices auto weighs tokens with: a dated snapshot ships with the mod;
// the mod fetches Anthropic's pricing page (as markdown) on a model it has
// no prices for, after 30 days with no new model, and on
// /auto-handoff metrics refresh, and parses its table strictly. a failure
// keeps the last good prices and says why. tests never touch the network:
// the host's fetch is the harness's.
import { describe, expect, test } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import { ROOT, START, NOT_OPERATOR, session, command, begin, flush, request, settle } from './harness'
import { CALIBRATION, SEEDED, seeded, liveHandoff, stored } from './calibrate-shared'
import { SNAPSHOT, parsePrices } from '../hooks/calibration'
import { modelKey } from '../hooks/register'

const URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md'
const DAY = 86_400_000
// the snapshot's date, as the mod ships it.
const SNAPSHOT_AT = Date.UTC(2026, 9, 17)

// the pricing page's table, as the markdown version writes it.
const HEAD =
  '---\ntitle: Pricing\n---\n\n## Model pricing\n\nThe following table shows pricing for all Claude models:\n\n' +
  '| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |\n' +
  '| :---- | :---------------- | :-------------- | :-------------- | :----------------------- | :------------ |\n'
const OPUS_55 = '| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |\n'
const OPUS_9 = '| Claude Opus 9 ([limited availability](https://support.claude.com/en/articles/1)) | $6 / MTok | $7.50 / MTok | $12 / MTok | $0.30 / MTok | $30 / MTok |\n'
const HAIKU =
  '| Claude Haiku 5.5 (for prompts up to 100,000 tokens) | $0.10 / MTok | $0.125 / MTok | $0.20 / MTok | $0.01 / MTok | $0.50 / MTok |\n' +
  '| Claude Haiku 5.5 (for prompts over 100,000 tokens) | $0.50 / MTok | $0.625 / MTok | $1 / MTok | $0.05 / MTok | $2.50 / MTok |\n'
const TAIL = '\n*<sup>2 Cache hits and refreshes on Claude Opus 5.5 are priced at 0.05x the base input price.</sup>*\n'
const PAGE = HEAD + OPUS_55 + OPUS_9 + HAIKU + TAIL

// the pricing page's model table, word for word as the page wrote it on
// 2026-10-18, the day after the snapshot was read from it.
const PAGE_TABLE = [
  '| Model                                                                                                                                | Base input tokens     | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens          |',
  '| :----------------------------------------------------------------------------------------------------------------------------------- | :-------------------- | :-------------- | :-------------- | :----------------------- | :--------------------- |',
  '| Claude Fable 5.1                                                                                                                     | $10 / MTok            | $12.50 / MTok   | $20 / MTok      | $0.25 / MTok<sup>1</sup> | $50 / MTok             |',
  '| Claude Mythos 5.1 ([limited availability](https://support.claude.com/en/articles/14604842))                                          | $10 / MTok            | $12.50 / MTok   | $20 / MTok      | $0.25 / MTok<sup>1</sup> | $50 / MTok             |',
  '| Claude Fable 5                                                                                                                       | $10 / MTok            | $12.50 / MTok   | $20 / MTok      | $1 / MTok                | $50 / MTok             |',
  '| Claude Mythos 5 ([limited availability](https://support.claude.com/en/articles/14604842))                                            | $10 / MTok            | $12.50 / MTok   | $20 / MTok      | $1 / MTok                | $50 / MTok             |',
  '| Claude Opus 5.5                                                                                                                      | $4 / MTok             | $5 / MTok       | $8 / MTok       | $0.20 / MTok<sup>2</sup> | $20 / MTok             |',
  '| Claude Opus 5                                                                                                                        | $5 / MTok             | $6.25 / MTok    | $10 / MTok      | $0.50 / MTok             | $25 / MTok             |',
  '| Claude Opus 4.8                                                                                                                      | $5 / MTok             | $6.25 / MTok    | $10 / MTok      | $0.50 / MTok             | $25 / MTok             |',
  '| Claude Opus 4.7                                                                                                                      | $5 / MTok             | $6.25 / MTok    | $10 / MTok      | $0.50 / MTok             | $25 / MTok             |',
  '| Claude Opus 4.6                                                                                                                      | $5 / MTok             | $6.25 / MTok    | $10 / MTok      | $0.50 / MTok             | $25 / MTok             |',
  '| Claude Opus 4.5                                                                                                                      | $5 / MTok             | $6.25 / MTok    | $10 / MTok      | $0.50 / MTok             | $25 / MTok             |',
  '| Claude Opus 4.1 ([retired, except on Bedrock and Google Cloud](https://platform.claude.com/docs/en/about-claude/model-deprecations)) | $15 / MTok            | $18.75 / MTok   | $30 / MTok      | $1.50 / MTok             | $75 / MTok             |',
  '| Claude Opus 4 ([retired, except on Google Cloud](https://platform.claude.com/docs/en/about-claude/model-deprecations))               | $15 / MTok            | $18.75 / MTok   | $30 / MTok      | $1.50 / MTok             | $75 / MTok             |',
  '| Claude Sonnet 5.5                                                                                                                    | $2 / MTok             | $2.50 / MTok    | $4 / MTok       | $0.10 / MTok<sup>2</sup> | $10 / MTok             |',
  '| Claude Sonnet 5                                                                                                                      | $2 / MTok<sup>3</sup> | $2.50 / MTok    | $4 / MTok       | $0.20 / MTok             | $10 / MTok<sup>3</sup> |',
  '| Claude Sonnet 4.6                                                                                                                    | $3 / MTok             | $3.75 / MTok    | $6 / MTok       | $0.30 / MTok             | $15 / MTok             |',
  '| Claude Sonnet 4.5                                                                                                                    | $3 / MTok             | $3.75 / MTok    | $6 / MTok       | $0.30 / MTok             | $15 / MTok             |',
  '| Claude Sonnet 4 ([retired, except on Bedrock and Google Cloud](https://platform.claude.com/docs/en/about-claude/model-deprecations)) | $3 / MTok             | $3.75 / MTok    | $6 / MTok       | $0.30 / MTok             | $15 / MTok             |',
  '| Claude Haiku 5.5 (for prompts up to 100,000 tokens)                                                                                  | $0.10 / MTok          | $0.125 / MTok   | $0.20 / MTok    | $0.01 / MTok             | $0.50 / MTok           |',
  '| Claude Haiku 5.5 (for prompts over 100,000 tokens)                                                                                   | $0.50 / MTok          | $0.625 / MTok   | $1 / MTok       | $0.05 / MTok             | $2.50 / MTok           |',
  '| Claude Haiku 4.5                                                                                                                     | $1 / MTok             | $1.25 / MTok    | $2 / MTok       | $0.10 / MTok             | $5 / MTok              |',
  '| Claude Haiku 3.5 ([retired, except on Google Cloud](https://platform.claude.com/docs/en/about-claude/model-deprecations))            | $0.80 / MTok          | $1 / MTok       | $1.60 / MTok    | $0.08 / MTok             | $4 / MTok              |',
].join('\n')

async function metrics($: Parameters<typeof command>[0], words = 'metrics', origin?: PromptOrigin): Promise<string> {
  return String((await command($, words, origin)).text)
}

// prices a refresh read from the page three days after the snapshot, with
// Opus 5.5's cache read at $0.40: 0.1 of an input token, not the snapshot's 0.05.
const PAGE_AT = SNAPSHOT_AT + 3 * DAY
// when the refresh below runs, and when the failed fetches below run: days
// that are not the test clock's own (1970-01-01), so a date printed from 0
// cannot pass for either. noon UTC: the dates are printed in UTC.
const REFRESH_AT = Date.UTC(2026, 9, 22, 12)
const FAILED_AT = Date.UTC(2026, 9, 25, 12)
const PAGE_OPUS = { input: 4, write5m: 5, write1h: 8, read: 0.4, output: 20 }
function pageBook(extra: Record<string, unknown> = {}) {
  return { models: { 'claude-opus-5-5': PAGE_OPUS, ...extra }, at: PAGE_AT, source: 'page', tried: PAGE_AT, failure: null, missing: {} }
}

describe('the pricing page', () => {
  test('its table parses: each model by its id, the first row of a model that has two', () => {
    expect(parsePrices(PAGE)).toEqual({
      models: {
        'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
        'claude-opus-9': { input: 6, write5m: 7.5, write1h: 12, read: 0.3, output: 30 },
        'claude-haiku-5-5': { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5 },
      },
    })
  })

  test('it parses strictly: a missing column, a cell that is no price, a zero price, a ratio out of range, a name it cannot read', () => {
    const cases: [string, RegExp][] = [
      [HEAD.replace('| Cache hits and refreshes ', '| Cache ') + OPUS_55, /no table with the model and its five price columns/],
      ['## Model pricing\n\nnothing here\n', /no table with the model and its five price columns/],
      [HEAD, /no model rows/],
      [HEAD + OPUS_55.replace('$20 / MTok', 'Contact sales'), /"Claude Opus 5\.5" has no price under "Output tokens": "Contact sales"/],
      [HEAD + OPUS_55.replace('$20 / MTok', '$0 / MTok'), /"Claude Opus 5\.5" has no price under "Output tokens"/],
      [HEAD + OPUS_55.replace('$0.20 / MTok', '$4 / MTok'), /"Claude Opus 5\.5" prices a cache read at 1 of an input token, out of range/],
      [HEAD + OPUS_55.replace('$20 / MTok', '$400 / MTok'), /"Claude Opus 5\.5" prices output at 100 of an input token, out of range/],
      [HEAD + OPUS_55.replace('Claude Opus 5.5', 'Opus Next'), /"Opus Next" names no model the mod can read/],
      [HEAD + OPUS_55.replace(' | $20 / MTok |', ' |'), /"Claude Opus 5\.5" has 5 cells, not 6/],
      [HEAD + OPUS_55.replace('$8 / MTok', '$40 / MTok'), /"Claude Opus 5\.5" prices a 1-hour cache write at 10 of an input token, out of range/],
      [HEAD + OPUS_55.replace('$0.20 / MTok', '$0.002 / MTok'), /"Claude Opus 5\.5" prices a cache read at 0\.001 of an input token, out of range/],
      [HEAD.split('\n').filter(line => !line.startsWith('| :--')).join('\n') + OPUS_55, /the price table has no rule under its header/],
      [HEAD.replace(/\| :----.*\n/, '\n') + OPUS_55, /the price table has no rule under its header/],
      // a rule whose first cell is text, the others dashes.
      [HEAD.replace('| :---- |', '| price |') + OPUS_55, /the price table has no rule under its header/],
      [HEAD.replace('| Model |', '| Name |') + OPUS_55, /no table with the model and its five price columns/],
      // a page that ends at its header line.
      [HEAD.split('\n').find(line => line.startsWith('| Model |')) as string, /the price table has no rule under its header/],
    ]
    for (const [page, why] of cases) {
      const parsed = parsePrices(page)
      expect('why' in parsed ? parsed.why : 'parsed').toMatch(why)
    }
  })

  test('a later table with the same columns is not read', () => {
    const later = '\n## Batch pricing\n\n' + HEAD.slice(HEAD.indexOf('| Model |')) + OPUS_9.replace('Claude Opus 9', 'Claude Opus 10')
    expect(parsePrices(PAGE + later)).toEqual(parsePrices(PAGE))
  })

  // a row starts with a pipe: a line that only ends with one is no row.
  test('a line that does not start with a pipe ends the table, though it ends with one', () => {
    expect(parsePrices(HEAD + OPUS_55 + 'Prices are in US dollars |\n' + OPUS_9)).toEqual(parsePrices(HEAD + OPUS_55))
  })

  // each cell tells the cell's pattern from a looser one: with no start or end
  // anchor, with any unit or none, with any number in any cell, or with an
  // amount that Number() reads and the pattern does not (".20", "20.", a
  // second space before the slash).
  test('a price cell is a dollar amount per MTok and nothing more: anything else refuses the page', () => {
    const output = /^"Claude Opus 5\.5" has no price under "Output tokens": /
    const read = /^"Claude Opus 5\.5" has no price under "Cache hits and refreshes": /
    const cases: [string, string, RegExp][] = [
      ['$20 / MTok', 'from $20 / MTok', output],
      ['$20 / MTok', '$20 / MTok (batch: $10 / MTok)', output],
      ['$20 / MTok', '$20 / KTok', output],
      ['$20 / MTok', '20', output],
      ['$20 / MTok', '$20. / MTok', output],
      ['$0.20 / MTok', '$.20 / MTok', read],
      ['$0.20 / MTok', '$0.20  / MTok', read],
    ]
    for (const [cell, instead, why] of cases) {
      const parsed = parsePrices(HEAD + OPUS_55.replace(cell, () => instead))
      expect('why' in parsed ? parsed.why : 'parsed').toMatch(why)
    }
  })

  // each name tells the name's pattern from a looser one: with no start or end
  // anchor, with any family or none, with no digit before or after the point,
  // or with a second point. the last has a note the parenthesis pattern cannot
  // drop whole (a line separator stops its dot), so the row is refused under
  // its whole name, note and all.
  test('a row name is Claude, a family and a version, and nothing more: anything else refuses the page', () => {
    const names = [
      'Claude Opus 5.5 Fast',
      'New Claude Opus 5.5',
      'Claude Opus Fast 5.5',
      'Claude  5.5',
      'Claude Opus .5',
      'Claude Opus 5.',
      'Claude Opus 5.5.1',
      'Claude Opus 5.5 (a\u2028b)',
    ]
    for (const name of names) {
      const parsed = parsePrices(HEAD + OPUS_55.replace('Claude Opus 5.5', () => name))
      expect('why' in parsed ? parsed.why : 'parsed').toBe(`"${name}" names no model the mod can read`)
    }
  })

  // each line sits where the rule goes and tells the rule's pattern from a
  // looser one: with no start or end anchor, with no dash, or with two colons
  // at either end. the first also tells it from "a dash anywhere".
  test('the rule under the header is dashes, with a colon at either end at most: any other line refuses the page', () => {
    for (const cell of ['a-', '-a', '', '::-', '-::']) {
      const rule = `|${` ${cell} |`.repeat(6)}\n`
      const parsed = parsePrices(HEAD.replace(/\| :----.*\n/, () => rule) + OPUS_55)
      expect('why' in parsed ? parsed.why : 'parsed').toBe('the price table has no rule under its header')
    }
  })

  test("the snapshot the mod ships is the pricing page's table, as the mod reads it", () => {
    expect(parsePrices(PAGE_TABLE)).toEqual({ models: SNAPSHOT })
  })

  // each bound against the base input price ($4 here): a price at the bound
  // is read, and one just past it is refused, naming its ratio.
  test('each price is read up to its bound against the input price, and refused just past it', () => {
    const at = { input: '4', write5m: '5', write1h: '8', read: '0.20', output: '20' }
    const row = (cells: typeof at) =>
      `| Claude Opus 5.5 | $${cells.input} / MTok | $${cells.write5m} / MTok | $${cells.write1h} / MTok | $${cells.read} / MTok | $${cells.output} / MTok |\n`
    const bounds: ['write5m' | 'write1h' | 'read' | 'output', string, string, string, string][] = [
      // the price, what the refusal calls it, at the bound, just past it, the ratio refused
      ['write5m', 'a 5-minute cache write', '4', '3.96', '0.99'],
      ['write5m', 'a 5-minute cache write', '8', '8.04', '2.01'],
      ['write1h', 'a 1-hour cache write', '4', '3.96', '0.99'],
      ['write1h', 'a 1-hour cache write', '16', '16.04', '4.01'],
      ['read', 'a cache read', '0.004', '0.0039', '0.001'],
      ['read', 'a cache read', '2', '2.04', '0.51'],
      ['output', 'output', '4', '3.96', '0.99'],
      ['output', 'output', '40', '40.04', '10.01'],
    ]
    for (const [key, what, bound, past, ratio] of bounds) {
      const read = parsePrices(HEAD + row({ ...at, [key]: bound }))
      expect('models' in read ? read.models['claude-opus-5-5']?.[key] : read.why).toBe(Number(bound))
      const refused = parsePrices(HEAD + row({ ...at, [key]: past }))
      expect('why' in refused ? refused.why : 'parsed').toBe(`"Claude Opus 5.5" prices ${what} at ${ratio} of an input token, out of range`)
    }
  })

  test('footnote marks are dropped one by one: a cell with two still parses', () => {
    expect(parsePrices(HEAD + OPUS_55.replace('$0.20 / MTok<sup>2</sup>', () => '$0.20<sup>1</sup> / MTok<sup>2</sup>'))).toEqual({
      models: { 'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 } },
    })
  })

  // a row of the real table is about 250 characters. a long run of spaces
  // in a name, or many footnote openings with no close, once cost time that
  // grew with the square of the row's length.
  test('a table row longer than any real one is refused at once, whatever it holds', () => {
    const spaces = `| Claude Opus 5.5 x${' '.repeat(200_000)}y | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok | $20 / MTok |\n`
    const marks = OPUS_55.replace('$20 / MTok', () => `$20 / MTok${'<sup>'.repeat(40_000)}`)
    for (const row of [spaces, marks]) {
      const started = performance.now()
      const parsed = parsePrices(HEAD + row)
      expect(performance.now() - started).toBeLessThan(200)
      expect('why' in parsed ? parsed.why : 'parsed').toMatch(/^a row of the price table is \d+ characters, over 2000$/)
    }
  })

  test('a page larger than any real one is refused before it is read', () => {
    expect(parsePrices(HEAD + 'x'.repeat(1_000_001))).toEqual({ why: `the pricing page is ${HEAD.length + 1_000_001} characters, over 1000000` })
  })

  test('a name and footnote marks under the row limit read as before: a cut at the first parenthesis, each mark dropped whole', () => {
    // the cut is at the first parenthesis that no line separator follows,
    // and takes the white space before it, a separator among it.
    const separator = String.fromCharCode(0x2028)
    for (const name of [`Claude Opus 5.5 ${separator}(x)`, `Claude Opus 5.5 (a${separator} (b)`]) {
      const parsed = parsePrices(HEAD + OPUS_55.replace('Claude Opus 5.5', () => name))
      expect('models' in parsed ? Object.keys(parsed.models) : parsed.why).toEqual(
        name.includes('(a') ? '"Claude Opus 5.5 (a" names no model the mod can read' : ['claude-opus-5-5'],
      )
    }
    // a mark with a line separator inside is no mark: the cell keeps it.
    const kept = parsePrices(HEAD + OPUS_55.replace('$20 / MTok', () => `$20 / MTok<sup>a${separator}b</sup>`))
    expect('why' in kept ? kept.why : 'parsed').toBe(`"Claude Opus 5.5" has no price under "Output tokens": "$20 / MTok<sup>a${separator}b</sup>"`)
    expect(parsePrices(HEAD + OPUS_55.replace('$20 / MTok', () => '$20 / MTok<sup>1</sup><sup>2'))).toEqual({
      why: '"Claude Opus 5.5" has no price under "Output tokens": "$20 / MTok<sup>1</sup><sup>2"',
    })
  })

  test('a table with more model rows than any real one is refused', () => {
    const letters = (i: number) => Array.from(String(i), d => 'abcdefghij'[Number(d)]).join('')
    const rows = Array.from({ length: 201 }, (_, i) => OPUS_55.replace('Claude Opus 5.5', () => `Claude Z${letters(i)} 1`)).join('')
    const parsed = parsePrices(HEAD + rows)
    expect('why' in parsed ? parsed.why : 'parsed').toBe('the price table has more than 200 model rows')
    // 200 rows are read.
    const most = parsePrices(HEAD + rows.split('\n').slice(0, 200).join('\n'))
    expect('models' in most ? Object.keys(most.models).length : most.why).toBe(200)
  })

  test('a family name or a version longer than any real one is no model', () => {
    for (const name of [`Claude ${'z'.repeat(33)} 5`, 'Claude Opus 1234', 'Claude Opus 5.1234']) {
      const parsed = parsePrices(HEAD + OPUS_55.replace('Claude Opus 5.5', () => name))
      expect('why' in parsed ? parsed.why : 'parsed').toBe(`"${name}" names no model the mod can read`)
    }
    const longest = parsePrices(HEAD + OPUS_55.replace('Claude Opus 5.5', () => `Claude ${'z'.repeat(32)} 123.456`))
    expect('models' in longest ? Object.keys(longest.models) : longest.why).toEqual([`claude-${'z'.repeat(32)}-123-456`])
  })

  test('a price too large to count refuses the page', () => {
    // 320 digits: past what a number holds, and the row under the row limit.
    const big = '9'.repeat(320)
    const row = `| Claude Opus 5.5 | $${big} / MTok | $${big} / MTok | $${big} / MTok | $${big} / MTok | $${big} / MTok |\n`
    const parsed = parsePrices(HEAD + row)
    expect('why' in parsed ? parsed.why : 'parsed').toMatch(/^"Claude Opus 5\.5" has no price under "Base input tokens"/)
  })
})

describe('the prices auto uses', () => {
  test('a dated snapshot ships with the mod: auto prices with no fetch', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(208_000)
    expect(seen.fetches).toEqual([])
    expect(await metrics($)).toContain('Prices: list prices from the snapshot the mod ships, dated 2026-10-17.')
  })

  test('metrics refresh fetches the page at once, and its prices replace the snapshot', async ($, on) => {
    const seen = await session($, on, { now: REFRESH_AT })
    seen.page = { status: 200, text: PAGE.replace('$0.20 / MTok<sup>2</sup>', '$0.40 / MTok') }
    expect(await metrics($, 'metrics refresh')).toBe(
      "Refreshed the model prices from Anthropic's pricing page: 3 models, read 2026-10-22.",
    )
    expect(seen.fetches).toEqual([URL])
    // the snapshot's other models stay, each named as the snapshot's.
    const page = {
      'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.4, output: 20 },
      'claude-opus-9': { input: 6, write5m: 7.5, write1h: 12, read: 0.3, output: 30 },
      'claude-haiku-5-5': { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5 },
    }
    const kept = Object.keys(SNAPSHOT).filter(model => !(model in page))
    expect(seen.store.get('prices')).toEqual({
      models: { ...SNAPSHOT, ...page },
      at: REFRESH_AT,
      source: 'page',
      tried: REFRESH_AT,
      failure: null,
      missing: {},
      carried: Object.fromEntries(kept.map(model => [model, { source: 'snapshot', at: SNAPSHOT_AT }])),
    })
    seen.store.set('calibration:/projects/demo', { records: SEEDED, figure: null, changedAt: null })
    await liveHandoff($, seen)
    expect(await metrics($)).toContain("Prices: list prices from Anthropic's pricing page, read 2026-10-22.")
    expect(await metrics($)).toContain('claude-opus-5-5: output 5, cache write 2 (the 1-hour rate), cache read 0.1')
  })

  // the page drops retired models; records and sessions may still name
  // them. a dropped model keeps the last stored book's price, else the
  // snapshot's, and metrics names where each such price came from.
  test("a refresh keeps the price of a model the page no longer lists: the last stored price, else the snapshot's", async ($, on) => {
    const OPUS_4_THEN = { input: 16, write5m: 20, write1h: 32, read: 1.6, output: 80 }
    const one = { input: 10, output: 10, read: 10, write: 10 }
    const records = SEEDED.map(record => ({ ...record, spend: { ...record.spend, 'claude-opus-4': one }, summary: { ...record.summary, 'claude-haiku-3-5': one } }))
    const now = PAGE_AT + 10 * DAY
    const seen = await session($, on, { now, store: { ...seeded(records), prices: pageBook({ 'claude-opus-4': OPUS_4_THEN }) } })
    seen.page = { status: 200, text: PAGE }
    for (const refresh of [0, 1]) {
      await seen.clock.advance(refresh * DAY)
      expect(await metrics($, 'metrics refresh')).toMatch(/^Refreshed the model prices from Anthropic's pricing page: 3 models, read /)
      const models = (seen.store.get('prices') as { models: Record<string, unknown> }).models
      expect([models['claude-opus-5-5'], models['claude-opus-4'], models['claude-haiku-3-5'], models['claude-sonnet-4']]).toEqual([
        { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
        OPUS_4_THEN,
        SNAPSHOT['claude-haiku-3-5'],
        SNAPSHOT['claude-sonnet-4'],
      ])
    }
    await liveHandoff($, seen)
    expect(stored(seen).figure).not.toBeNull()
    const text = await metrics($)
    expect(text).not.toContain('Auto holds the figure')
    expect(text).not.toContain('no prices')
    expect(text).toContain(
      "Prices: list prices from Anthropic's pricing page, read 2026-10-31; " +
        'for claude-haiku-3-5, list prices from the snapshot the mod ships, dated 2026-10-17; ' +
        "for claude-opus-4, list prices from Anthropic's pricing page, read 2026-10-20.",
    )
  })

  test('a failed fetch keeps the last good prices, and says why: in the answer, in metrics, and once in the transcript', async ($, on) => {
    const seen = await session($, on, { now: FAILED_AT, store: seeded([...SEEDED]) })
    // the host that cannot be reached: the test engine's own words follow the lead.
    const UNREACHABLE = 'the pricing page could not be fetched: '
    for (const [page, why] of [
      ['unreachable', UNREACHABLE],
      [{ status: 503, text: 'busy' }, 'the pricing page answered HTTP 503'],
      [{ status: 200, text: HEAD }, 'the pricing page did not parse: no model rows under its price columns'],
    ] as const) {
      seen.page = page
      const answer = await metrics($, 'metrics refresh')
      expect(answer.startsWith(`Could not refresh the model prices: ${why}`)).toBe(true)
      expect(answer.endsWith('. The mod keeps its prices: list prices from the snapshot the mod ships, dated 2026-10-17.')).toBe(true)
      expect(await metrics($)).toContain(`The last refresh failed on 2026-10-25: ${why}`)
    }
    const notes = seen.logs.filter(line => line.startsWith('could not refresh the model prices'))
    expect(notes).toHaveLength(1)
    expect(notes[0]?.startsWith(`could not refresh the model prices: ${UNREACHABLE}`)).toBe(true)
    expect(notes[0]?.endsWith('. /auto-handoff metrics says which prices the mod keeps.')).toBe(true)
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBe(208_000)
    // a refresh that works clears the failure.
    seen.page = { status: 200, text: PAGE }
    await metrics($, 'metrics refresh')
    expect(await metrics($)).not.toContain('The last refresh failed')
  })

  test('page text in a failure reason is cut short: in the answer, in the store, and in metrics', async ($, on) => {
    const seen = await session($, on, { now: REFRESH_AT })
    seen.page = { status: 200, text: HEAD + OPUS_55.replace('$20 / MTok', () => `see ${'x'.repeat(1_500)}`) }
    const answer = await metrics($, 'metrics refresh')
    expect(answer.length).toBeLessThan(400)
    expect(answer).toContain(`"see ${'x'.repeat(76)}…"`)
    expect((seen.store.get('prices') as { failure: { why: string } }).failure.why.length).toBeLessThan(250)
    expect(await metrics($)).not.toContain('x'.repeat(100))
    expect(seen.logs.some(line => line.includes('x'.repeat(100)))).toBe(false)
  })

  test('control characters in the page never reach the transcript, the answer or metrics', async ($, on) => {
    const seen = await session($, on, { now: REFRESH_AT })
    seen.page = { status: 200, text: HEAD + OPUS_55.replace('$20 / MTok', () => '\u001b[2Jsee sales') }
    const answer = await metrics($, 'metrics refresh')
    const text = await metrics($)
    const control = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/
    expect(control.test(answer)).toBe(false)
    expect(answer).toContain('"[2Jsee sales"')
    expect(control.test(text)).toBe(false)
    expect(seen.logs.some(line => control.test(line))).toBe(false)
  })

  test('a stored failure reason that holds control characters is shown without them', async ($, on) => {
    await session($, on, { now: REFRESH_AT, store: { prices: { ...pageBook(), failure: { at: FAILED_AT, why: 'bad \u001b]0;title\u0007page' } } } })
    expect(await metrics($)).toContain('The last refresh failed on 2026-10-25: bad ]0;titlepage.')
  })

  // an older version stored a reason with the page's text whole.
  test('a stored failure reason longer than any the mod writes is shown cut', async ($, on) => {
    await session($, on, { now: REFRESH_AT, store: { prices: { ...pageBook(), failure: { at: FAILED_AT, why: `bad ${'x'.repeat(1000)}` } } } })
    expect(await metrics($)).toContain(`The last refresh failed on 2026-10-25: bad ${'x'.repeat(396)}….`)
  })

  test("a refresh that moves a known model's ratio past the tolerance is refused, and the prices stay", async ($, on) => {
    const seen = await session($, on, { now: REFRESH_AT })
    // cache read 0.5 of input; the snapshot's is 0.05.
    seen.page = { status: 200, text: PAGE.replace('$0.20 / MTok<sup>2</sup>', '$2 / MTok') }
    const answer = await metrics($, 'metrics refresh')
    expect(answer).toMatch(/^Could not refresh the model prices: the pricing page moves claude-opus-5-5's cache read from 0\.05 to 0\.5 of an input token/)
    expect(seen.store.get('prices')).toMatchObject({ failure: { at: REFRESH_AT } })
    expect((seen.store.get('prices') as { models: Record<string, unknown> }).models['claude-opus-5-5']).toEqual(SNAPSHOT['claude-opus-5-5'])
    // within 2.5 times either way the page is read; a new model keeps only the bounds.
    seen.page = { status: 200, text: PAGE.replace('$0.20 / MTok<sup>2</sup>', '$0.48 / MTok').replace('$20 / MTok', '$8.40 / MTok') }
    expect(await metrics($, 'metrics refresh')).toMatch(/^Refreshed/)
  })

  test('a refresh that moves a ratio down past the tolerance is refused too, each ratio by name', async ($, on) => {
    const seen = await session($, on, { now: REFRESH_AT })
    seen.page = { status: 200, text: PAGE.replace('$20 / MTok', '$7.96 / MTok') }
    expect(await metrics($, 'metrics refresh')).toMatch(
      /^Could not refresh the model prices: the pricing page moves claude-opus-5-5's output from 5 to 1\.99 of an input token, more than 2\.5 times\./,
    )
  })

  test('metrics refresh runs for Claude and every other origin, with the same prices and fetch limit', async ($, on) => {
    const seen = await session($, on, { now: REFRESH_AT })
    seen.page = { status: 200, text: PAGE }
    for (const origin of NOT_OPERATOR) {
      expect(await metrics($, 'metrics refresh', origin)).toBe(
        "Refreshed the model prices from Anthropic's pricing page: 3 models, read 2026-10-22.",
      )
      expect(await metrics($, 'metrics', origin)).toMatch(/^Auto-handoff metrics for this project\./)
    }
    expect(seen.fetches).toEqual(NOT_OPERATOR.map(() => URL))
    expect(seen.store.get('prices')).toMatchObject({ source: 'page', at: REFRESH_AT, failure: null })
  })

  test('a refresh carries at most 50 models that neither the page nor the snapshot lists, the most recently read first', async ($, on) => {
    const extra = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`claude-zz${i}-1`, PAGE_OPUS]))
    const carried = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`claude-zz${i}-1`, { source: 'page', at: PAGE_AT - i * DAY }]))
    const seen = await session($, on, { now: PAGE_AT + 10 * DAY, store: { prices: { ...pageBook(extra), carried } } })
    seen.page = { status: 200, text: PAGE }
    await metrics($, 'metrics refresh')
    const models = Object.keys((seen.store.get('prices') as { models: Record<string, unknown> }).models)
    expect(models.filter(model => model.startsWith('claude-zz')).sort()).toEqual(Array.from({ length: 50 }, (_, i) => `claude-zz${i}-1`).sort())
    // every snapshot model the page lacks is still carried.
    for (const model of Object.keys(SNAPSHOT)) expect(models).toContain(model)
  })

  // a refresh may drop a carried model past the 50; the prices then lack
  // it, so a request on it fetches the page, as for any model they lack.
  test('a model a refresh dropped is one the prices lack: a request on it fetches the page', async ($, on) => {
    const extra = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`claude-zz${i}-1`, PAGE_OPUS]))
    const carried = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`claude-zz${i}-1`, { source: 'page', at: PAGE_AT - i * DAY }]))
    const seen = await session($, on, { now: PAGE_AT + DAY, store: { prices: { ...pageBook(extra), carried } } })
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-zz59-1' })
    await flush($)
    expect(seen.fetches).toEqual([])
    seen.page = { status: 200, text: PAGE }
    expect(await metrics($, 'metrics refresh')).toMatch(/^Refreshed/)
    expect(Object.keys((seen.store.get('prices') as { models: Record<string, unknown> }).models)).not.toContain('claude-zz59-1')
    await request($, seen, turnId, 110_000, { model: 'claude-zz59-1' })
    await settle($, () => seen.fetches.length === 2)
    expect(seen.fetches).toEqual([URL, URL])
  })

  // the fetch goes on after the request's hook has returned: the session
  // never waits on the network. so each check settles first.
  test('a request on a model the prices lack fetches the page, and not again within a day', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-9' })
    await settle($, () => seen.fetches.length === 1)
    await settle($, () => seen.store.get('prices') !== undefined)
    await request($, seen, turnId, 110_000, { model: 'claude-opus-9' })
    await flush($)
    expect(seen.fetches).toEqual([URL])
    await seen.clock.advance(DAY + 1)
    seen.page = { status: 200, text: PAGE }
    await request($, seen, turnId, 120_000, { model: 'claude-opus-9' })
    await settle($, () => seen.fetches.length === 2)
    await settle($, () => (seen.store.get('prices') as { source?: string }).source === 'page')
    // now it has prices for that model: no more fetches for it.
    await seen.clock.advance(DAY + 1)
    await request($, seen, turnId, 130_000, { model: 'claude-opus-9' })
    // a model it has prices for never fetches.
    await request($, seen, turnId, 140_000, { model: 'claude-opus-5-5' })
    await flush($)
    expect(seen.fetches).toEqual([URL, URL])
  })

  test('a model the prices lack is fetched for again a day after its last try, to the millisecond', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-9' })
    await settle($, () => seen.fetches.length === 1)
    await settle($, () => (seen.store.get('prices') as { failure?: unknown } | undefined)?.failure != null)
    await seen.clock.advance(DAY - 1)
    await request($, seen, turnId, 110_000, { model: 'claude-opus-9' })
    await flush($)
    expect(seen.fetches).toEqual([URL])
    await seen.clock.advance(1)
    await request($, seen, turnId, 120_000, { model: 'claude-opus-9' })
    await settle($, () => seen.fetches.length === 2)
    expect(seen.fetches).toEqual([URL, URL])
  })

  // two models the prices lack, each tried in turn: a fetch for one keeps
  // the other's try time, so each waits its own day.
  async function twoModelsTried($: Parameters<typeof command>[0], seen: Awaited<ReturnType<typeof session>>, isRead: (book: { source?: string; failure?: unknown }) => boolean) {
    const turnId = await begin($)
    for (const [i, model] of ['claude-opus-9', 'claude-sonnet-9'].entries()) {
      await request($, seen, turnId, 100_000, { model })
      await settle($, () => seen.fetches.length === i + 1)
      await settle($, () => isRead(seen.store.get('prices') as { source?: string; failure?: unknown }))
      await settle($, () => (seen.store.get('prices') as { missing: Record<string, number> }).missing[model] !== undefined)
      await flush($)
    }
    await request($, seen, turnId, 120_000, { model: 'claude-opus-9' })
    await request($, seen, turnId, 130_000, { model: 'claude-sonnet-9' })
    await flush($)
  }

  test('two models the page lacks, the page answering: each is fetched for once a day at most', async ($, on) => {
    const seen = await session($, on)
    seen.page = { status: 200, text: HEAD + OPUS_55 }
    await twoModelsTried($, seen, book => book.source === 'page')
    expect(seen.fetches).toEqual([URL, URL])
    expect((seen.store.get('prices') as { missing: unknown }).missing).toEqual({ 'claude-opus-9': START, 'claude-sonnet-9': START })
  })

  test('two models the page lacks, the page down: each is fetched for once a day at most', async ($, on) => {
    const seen = await session($, on)
    await twoModelsTried($, seen, book => book.failure != null)
    expect(seen.fetches).toEqual([URL, URL])
    expect((seen.store.get('prices') as { missing: unknown }).missing).toEqual({ 'claude-opus-9': START, 'claude-sonnet-9': START })
  })

  test('a model id the API dates or marks is read as its model', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    for (const model of [
      'claude-opus-5-5[1m]',
      'claude-haiku-4-5-20251001',
      'claude-opus-5-5-20260901',
      'us.anthropic.claude-opus-5-5-v1:0',
      'claude-opus-5-5@20260901',
      // a legacy id puts the version first, on each provider.
      'claude-3-5-haiku-20241022',
      'claude-3-5-haiku@20241022',
      'anthropic.claude-3-5-haiku-20241022-v1:0',
    ]) {
      await request($, seen, turnId, 100_000, { model })
    }
    await flush($)
    expect(seen.fetches).toEqual([])
  })

  // the ids the API reports first, then ids no provider uses: each of those
  // tells one part of a pattern from a looser one (an anchor dropped, a class
  // or a count widened), so a mark is dropped only where its pattern says.
  test('a model id loses its context mark, provider prefix, version suffix and date, takes its family first, and nothing else', () => {
    const ids: [string, string][] = [
      ['claude-opus-5-5', 'claude-opus-5-5'],
      ['claude-opus-5-5[1m]', 'claude-opus-5-5'],
      ['claude-haiku-4-5-20251001', 'claude-haiku-4-5'],
      ['us.anthropic.claude-opus-5-5-v1:0', 'claude-opus-5-5'],
      ['claude-opus-5-5@20260901', 'claude-opus-5-5'],
      ['claude-opus[x]-5-5', 'claude-opus[x]-5-5'],
      ['claude-opus-5-5[a]x[1m]', 'claude-opus-5-5[a]x'],
      ['claude-x-claude-opus-5-5', 'claude-x-claude-opus-5-5'],
      ['us.\nanthropic.claude-opus-5-5', 'us.\nanthropic.claude-opus-5-5'],
      ['claude-opus-5-5@20260901\nx', 'claude-opus-5-5@20260901\nx'],
      ['claude-opus-5-v1-5', 'claude-opus-5-v1-5'],
      ['claude-vega-6', 'claude-vega-6'],
      ['claude-opus-5-5-v', 'claude-opus-5-5-v'],
      ['claude-opus-5-5-v1:x', 'claude-opus-5-5-v1:x'],
      ['claude-opus-5-5-v1:', 'claude-opus-5-5-v1:'],
      ['claude-opus-5-5-v1:0:1', 'claude-opus-5-5-v1:0:1'],
      ['claude-opus-5-5-20260901-x', 'claude-opus-5-5-20260901-x'],
      // a legacy id names the version before the family: the API's, Google
      // Cloud's and Bedrock's forms take the family first, as the page does.
      ['claude-3-5-haiku-20241022', 'claude-haiku-3-5'],
      ['claude-3-5-haiku@20241022', 'claude-haiku-3-5'],
      ['anthropic.claude-3-5-haiku-20241022-v1:0', 'claude-haiku-3-5'],
      ['us.anthropic.claude-3-7-sonnet-20250219-v1:0', 'claude-sonnet-3-7'],
      ['claude-3-opus-20240229', 'claude-opus-3'],
      ['claude-3-5-haiku[1m]', 'claude-haiku-3-5'],
      // then ids no provider uses, each against a looser pattern: the version
      // first only at the id's start, digits only, one point at most, and a
      // family of letters to the id's end.
      ['claude-x-claude-3-5-haiku', 'claude-x-claude-3-5-haiku'],
      ['claude-a-5-haiku', 'claude-a-5-haiku'],
      ['claude-3-5-5-haiku', 'claude-3-5-5-haiku'],
      ['claude-3-5-ha1ku', 'claude-3-5-ha1ku'],
      ['claude-3-5-haiku-x', 'claude-3-5-haiku-x'],
    ]
    expect(ids.map(([id]) => [id, modelKey(id)])).toEqual(ids)
  })

  test("after 30 days with no new model, the session's start fetches the page", async ($, on) => {
    const seen = await session($, on, { now: SNAPSHOT_AT + 31 * DAY })
    await settle($, () => seen.fetches.length === 1)
    expect(seen.fetches).toEqual([URL])
  })

  test('within 30 days of the prices, the start fetches nothing', async ($, on) => {
    const seen = await session($, on, { now: SNAPSHOT_AT + 29 * DAY })
    await flush($)
    expect(seen.fetches).toEqual([])
  })

  test('the 30 days are exact: a start at 30 days fetches the page', async ($, on) => {
    const seen = await session($, on, { now: SNAPSHOT_AT + 30 * DAY })
    await settle($, () => seen.fetches.length === 1)
    expect(seen.fetches).toEqual([URL])
  })

  test('the 30 days are exact: a start 1 ms short of them fetches nothing', async ($, on) => {
    const seen = await session($, on, { now: SNAPSHOT_AT + 30 * DAY - 1 })
    await flush($)
    expect(seen.fetches).toEqual([])
  })

  // prices past their 30 days whose last refresh failed `ago` ms before the start.
  function failedBook(now: number, ago: number) {
    return {
      prices: {
        models: { 'claude-opus-5-5': PAGE_OPUS },
        at: SNAPSHOT_AT,
        source: 'snapshot',
        tried: now - ago,
        failure: { at: now - ago, why: 'x' },
        missing: {},
      },
    }
  }

  test('a refresh that failed is tried again at a start a day later, to the millisecond', async ($, on) => {
    const now = SNAPSHOT_AT + 40 * DAY
    const seen = await session($, on, { now, store: failedBook(now, DAY) })
    await settle($, () => seen.fetches.length === 1)
    expect(seen.fetches).toEqual([URL])
  })

  test('a refresh that failed is not tried again at a start 1 ms short of a day', async ($, on) => {
    const now = SNAPSHOT_AT + 40 * DAY
    const seen = await session($, on, { now, store: failedBook(now, DAY - 1) })
    await flush($)
    expect(seen.fetches).toEqual([])
  })

  test('a refresh that failed is not tried again at each start: once a day', async ($, on) => {
    const now = SNAPSHOT_AT + 40 * DAY
    const seen = await session($, on, {
      now,
      store: {
        prices: {
          models: { 'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 } },
          at: SNAPSHOT_AT,
          source: 'snapshot',
          tried: now - 1000,
          failure: { at: now - 1000, why: 'x' },
          missing: {},
        },
      },
    })
    await flush($)
    expect(seen.fetches).toEqual([])
  })

  test('a refresh that fails at the start writes its try: the next start within the day fetches nothing', async ($, on) => {
    const seen = await session($, on, { now: SNAPSHOT_AT + 40 * DAY })
    await settle($, () => seen.fetches.length === 1)
    await settle($, () => (seen.store.get('prices') as { failure?: unknown } | undefined)?.failure != null)
    expect((seen.store.get('prices') as { tried: unknown }).tried).toBe(SNAPSHOT_AT + 40 * DAY)
    // the session starts again an hour on, as the next session of the project does.
    await seen.clock.advance(3_600_000)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await flush($)
    expect(seen.fetches).toEqual([URL])
  })

  test('a model the page still lacks holds the figure, and metrics says why', async ($, on) => {
    const seen = await session($, on, { store: seeded(SEEDED) })
    seen.page = { status: 200, text: HEAD + OPUS_55 }
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-7' })
    await settle($, () => seen.fetches.length === 1)
    await settle($, () => (seen.store.get('prices') as { source?: string }).source === 'page')
    // the page read, and lacks it: the next try for it waits a day too.
    await request($, seen, turnId, 101_000, { model: 'claude-opus-7' })
    await liveHandoff($, seen)
    expect(stored(seen).figure).toBeNull()
    expect(seen.fetches).toEqual([URL])
    const text = await metrics($)
    expect(text).toContain('Auto holds the figure it has: the prices have no model claude-opus-7.')
    expect(text).toContain('claude-opus-7: no prices')
    expect((await command($, 'context-target')).text).toBe(
      "Auto-handoff's context target for this project is auto: 400K tokens, or half the window if that is smaller; " +
        'the calibration holds it (/auto-handoff metrics says why).',
    )
  })

  test('a model the page lacks keeps the figure the project had, and when it changed', async ($, on) => {
    const seen = await session($, on, { store: { [CALIBRATION]: { records: SEEDED, figure: 260_000, changedAt: 1_000 } } })
    seen.page = { status: 200, text: HEAD + OPUS_55 }
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-7' })
    await settle($, () => seen.fetches.length === 1)
    await settle($, () => (seen.store.get('prices') as { source?: string }).source === 'page')
    await liveHandoff($, seen)
    // the calculation ran on 5 records and was held: nothing it knew moves the figure.
    expect(stored(seen).records).toHaveLength(5)
    expect(stored(seen).figure).toBe(260_000)
    expect(stored(seen).changedAt).toBe(1_000)
  })

  test('a failed fetch keeps prices read from the page: the store, metrics and the figure', async ($, on) => {
    const seen = await session($, on, { store: { ...seeded(SEEDED), prices: pageBook() } })
    const answer = await metrics($, 'metrics refresh')
    expect(answer.endsWith(". The mod keeps its prices: list prices from Anthropic's pricing page, read 2026-10-20.")).toBe(true)
    const kept = seen.store.get('prices') as { models: unknown; source: string; at: number }
    expect([kept.models, kept.source, kept.at]).toEqual([{ 'claude-opus-5-5': PAGE_OPUS }, 'page', PAGE_AT])
    await liveHandoff($, seen)
    // a cache read at 0.1 of an input token: the 2% edge lands at 224K, under
    // the floor's limit, so the figure is 196K (the snapshot's prices give 208K).
    expect(stored(seen).figure).toBe(196_000)
    const text = await metrics($)
    expect(text).toContain("Prices: list prices from Anthropic's pricing page, read 2026-10-20.")
    expect(text).toContain('claude-opus-5-5: output 5, cache write 2 (the 1-hour rate), cache read 0.1')
    expect(text).toContain('    224K    179K   +2.00%      150  <- the 2% edge')
  })

  test('the 30 days count from the last read of the page, not from the snapshot', async ($, on) => {
    const at = SNAPSHOT_AT + 40 * DAY
    const seen = await session($, on, { now: SNAPSHOT_AT + 45 * DAY, store: { prices: { ...pageBook(), at, tried: at } } })
    await flush($)
    expect(seen.fetches).toEqual([])
  })

  test('a stored price that is not a positive amount is left out: a request on that model fetches', async ($, on) => {
    const seen = await session($, on, {
      store: {
        prices: pageBook({
          'claude-opus-9': { ...PAGE_OPUS, read: 0 },
          'claude-opus-10': { ...PAGE_OPUS, read: '0.3' },
          'claude-opus-11': null,
        }),
      },
    })
    const turnId = await begin($)
    for (const [i, model] of ['claude-opus-9', 'claude-opus-10', 'claude-opus-11'].entries()) {
      await request($, seen, turnId, 100_000, { model })
      await settle($, () => seen.fetches.length === i + 1)
    }
    // the models that read keep their prices.
    await request($, seen, turnId, 100_000)
    await flush($)
    expect(seen.fetches).toHaveLength(3)
  })

  test('a prices store that does not read falls back to the snapshot', async ($, on) => {
    const seen = await session($, on)
    for (const book of [pageBook({ 'claude-opus-5-5': { ...PAGE_OPUS, input: 0 } }), { ...pageBook(), at: 'x' }, { ...pageBook(), models: null }, { at: PAGE_AT, source: 'page' }, null]) {
      seen.store.set('prices', book)
      expect(await metrics($), JSON.stringify(book)).toContain('Prices: list prices from the snapshot the mod ships, dated 2026-10-17.')
    }
  })

  test('a stored failure that does not read is none', async ($, on) => {
    const seen = await session($, on)
    for (const failure of [{ at: 'y' }, { at: 'y', why: 'busy' }, { at: PAGE_AT }, null, undefined]) {
      seen.store.set('prices', { ...pageBook(), failure })
      const text = await metrics($)
      expect(text, JSON.stringify(failure)).toContain("Prices: list prices from Anthropic's pricing page, read 2026-10-20.")
      expect(text, JSON.stringify(failure)).not.toContain('The last refresh failed')
    }
  })

  // a kept price names its own source in metrics only when that source reads,
  // and only while the model has a price that reads.
  test('a stored source of a kept price that does not read is none', async ($, on) => {
    const one = { input: 10, output: 10, read: 10, write: 10 }
    const records = SEEDED.map(record => ({ ...record, spend: { ...record.spend, 'claude-opus-4': one } }))
    const seen = await session($, on, { store: seeded(records) })
    const OWN = "; for claude-opus-4, list prices from Anthropic's pricing page, read 2026-10-19."
    const book = (carried: unknown, price: unknown = PAGE_OPUS) => ({ ...pageBook({ 'claude-opus-4': price }), carried })
    seen.store.set('prices', book({ 'claude-opus-4': { source: 'page', at: PAGE_AT - DAY } }))
    expect(await metrics($)).toContain(`Prices: list prices from Anthropic's pricing page, read 2026-10-20${OWN}`)
    seen.store.set('prices', book({ 'claude-opus-4': { source: 'snapshot', at: PAGE_AT - DAY } }))
    expect(await metrics($)).toContain("2026-10-20; for claude-opus-4, list prices from the snapshot the mod ships, dated 2026-10-17.")
    for (const carried of [
      { 'claude-opus-4': { source: 'elsewhere', at: PAGE_AT - DAY } },
      { 'claude-opus-4': { source: 'page', at: String(PAGE_AT - DAY) } },
      { 'claude-opus-4': { source: 'page' } },
      { 'claude-opus-4': null },
      null,
      'claude-opus-4',
    ]) {
      seen.store.set('prices', book(carried))
      const text = await metrics($)
      expect(text, JSON.stringify(carried)).toContain("Prices: list prices from Anthropic's pricing page, read 2026-10-20.")
      expect(text, JSON.stringify(carried)).not.toContain('for claude-opus-4')
    }
    seen.store.set('prices', book({ 'claude-opus-4': { source: 'page', at: PAGE_AT - DAY } }, { ...PAGE_OPUS, input: 0 }))
    const text = await metrics($)
    expect(text).toContain('claude-opus-4: no prices')
    expect(text).not.toContain('for claude-opus-4')
  })

  test("a stored source that is not the page's reads as the snapshot's", async ($, on) => {
    await session($, on, { store: { prices: { ...pageBook(), source: 'elsewhere' } } })
    expect(await metrics($)).toContain('Prices: list prices from the snapshot the mod ships, dated 2026-10-17.')
  })

  test('a stored last try that is no time does not hold the refresh at the start', async ($, on) => {
    const now = PAGE_AT + 31 * DAY
    const seen = await session($, on, { now, store: { prices: { ...pageBook(), tried: String(now) } } })
    await settle($, () => seen.fetches.length === 1)
  })

  test("a stored try for a model that is no time does not hold the model's fetch, and a list of them that is no object is none", async ($, on) => {
    const seen = await session($, on, { store: { prices: { ...pageBook(), missing: { 'claude-opus-9': String(1_000_000) } } } })
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-9' })
    await settle($, () => seen.fetches.length === 1)
    for (const missing of [null, undefined]) {
      seen.store.set('prices', { ...pageBook(), missing })
      expect(await metrics($), String(missing)).toContain("Prices: list prices from Anthropic's pricing page, read 2026-10-20.")
    }
  })

  test("the prices this load of the mod read decide which models it fetches for: another session's refresh counts from the next load", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    // the first request reads the prices the mod knows: the snapshot's, which have Opus 5.5.
    await request($, seen, turnId, 100_000)
    // another session's refresh kept prices without it.
    seen.store.set('prices', { ...pageBook(), models: { 'claude-haiku-5-5': { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5 } } })
    await request($, seen, turnId, 110_000)
    await flush($)
    expect(seen.fetches).toEqual([])
  })

  // another session's refresh, one that read the prices before this try was
  // written, can land while this one's fetch for a model is on the wire, and
  // drop the model's try time with its prices.
  test("a fetch for a model that fails waits the day, though another session's refresh reset the model's try meanwhile", async ($, on) => {
    const seen = await session($, on)
    seen.duringFetch = () => seen.store.set('prices', pageBook())
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-9' })
    await settle($, () => seen.fetches.length === 1)
    await settle($, () => (seen.store.get('prices') as { failure?: unknown }).failure != null)
    seen.duringFetch = null
    await request($, seen, turnId, 110_000, { model: 'claude-opus-9' })
    await flush($)
    expect(seen.fetches).toEqual([URL])
  })

  // the same with the page answering: this load's refresh reads the store
  // after the other session's write, so its book lacks the try too.
  test("a fetch for a model the page lacks waits the day, though another session's refresh reset the model's try meanwhile", async ($, on) => {
    const seen = await session($, on)
    seen.page = { status: 200, text: HEAD + OPUS_55 }
    seen.duringFetch = () => seen.store.set('prices', pageBook())
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-9' })
    await settle($, () => seen.fetches.length === 1)
    // this load's refresh: the other session's book is from PAGE_AT.
    await settle($, () => (seen.store.get('prices') as { at?: number }).at === START)
    await flush($)
    seen.duringFetch = null
    await request($, seen, turnId, 110_000, { model: 'claude-opus-9' })
    await flush($)
    expect(seen.fetches).toEqual([URL])
  })

  // the request after the refresh fetches nothing whatever the store holds:
  // this load read its known models before the refresh. so the stored price
  // is what shows the kept model.
  test("a refresh whose page lacks a model the prices had keeps its price in the store, and this load's next request on it fetches nothing", async ($, on) => {
    const seen = await session($, on, { store: { prices: pageBook({ 'claude-opus-9': PAGE_OPUS }) } })
    const turnId = await begin($)
    await request($, seen, turnId, 100_000, { model: 'claude-opus-9' })
    await flush($)
    expect(seen.fetches).toEqual([])
    seen.page = { status: 200, text: HEAD + OPUS_55 }
    await metrics($, 'metrics refresh')
    expect((seen.store.get('prices') as { models: Record<string, unknown> }).models['claude-opus-9']).toEqual(PAGE_OPUS)
    await request($, seen, turnId, 110_000, { model: 'claude-opus-9' })
    await flush($)
    expect(seen.fetches).toEqual([URL])
  })

  test('a model whose prices another session has read since is not fetched', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    // the first request reads the prices the mod knows: the snapshot's.
    await request($, seen, turnId, 100_000)
    seen.store.set('prices', pageBook({ 'claude-opus-12': PAGE_OPUS }))
    await request($, seen, turnId, 110_000, { model: 'claude-opus-12' })
    await flush($)
    expect(seen.fetches).toEqual([])
  })
})
