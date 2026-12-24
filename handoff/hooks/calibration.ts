// auto calibration: the records' store, the prices and their page, the
// cost model and the figure, and the text of /auto-handoff metrics. this
// file holds no session state and no hook: the hooks module
// (register.ts) keeps both, and calls in here.
import type { EngineInterface, SessionRateLimit, StoreRead } from 'claude-code'
import type { Calibration, HandoffRecord, HandoffShape, ModelPrice, PriceBook, PriceSource, Spend } from '../types'
import {
  BOOTSTRAP, CEILING_PERCENT, FLOOR_MARGIN, METRICS_WORD, SHAPES, ceilingTokens, isTarget, kilo, loadSetting, log, projectRoot, quoted,
  readSetting, reason, storedReason, targetState, usageNow,
} from './register'

// -- auto calibration: the records, the prices and the figure --

// auto calibration: with no fixed target, the mod sets the guidance's figure
// itself, per project, from the project's own handoffs. it counts the main
// conversation's model requests (turn.step), keeps one record per handoff in
// the plugin's store, and at each handoff, once the next context's first
// request has run, works the figure out again from a cost model: a
// handoff's own cost (its prep, the compaction's request, and the next
// context's requests up to its first edit) is paid once per handoff, and
// every request re-reads the whole context, so the cost per request is
// a + b·(floor + landing)/2 + cost·growth/(landing − floor), cheapest at
// floor + √(2·cost·growth/b). the figure is the left edge of the curve's flat
// bottom (the smallest landing within 2% of the cheapest: a smaller context
// there costs nothing the model can measure). handoffs land past the figure,
// and nothing is taken off it for that: over 491 handoffs that claude
// started, a lower figure did not make them land lower, so a figure that
// took the distance off went down each time toward its lowest limit. it
// engages at 5 records, uses the last 20 with medians so that one odd
// handoff cannot swing it, and moves only at a context's start, so the line
// keeps the prompt cache. a handoff's cost is taken from whole recoveries,
// those a first edit ended: one still unfinished is only a part of one. tokens
// are weighed per model against one input token of that model: list prices,
// a cache write at the lifetime Claude Code asks for (weightsOf), and on a
// subscription a cache read at the plan's own weight. quality is not in the
// model: nothing measures it.
export const CALIBRATE_AFTER = 5
export const CALIBRATE_LAST = 20
// within 2% of the cheapest: about the cost model's own noise on the
// histories it was measured on, where resampling the handoffs moved the cost
// at that edge between 0.6% and 4.5% over each resample's cheapest.
const TOLERANCE = 0.02
// the metrics table: a row each 50K of landing size, and the handoffs that
// 10,000 requests of work make.
const TABLE_STEP = 50_000
const PER_REQUESTS = 10_000
// the tries of one change of the calibration to land on the value it read,
// before it is written as it is. a miss takes a version that moved between one
// read and its write, or a refused read, so five in a row are not expected;
// the bound is there so that no run of misses can hold a hook in the loop.
const CHANGE_TRIES = 5
// why the handoff cost leaves a record out, as metrics says it.
const UNFINISHED_WHY = 'a recovery is whole at the first edit or commit'
// the prices, in the plugin's store for every project, and the page they
// come from, as markdown.
const PRICES = 'prices'
const PRICING_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md'
const DAY = 86_400_000
// the page is fetched again after 30 days with no new model; a fetch that
// failed, or one for a model the page lacked, waits a day before the next.
const REFRESH_AFTER = 30 * DAY
// a fetch of the page that has not answered in 15 s has failed: nothing
// else bounds the wait, and /auto-handoff metrics refresh waits on it.
const FETCH_LIMIT = 15_000
// the page and its table, far past the real ones: a row of the table the
// snapshot was read from is at most 240 characters, and the table has 24
// rows. past these the page is refused: a long row costs no pattern time,
// and the prices a page adds to the plugin's store, shared by every
// project, stay bounded.
const PAGE_LIMIT = 1_000_000
const TABLE_LINE_LIMIT = 2_000
const ROWS_LIMIT = 200
// models a refresh carries that neither the page nor the snapshot lists,
// the most recently read first: retired models a record may still name.
const CARRY_LIMIT = 50
// a refresh that moves a price ratio (against the input price) of a model
// the prices have more than this either way is refused, and the prices
// stay: the bounds below allow a cache read anywhere from 0.001 to 0.5,
// while across the snapshot's models that ratio differs 4 times at most and
// the others not at all. a real move that large waits for a new snapshot.
const RATIO_DRIFT = 2.5

// what a cache read counts against a subscription's usage limits: 0.014 of
// an input token on Opus 5.5, where its list price is 0.05 (measured on
// 2026-10-17 by fitting a subscription's five-hour usage meter to the token
// counts of its sessions; 90% interval 0.009 to 0.019). no page gives it.
// other models' cache reads scale by the same share of their list price.
const PLAN_READ = 0.014
const PLAN_READ_LIST = 0.05
const PLAN_READ_DATE = '2026-10-17'
// the list prices the mod ships, read from the pricing page on 2026-12-21;
// the first refresh replaces them. US dollars per million tokens.
const SNAPSHOT_AT = Date.UTC(2026, 11, 21)
export const SNAPSHOT: Readonly<Record<string, ModelPrice>> = {
  'claude-fable-5-2': { input: 8, write5m: 10, write1h: 16, read: 0.2, output: 40 },
  'claude-mythos-5-2': { input: 8, write5m: 10, write1h: 16, read: 0.2, output: 40 },
  'claude-fable-5-1': { input: 10, write5m: 12.5, write1h: 20, read: 0.25, output: 50 },
  'claude-mythos-5-1': { input: 10, write5m: 12.5, write1h: 20, read: 0.25, output: 50 },
  'claude-fable-5': { input: 10, write5m: 12.5, write1h: 20, read: 1, output: 50 },
  'claude-mythos-5': { input: 10, write5m: 12.5, write1h: 20, read: 1, output: 50 },
  'claude-opus-5-6': { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
  'claude-opus-5-5': { input: 4, write5m: 5, write1h: 8, read: 0.2, output: 20 },
  'claude-opus-5': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-8': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-7': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-6': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-5': { input: 5, write5m: 6.25, write1h: 10, read: 0.5, output: 25 },
  'claude-opus-4-1': { input: 15, write5m: 18.75, write1h: 30, read: 1.5, output: 75 },
  'claude-opus-4': { input: 15, write5m: 18.75, write1h: 30, read: 1.5, output: 75 },
  'claude-sonnet-5-6': { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
  'claude-sonnet-5-5': { input: 2, write5m: 2.5, write1h: 4, read: 0.1, output: 10 },
  'claude-sonnet-5': { input: 2, write5m: 2.5, write1h: 4, read: 0.2, output: 10 },
  'claude-sonnet-4-6': { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
  'claude-sonnet-4-5': { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
  'claude-sonnet-4': { input: 3, write5m: 3.75, write1h: 6, read: 0.3, output: 15 },
  'claude-haiku-5-5': { input: 0.1, write5m: 0.125, write1h: 0.2, read: 0.01, output: 0.5 },
  'claude-haiku-4-5': { input: 1, write5m: 1.25, write1h: 2, read: 0.1, output: 5 },
}
// the pricing table's price columns, as its header names them.
const PRICE_COLUMNS: readonly (readonly [keyof ModelPrice, string])[] = [
  ['input', 'base input tokens'],
  ['write5m', '5m cache writes'],
  ['write1h', '1h cache writes'],
  ['read', 'cache hits and refreshes'],
  ['output', 'output tokens'],
]
// each price against the model's base input price stays in these bounds, or
// the page is not read as prices: a misread cell fails loudly.
const RATIOS: readonly (readonly [keyof ModelPrice, string, number, number])[] = [
  ['write5m', 'a 5-minute cache write', 1, 2],
  ['write1h', 'a 1-hour cache write', 1, 4],
  ['read', 'a cache read', 0.001, 0.5],
  ['output', 'output', 1, 10],
]

// the models the prices have, as this load of the module last read or
// stored them; null until read. a request on a model outside them fetches
// the page, once fetchForModel has read them again. a refresh this load
// makes sets them from the book it stored, which can drop a carried model
// past the 50 it keeps. another session's refresh shows here at the next
// fetchForModel or reload; until then a model it dropped still counts as
// priced here, so no request fetches for it. the figure and the metrics read
// the stored book, which lacks it, and hold as for any model the prices
// lack. that costs nothing: the page lacks that model, so a fetch would not
// bring it back.
let knownModels: Set<string> | null = null

// when a refresh that failed last tried, when the store would not keep the
// try (a store at its size limit refuses it): the next start still waits
// the day. a reload of the module forgets it, which costs one fetch.
let lastTried: number | null = null

function calibrationKey(root: string): string {
  return `calibration:${root}`
}

function isAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

// token counts by model as stored; null when the value is not one.
function asSpend(value: unknown): Spend | null {
  if (typeof value !== 'object' || value === null) return null
  const spend: Spend = {}
  for (const [model, held] of Object.entries(value as Record<string, unknown>)) {
    const counts = (typeof held === 'object' && held !== null ? held : {}) as Record<string, unknown>
    if (!isAmount(counts.input) || !isAmount(counts.output) || !isAmount(counts.read) || !isAmount(counts.write)) return null
    spend[model] = { input: counts.input, output: counts.output, read: counts.read, write: counts.write }
  }
  return spend
}

// a handoff's record as stored; null when it does not read as one. an idle
// or an operator's mark, or the mark of an unfinished recovery, that is no
// flag is none, so the handoff counts as any other.
function asRecord(value: unknown): HandoffRecord | null {
  if (typeof value !== 'object' || value === null) return null
  const held = value as Record<string, unknown>
  if (!isAmount(held.at) || !isAmount(held.figure) || !isAmount(held.landing) || !isAmount(held.requests)) return null
  if (typeof held.shape !== 'string' || !SHAPES.has(held.shape)) return null
  const spend = asSpend(held.spend)
  const prep = asSpend(held.prep)
  const summary = asSpend(held.summary)
  const recovery = held.recovery === null ? null : asSpend(held.recovery)
  if (spend === null || prep === null || summary === null || (recovery === null && held.recovery !== null)) return null
  return {
    at: held.at,
    shape: held.shape as HandoffShape,
    figure: held.figure,
    landing: held.landing,
    requests: held.requests,
    spend,
    growth: isAmount(held.growth) ? held.growth : null,
    prep,
    summary,
    floor: isAmount(held.floor) ? held.floor : null,
    recovery,
    ...(held.isIdle === true ? { isIdle: true } : {}),
    ...(held.isOperators === true ? { isOperators: true } : {}),
    ...(held.isPartial === true ? { isPartial: true } : {}),
  }
}

// the calibration as stored; empty when the value is not one. a record that
// does not read is left out.
function asCalibration(value: unknown): Calibration {
  const held = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  return {
    records: Array.isArray(held.records) ? held.records.flatMap(one => asRecord(one) ?? []) : [],
    figure: isTarget(held.figure) ? held.figure : null,
    changedAt: isAmount(held.changedAt) ? held.changedAt : null,
    ...(typeof held.isPlan === 'boolean' ? { isPlan: held.isPlan } : {}),
  }
}

// the project's calibration; empty when the store holds none, or none
// that reads.
export async function readCalibration($: EngineInterface, root: string): Promise<Calibration> {
  let value: unknown
  try {
    value = await $.store.get(calibrationKey(root))
  } catch {
    value = undefined
  }
  return asCalibration(value)
}

// whether a read that asked for the version got one. a Claude Code whose
// store has no versions answers the bare value instead: a calibration, which
// always holds its records and never a version, or nothing.
function isVersionedRead(answer: unknown): answer is StoreRead {
  if (typeof answer !== 'object' || answer === null) return false
  const held = answer as Record<string, unknown>
  return typeof held.version === 'number' && !('records' in held)
}

// one change of the project's calibration; every write of its key is made
// here. two sessions of a project can change it at the same moment, and a
// write of the whole value would then undo the other's. so the value is read
// with its version and written only while that version stands; on a miss it
// is read and changed again, at once. a refused read is a miss too: a read
// with the version may write, so it can fail where a plain read does not,
// while another session holds the store. `change` may run several times, so
// it only works the new value out.
// after the last miss, and where the store gives no versions, the change is
// written whatever the store holds by then: the last write wins. where the
// plain read after the last miss fails too, nothing is written: a change of
// an empty calibration would drop every record the store holds. that error,
// and one of the write, is the caller's to handle.
export async function changeCalibration($: EngineInterface, root: string, change: (now: Calibration) => Calibration) {
  const key = calibrationKey(root)
  for (let tries = 0; tries < CHANGE_TRIES; tries++) {
    let held: unknown
    try {
      held = await $.store.get(key, { isVersioned: true })
    } catch {
      continue
    }
    if (!isVersionedRead(held)) {
      // no versions: what came back is the value itself.
      await $.store.set(key, change(asCalibration(held)))
      return
    }
    const { isSet } = await $.store.set(key, change(asCalibration(held.value)), { ifVersion: held.version })
    if (isSet) return
  }
  await $.store.set(key, change(asCalibration(await $.store.get(key))))
}

// the first request after a handoff: the floor and the recovery so far go
// in its record (gone from the store if 20 newer records came since), and
// the figure is worked out again. it moves in the store, for the contexts
// that start from now; this one keeps its line. the store keeps it past
// this window's ceiling: the project's sessions may run on models with
// larger windows, and each clips it to its own where it is used. the time
// it changed is kept only in auto, where it is the figure in force, and only
// when the figure on this window moved: a calculation that moves the stored
// figure past this window's ceiling changes nothing the line here gives.
// `isWhole`: that request edited, so the recovery ends with it. otherwise the
// record says it is not whole until the first edit (recovered): for good when
// the process ends first, or the context never edits.
export async function measuredFloor($: EngineInterface, after: number, size: number, first: Spend, isWhole: boolean) {
  const root = await projectRoot($)
  const mark = isWhole ? {} : { isPartial: true }
  const { context, rateLimits } = await usageNow($)
  const isPlan = isSubscription(rateLimits)
  const book = await readBook($)
  const isAuto = (await loadSetting($, root)).target === undefined
  const at = await $.clock.now()
  await changeCalibration($, root, now => {
    const records = now.records.map(one => (one.at === after ? { ...one, floor: size, recovery: first, ...mark } : one))
    const result = calibrate(records, book, isPlan, context.window)
    const figure = 'kept' in result ? result.kept : now.figure
    const isMoved = 'kept' in result && (now.figure === null || result.figure !== Math.min(now.figure, result.upper))
    const changedAt = isMoved && isAuto ? at : now.changedAt
    return { records, figure, changedAt, isPlan }
  })
}

// the first edit after a handoff: the recovery is whole, and the record's
// mark that it was not comes off.
export async function recovered($: EngineInterface, after: number, recovery: Spend) {
  await changeCalibration($, await projectRoot($), now => {
    const records = now.records.map(one => {
      if (one.at !== after) return one
      const { isPartial, ...rest } = one
      return { ...rest, recovery }
    })
    return { ...now, records }
  })
}

// -- the prices --

function asPrice(value: unknown): ModelPrice | null {
  const held = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const { input, write5m, write1h, read, output } = held
  for (const one of [input, write5m, write1h, read, output]) if (!isAmount(one) || one <= 0) return null
  return { input: input as number, write5m: write5m as number, write1h: write1h as number, read: read as number, output: output as number }
}

// the prices in the store; the snapshot when it holds none that read.
async function readBook($: EngineInterface): Promise<PriceBook> {
  let value: unknown
  try {
    value = await $.store.get(PRICES)
  } catch {
    value = undefined
  }
  const held = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const models: Record<string, ModelPrice> = {}
  for (const [model, price] of Object.entries((typeof held.models === 'object' && held.models !== null ? held.models : {}) as object)) {
    const read = asPrice(price)
    if (read !== null) models[model] = read
  }
  if (!isAmount(held.at) || Object.keys(models).length === 0) {
    return { models: { ...SNAPSHOT }, at: SNAPSHOT_AT, source: 'snapshot', tried: null, failure: null, missing: {}, carried: {} }
  }
  const failure = (typeof held.failure === 'object' && held.failure !== null ? held.failure : {}) as Record<string, unknown>
  const missing = (typeof held.missing === 'object' && held.missing !== null ? held.missing : {}) as Record<string, unknown>
  const carried: Record<string, PriceSource> = {}
  for (const [model, from] of Object.entries((typeof held.carried === 'object' && held.carried !== null ? held.carried : {}) as object)) {
    const read = asSource(from)
    if (read !== null && model in models) carried[model] = read
  }
  const source = held.source === 'page' ? 'page' : 'snapshot'
  // a failed fetch, or a try for a model, stores a copy of the snapshot. a
  // copy of an older one gives way to the one this version ships, so an
  // update brings its prices where the page cannot be read; its tries and
  // its failure stay.
  const isOutdated = source === 'snapshot' && held.at < SNAPSHOT_AT
  return {
    models: isOutdated ? { ...SNAPSHOT } : models,
    at: isOutdated ? SNAPSHOT_AT : held.at,
    source,
    tried: isAmount(held.tried) ? held.tried : null,
    // a reason kept before the mod quoted page text clean (quoted) loses its control characters here, and its length past REASON_MAX.
    failure: isAmount(failure.at) && typeof failure.why === 'string' ? { at: failure.at, why: storedReason(failure.why) } : null,
    missing: Object.fromEntries(Object.entries(missing).filter((entry): entry is [string, number] => isAmount(entry[1]))),
    carried,
  }
}

function asSource(value: unknown): PriceSource | null {
  const held = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  if (!isAmount(held.at) || (held.source !== 'page' && held.source !== 'snapshot')) return null
  return { source: held.source, at: held.at }
}

// the page's prices, and for each model it no longer lists the price the
// last stored book had, else the snapshot's: a retired model that records or
// a session still name keeps its price. each kept price names where it came
// from, for metrics. every snapshot model is kept; of the others, the 50
// most recently read (ties by name), so a page cannot grow the store for
// good.
function withDropped(page: Record<string, ModelPrice>, before: PriceBook): Pick<PriceBook, 'models' | 'carried'> {
  const models: Record<string, ModelPrice> = { ...page }
  const carried: Record<string, PriceSource> = {}
  const stored = (model: string): PriceSource => before.carried[model] ?? { source: before.source, at: before.at }
  for (const [model, price] of Object.entries(SNAPSHOT)) {
    if (model in models) continue
    const kept = before.models[model]
    models[model] = kept ?? price
    carried[model] = kept === undefined ? { source: 'snapshot', at: SNAPSHOT_AT } : stored(model)
  }
  const others = Object.keys(before.models)
    .filter(model => !(model in models))
    .sort((x, y) => stored(y).at - stored(x).at || (x < y ? -1 : x > y ? 1 : 0))
  for (const model of others.slice(0, CARRY_LIMIT)) {
    models[model] = before.models[model] as ModelPrice
    carried[model] = stored(model)
  }
  return { models, carried }
}

// line separators that end JavaScript's `.`: no pattern match ran past one.
function lastSeparator(text: string): number {
  return Math.max(text.lastIndexOf('\r'), text.lastIndexOf(String.fromCharCode(0x2028)), text.lastIndexOf(String.fromCharCode(0x2029)))
}

// a row's name: the cell up to the first "(" that no line separator
// follows, less the white space before it, as /\s*\(.*$/ cut it, in linear
// time.
function rowName(cell: string): string {
  const open = cell.indexOf('(', lastSeparator(cell) + 1)
  return open < 0 ? cell : cell.slice(0, open).trimEnd()
}

// a cell less each <sup>…</sup> with no line separator inside, as
// /<sup>.*?<\/sup>/g removed them, in linear time.
function withoutMarks(cell: string): string {
  let out = ''
  let from = 0
  for (;;) {
    const open = cell.indexOf('<sup>', from)
    const close = open < 0 ? -1 : cell.indexOf('</sup>', open + 5)
    if (close < 0) break
    const stop = lastSeparator(cell.slice(open + 5, close))
    if (stop >= 0) {
      // no mark: the search goes on past the separator, which no mark spans.
      out += cell.slice(from, open + 6 + stop)
      from = open + 6 + stop
      continue
    }
    out += cell.slice(from, open)
    from = close + 6
  }
  return out + cell.slice(from)
}

function tableCells(line: string): string[] | null {
  const row = line.trim()
  if (!row.startsWith('|')) return null
  return row
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())
}

// the pricing page's model table, read strictly: the header names the
// model and the five price columns, each row names a Claude model and parses
// to five positive prices per million tokens, and each price sits in a sane
// range against the base input price. a model with two rows (a price that
// changes with the prompt's size) takes the first: the ratios are the same.
// anything else fails the whole read, with why: a model reading the numbers
// could misread one digit unseen. a page, a row or a table far past the
// real one's size fails too, and why quotes the page's text short and
// clean (quoted).
export function parsePrices(text: string): { models: Record<string, ModelPrice> } | { why: string } {
  if (text.length > PAGE_LIMIT) return { why: `the pricing page is ${text.length} characters, over ${PAGE_LIMIT}` }
  const lines = text.split('\n')
  let at = -1
  let header: string[] = []
  for (const [i, line] of lines.entries()) {
    const cells = tableCells(line)
    const names = cells?.map(cell => cell.toLowerCase()) ?? []
    if (cells !== null && names[0] === 'model' && PRICE_COLUMNS.every(([, column]) => names.includes(column))) {
      at = i
      header = cells
      break
    }
  }
  if (at < 0) return { why: 'no table with the model and its five price columns' }
  const rule = tableCells(lines[at + 1] ?? '')
  if (rule === null || !rule.every(cell => /^:?-+:?$/.test(cell))) return { why: 'the price table has no rule under its header' }
  const index = new Map(header.map((cell, i) => [cell.toLowerCase(), i]))
  const models: Record<string, ModelPrice> = {}
  let rows = 0
  for (const line of lines.slice(at + 2)) {
    const cells = tableCells(line)
    if (cells === null) break
    if (line.length > TABLE_LINE_LIMIT) return { why: `a row of the price table is ${line.length} characters, over ${TABLE_LINE_LIMIT}` }
    rows += 1
    if (rows > ROWS_LIMIT) return { why: `the price table has more than ${ROWS_LIMIT} model rows` }
    const name = rowName(cells[0] ?? '')
    if (cells.length !== header.length) return { why: `"${quoted(name)}" has ${cells.length} cells, not ${header.length}` }
    const found = /^claude ([a-z]{1,32}) (\d{1,3}(?:\.\d{1,3})?)$/i.exec(name)
    if (found === null) return { why: `"${quoted(name)}" names no model the mod can read` }
    const price: ModelPrice = { input: 0, write5m: 0, write1h: 0, read: 0, output: 0 }
    for (const [key, column] of PRICE_COLUMNS) {
      const where = index.get(column) ?? 0
      const cell = cells[where] ?? ''
      const amount = /^\$(\d+(?:\.\d+)?) \/ MTok$/.exec(withoutMarks(cell).trim())
      price[key] = amount === null ? 0 : Number(amount[1])
      // a number too long to count is Infinity, and no price.
      if (!(Number.isFinite(price[key]) && price[key] > 0)) {
        return { why: `"${quoted(name)}" has no price under "${quoted(header[where] ?? column)}": "${quoted(cell)}"` }
      }
    }
    for (const [key, what, low, high] of RATIOS) {
      const ratio = price[key] / price.input
      // a ratio that is no number (Infinity over Infinity) is out of range too.
      if (!(ratio >= low && ratio <= high)) return { why: `"${quoted(name)}" prices ${what} at ${Number(ratio.toFixed(3))} of an input token, out of range` }
    }
    const model = `claude-${(found[1] ?? '').toLowerCase()}-${(found[2] ?? '').replace('.', '-')}`
    if (!(model in models)) models[model] = price
  }
  if (Object.keys(models).length === 0) return { why: 'no model rows under its price columns' }
  return { models }
}

// fetches the pricing page and reads it. on any failure the last good
// prices stay, the store keeps why for metrics, and the transcript says so
// once, until a refresh works again.
async function refreshPrices($: EngineInterface): Promise<{ book: PriceBook } | { book: PriceBook; why: string }> {
  const now = await $.clock.now()
  let why: string
  try {
    const page = await fetchPage($)
    const parsed = page.ok ? parsePrices(page.text) : null
    if (parsed !== null && 'models' in parsed) {
      // the models' try times stay: a model the page still lacks waits its day.
      const before = await readBook($)
      const moved = movedRatio(parsed.models, before)
      if (moved === null) {
        const book: PriceBook = { ...withDropped(parsed.models, before), at: now, source: 'page', tried: now, failure: null, missing: before.missing }
        await $.store.set(PRICES, book)
        knownModels = new Set(Object.keys(book.models))
        return { book }
      }
      why = moved
    } else why = parsed === null ? `the pricing page answered HTTP ${page.status}` : `the pricing page did not parse: ${parsed.why}`
  } catch (error) {
    why = error instanceof PageTimeout ? error.message : `the pricing page could not be fetched: ${reason(error)}`
  }
  const before = await readBook($)
  const book: PriceBook = { ...before, tried: now, failure: { at: now, why } }
  try {
    await $.store.set(PRICES, book)
  } catch (error) {
    lastTried = now
    throw error
  }
  if (before.failure === null) log($, `could not refresh the model prices: ${why}. /auto-handoff ${METRICS_WORD} says which prices the mod keeps.`)
  return { book, why }
}

class PageTimeout extends Error {}

// the pricing page, or a PageTimeout once it has not answered in 15 s.
async function fetchPage($: EngineInterface) {
  let cancel = () => {}
  const late = new Promise<never>((_resolve, reject) => {
    const timer = $.clock.after(FETCH_LIMIT, () => reject(new PageTimeout(`the pricing page did not answer within ${FETCH_LIMIT / 1000} s`)))
    cancel = () => timer.cancel()
  })
  try {
    return await Promise.race([$.http.fetch(PRICING_URL), late])
  } finally {
    cancel()
  }
}

// why a page is refused that moves a price ratio of a model the prices have
// more than RATIO_DRIFT times either way; null when it moves none so far.
function movedRatio(page: Record<string, ModelPrice>, before: PriceBook): string | null {
  for (const [model, price] of Object.entries(page)) {
    const was = before.models[model]
    if (was === undefined) continue
    for (const [key, what] of RATIOS) {
      const then = was[key] / was.input
      const now = price[key] / price.input
      if (now > then * RATIO_DRIFT || then > now * RATIO_DRIFT) {
        return (
          `the pricing page moves ${model}'s ${what.replace(/^a /, '')} from ${Number(then.toFixed(3))} to ${Number(now.toFixed(3))} ` +
          `of an input token, more than ${RATIO_DRIFT} times`
        )
      }
    }
  }
  return null
}

// at a session's start: the prices are fetched again after 30 days with no
// new model, and a failed try waits a day, though the store would not keep
// its time (lastTried).
export async function refreshIfDue($: EngineInterface) {
  const book = await readBook($)
  const now = await $.clock.now()
  if (now - book.at < REFRESH_AFTER) return
  if (book.tried !== null && now - book.tried < DAY) return
  if (lastTried !== null && now - lastTried < DAY) return
  await refreshPrices($)
}

export async function hasPrice($: EngineInterface, model: string): Promise<boolean> {
  if (knownModels === null) knownModels = new Set(Object.keys((await readBook($)).models))
  return knownModels.has(model)
}

// a request on a model the prices lack fetches the page, once a day at most
// for that model; the page may not list it yet.
export async function fetchForModel($: EngineInterface, model: string) {
  const book = await readBook($)
  knownModels = new Set(Object.keys(book.models))
  if (knownModels.has(model)) return
  const now = await $.clock.now()
  const last = book.missing[model]
  if (last !== undefined && now - last < DAY) return
  await $.store.set(PRICES, { ...book, missing: { ...book.missing, [model]: now } })
  const fetched = await refreshPrices($)
  // the prices still lack the model, whether the page read or the fetch
  // failed: the next try waits a day too. the time is written again because
  // another session's refresh, one that read the prices before this try
  // was written, may have dropped it while this fetch was out.
  if (!(model in fetched.book.models)) {
    await $.store.set(PRICES, { ...fetched.book, missing: { ...fetched.book.missing, [model]: now } })
  }
}

// a subscription reports its rate-limit windows; an API key reports none,
// and a gateway's spend limit is no subscription.
function isSubscription(limits: readonly SessionRateLimit[]): boolean {
  return limits.some(limit => limit.kind !== 'spend_limit')
}

type Weights = { output: number; write: number; read: number }

// a model's weights against one of its input tokens. a request's usage does
// not split its cache writes by lifetime, so a write counts at the lifetime
// Claude Code asks for in the main conversation: an hour on a subscription,
// five minutes on an API key or a cloud provider
// (code.claude.com/docs/en/prompt-caching, "Which TTL each request gets").
// two cases are not seen: a plan that runs on usage credits, which gets five
// minutes, and a lifetime the user set (promptCacheTtl). on a subscription a
// cache read counts at the plan's weight.
function weightsOf(price: ModelPrice, isPlan: boolean): Weights {
  return {
    output: price.output / price.input,
    write: (isPlan ? price.write1h : price.write5m) / price.input,
    read: (price.read / price.input) * (isPlan ? PLAN_READ / PLAN_READ_LIST : 1),
  }
}

// -- the cost model --

type CostModel = { a: number; b: number; floor: number; cost: number; growth: number }

// what a request costs, on average over a context that lands at `landing`.
function costAt(model: CostModel, landing: number): number {
  return model.a + (model.b * (model.floor + landing)) / 2 + (model.cost * model.growth) / (landing - model.floor)
}

function cheapest(model: CostModel): number {
  return model.floor + Math.sqrt((2 * model.cost * model.growth) / model.b)
}

// the smallest landing whose cost is within `x` of the cheapest: the smaller
// root of b/2·u² − k·u + cost·growth = 0, u being the landing less the floor
// and k the cheapest cost times (1 + x), less a and b·floor.
function leftEdge(model: CostModel, x: number): number {
  const best = model.a + model.b * model.floor + Math.sqrt(2 * model.b * model.cost * model.growth)
  const k = (1 + x) * best - model.a - model.b * model.floor
  return model.floor + (k - Math.sqrt(k * k - 2 * model.b * model.cost * model.growth)) / model.b
}

function median(values: number[]): number | null {
  const sorted = [...values].sort((x, y) => x - y)
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  const high = sorted[middle] as number
  return sorted.length % 2 === 1 ? high : ((sorted[middle - 1] as number) + high) / 2
}

type Calibrated = {
  model: CostModel
  // how many records' unfinished recoveries the handoff cost leaves out.
  unfinished: number
  best: number
  edge: number
  // the figure on this window: `kept` held to its ceiling.
  figure: number
  // the figure the store keeps, held to the floor limit alone: the ceiling
  // is the window's, applied where the figure is used.
  kept: number
  lower: number
  upper: number
  window: number
  shapes: { shape: HandoffShape; count: number; floor: number; best: number }[]
}

// the figure from the last 20 records, or why there is none: too few
// records, or inputs that give no cheapest point. per shape, the floor of
// its latest handoff and the median of what its handoffs with a whole
// recovery cost (of the unfinished ones where it has none), the two
// mixed by how often the project uses each; growth and the base cost per
// request as medians; the carrying price from the tokens of context the
// records read. the figure is the 2% edge, rounded to 1K, then held to the
// limits: never under the latest floor plus 100K (so never under 100K
// either), never past the ceiling. on a small
// window the floor limit can be past the ceiling: the ceiling wins. the
// store keeps the figure before the ceiling (`kept`), which is the window's.
export function calibrate(
  records: HandoffRecord[],
  book: PriceBook,
  isPlan: boolean,
  window: number,
): { short: number } | { held: string } | Calibrated {
  const last = records.slice(-CALIBRATE_LAST)
  if (last.length < CALIBRATE_AFTER) return { short: last.length }
  const spends = last.flatMap(one => [one.spend, one.prep, one.summary, one.recovery ?? {}])
  const lacking = spends.flatMap(spend => Object.keys(spend)).find(model => book.models[model] === undefined)
  if (lacking !== undefined) return { held: `the prices have no model ${lacking}` }
  const weights = (model: string) => weightsOf(book.models[model] as ModelPrice, isPlan)
  const priced = (spend: Spend) =>
    Object.entries(spend).reduce((sum, [model, c]) => {
      const w = weights(model)
      return sum + c.input + w.output * c.output + w.write * c.write + w.read * c.read
    }, 0)
  const read = (spend: Spend) => Object.entries(spend).reduce((sum, [model, c]) => sum + weights(model).read * (c.input + c.read + c.write), 0)
  const size = (spend: Spend) => Object.values(spend).reduce((sum, c) => sum + c.input + c.read + c.write, 0)
  const shapes: { shape: HandoffShape; count: number; floor: number; cost: number; left: number }[] = []
  for (const shape of ['compact', 'clear'] as const) {
    const ofShape = last.filter(one => one.shape === shape)
    const latest = ofShape.filter(one => one.floor !== null).at(-1)
    const costs = ofShape.flatMap(one =>
      one.recovery === null ? [] : [{ isPartial: one.isPartial, tokens: priced(one.prep) + priced(one.summary) + priced(one.recovery) }],
    )
    // a recovery that never became whole is only a part of what one costs:
    // the unfinished are taken only where the shape has no whole one, so that
    // it stays in the mix.
    const whole = costs.filter(one => !one.isPartial)
    const used = whole.length > 0 ? whole : costs
    const cost = median(used.map(one => one.tokens))
    if (latest?.floor != null && cost !== null) shapes.push({ shape, count: ofShape.length, floor: latest.floor, cost, left: costs.length - used.length })
  }
  if (shapes.length === 0) return { held: "no handoff's next context has run its first request yet" }
  const count = shapes.reduce((sum, one) => sum + one.count, 0)
  const growth = median(last.flatMap(one => (one.growth === null ? [] : [one.growth])))
  if (growth === null) return { held: 'no recorded context had two requests to measure its growth from' }
  const counted = last.filter(one => one.requests > 0 && size(one.spend) > 0)
  const a = median(counted.map(one => (priced(one.spend) - read(one.spend)) / one.requests))
  const model: CostModel = {
    a: a ?? 0,
    b: counted.reduce((sum, one) => sum + read(one.spend), 0) / counted.reduce((sum, one) => sum + size(one.spend), 0),
    floor: shapes.reduce((sum, one) => sum + one.count * one.floor, 0) / count,
    cost: shapes.reduce((sum, one) => sum + one.count * one.cost, 0) / count,
    growth,
  }
  // with no context that read a token, a and b have nothing to count from:
  // b is no number, so the edge is none. otherwise b is above 0, as every
  // price is. a handoff that cost nothing, or no growth, puts the edge at the
  // floor itself; a damaged store's growth can make the edge no number.
  const edge = leftEdge(model, TOLERANCE)
  if (!(model.cost > 0) || !(growth > 0) || !Number.isFinite(edge)) return { held: 'the records give no cheapest point' }
  const lower = (last.filter(one => one.floor !== null).at(-1)?.floor ?? 0) + FLOOR_MARGIN
  const upper = ceilingTokens(window)
  const kept = Math.max(lower, Math.round(edge / 1000) * 1000)
  return {
    model,
    unfinished: shapes.reduce((sum, one) => sum + one.left, 0),
    best: cheapest(model),
    edge,
    figure: Math.min(upper, kept),
    kept,
    lower,
    upper,
    window,
    shapes: shapes.map(one => ({ shape: one.shape, count: one.count, floor: one.floor, best: cheapest({ ...model, floor: one.floor, cost: one.cost }) })),
  }
}

// -- /auto-handoff metrics: the refresh's answer and the text --

export async function refreshAnswer($: EngineInterface): Promise<string> {
  let fetched: Awaited<ReturnType<typeof refreshPrices>>
  try {
    fetched = await refreshPrices($)
  } catch (error) {
    // the plugin's store would not keep what the refresh found, or why it
    // failed: the store still holds the prices the mod had.
    return `Could not refresh the model prices: the plugin's store could not keep them: ${reason(error)}. The mod keeps its prices: ${pricesSource(await readBook($))}.`
  }
  if ('why' in fetched) return `Could not refresh the model prices: ${fetched.why}. The mod keeps its prices: ${pricesSource(fetched.book)}.`
  const read = Object.keys(fetched.book.models).filter(model => fetched.book.carried[model] === undefined)
  return `Refreshed the model prices from Anthropic's pricing page: ${read.length} models, read ${day(fetched.book.at)}.`
}

// a date as "2026-12-21", in UTC.
function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function pricesSource(from: PriceSource): string {
  return from.source === 'snapshot'
    ? `list prices from the snapshot the mod ships, dated ${day(from.at)}`
    : `list prices from Anthropic's pricing page, read ${day(from.at)}`
}

// tokens for the metrics: millions, thousands, or thousands with two decimals.
export function amount(tokens: number): string {
  if (Math.abs(tokens) >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`
  if (Math.abs(tokens) >= 10_000) return kilo(tokens)
  return `${(tokens / 1000).toFixed(2)}K`
}

export function weight(value: number): string {
  return String(Number(value.toFixed(4)))
}

export async function metricsText($: EngineInterface): Promise<string> {
  const root = await projectRoot($)
  const setting = await readSetting($)
  const now = await readCalibration($, root)
  const book = await readBook($)
  const { context, rateLimits } = await usageNow($)
  // with no reading yet, the account the last calculation saw.
  const isPlan = rateLimits.length > 0 ? isSubscription(rateLimits) : now.isPlan === true
  const last = now.records.slice(-CALIBRATE_LAST)
  const lines = ['Auto-handoff metrics for this project.', `The context target is ${await targetState($, setting)}`]
  const result = calibrate(now.records, book, isPlan, context.window)
  if ('short' in result) {
    lines.push(`Auto engages after ${CALIBRATE_AFTER} handoffs: ${result.short} of ${CALIBRATE_AFTER} so far. Until then the figure stays at ${BOOTSTRAP}.`)
  } else if ('held' in result) lines.push(`Auto holds the figure it has: ${result.held}.`)
  else lines.push(...costTable(result, last))
  const models = [...new Set(last.flatMap(one => [one.spend, one.prep, one.summary, one.recovery ?? {}].flatMap(spend => Object.keys(spend))))].sort()
  if (models.length > 0) {
    lines.push('Weights, per input token of each model:')
    for (const model of models) {
      const price = book.models[model]
      if (price === undefined) {
        lines.push(`${model}: no prices`)
        continue
      }
      const w = weightsOf(price, isPlan)
      const rate = isPlan ? '1-hour' : '5-minute'
      lines.push(`${model}: output ${weight(w.output)}, cache write ${weight(w.write)} (the ${rate} rate), cache read ${weight(w.read)}`)
    }
  }
  // a price a refresh kept for a model the page no longer lists names its own source.
  const kept = models.flatMap(model => {
    const from = book.carried[model]
    return from === undefined ? [] : [`; for ${model}, ${pricesSource(from)}`]
  })
  lines.push(`Prices: ${pricesSource(book)}${kept.join('')}.`)
  lines.push(
    isPlan
      ? `This account is on a subscription (it reports rate-limit windows), so a cache read counts ${weight(PLAN_READ / PLAN_READ_LIST)} ` +
          `of its list price: the plan weight, ${PLAN_READ} of an input token on Opus 5.5, measured ${PLAN_READ_DATE}.`
      : 'This account uses an API key (it reports no subscription rate-limit windows), so list prices apply.',
  )
  if (book.failure !== null) lines.push(`The last refresh failed on ${day(book.failure.at)}: ${book.failure.why}.`)
  return lines.join('\n')
}

// the inputs, the table from the floor to the window with the 2% edge and
// the cheapest marked, and the figure auto sets.
function costTable(result: Calibrated, last: HandoffRecord[]): string[] {
  const { model } = result
  // where claude's own handoffs landed against the figure in force: a fact
  // that moves nothing. an idle handoff lands where the context stood when
  // the session went idle, and the operator's where the operator chose, so
  // both are left out, each kind with its count.
  const idle = last.filter(one => one.isIdle).length
  const operators = last.filter(one => !one.isIdle && one.isOperators).length
  const own = last.filter(one => !one.isIdle && !one.isOperators)
  const gap = median(own.map(one => one.landing - one.figure)) ?? 0
  const leftOut = [
    ...(idle > 0 ? [`${idle} idle`] : []),
    ...(operators > 0 ? [`${operators} of the operator's`] : []),
  ]
  const landingFact = (own.length === 0
    ? `landing none: none of the ${last.length} handoffs was Claude's own`
    : `landing ${gap >= 0 ? '+' : ''}${kilo(gap)}: the median of how far past the figure in force Claude's own handoffs landed, over ${own.length} of the ${last.length} handoffs`) +
    `${leftOut.length > 0 ? ` (${leftOut.join(' and ')} left out)` : ''}; it does not move the figure`
  const tally = (['compact', 'clear'] as const)
    .map(shape => [shape, last.filter(one => one.shape === shape).length] as const)
    .filter(([, n]) => n > 0)
    .map(([shape, n]) => `${n} ${shape}`)
    .join(', ')
  const best = costAt(model, result.best)
  const row = (landing: number, mark: string) =>
    `${kilo(landing).padStart(8)}` +
    `${`+${(Math.max(0, costAt(model, landing) / best - 1) * 100).toFixed(2)}%`.padStart(9)}` +
    `${String(Math.round((PER_REQUESTS * model.growth) / (landing - model.floor))).padStart(9)}${mark}`
  const rows: [number, string][] = [
    [result.edge, `  <- the ${TOLERANCE * 100}% edge`],
    [result.best, '  <- the cheapest'],
  ]
  for (let landing = (Math.floor(model.floor / TABLE_STEP) + 1) * TABLE_STEP; landing <= result.window; landing += TABLE_STEP) rows.push([landing, ''])
  const rounded = Math.round(result.edge / 1000) * 1000
  return [
    `Handoffs recorded: ${last.length} (${tally}); the figure uses the last ${CALIBRATE_LAST}.`,
    'Inputs (sizes in tokens; costs in weighted tokens, at the weights below):',
    `floor ${kilo(model.floor)}: the latest floor of each shape, mixed by count (${result.shapes.map(one => `${one.shape} ${kilo(one.floor)}`).join(', ')})`,
    `handoff cost ${amount(model.cost)}: the median of prep, summary and recovery, mixed by count` +
      `${result.unfinished > 0 ? `, leaving out ${result.unfinished} unfinished: ${UNFINISHED_WHY}` : ''}`,
    `growth ${amount(model.growth)} tokens per request: the median`,
    `carrying price ${model.b.toFixed(3)}: what reading one token of context costs, per request`,
    `base cost ${amount(model.a)} per request: the median of what a request costs besides reading its context`,
    'Cost per request by where a handoff lands, against the cheapest:',
    `${'lands'.padStart(8)}${'cost'.padStart(9)} handoffs per 10,000 requests`,
    ...rows.sort((x, y) => x[0] - y[0]).map(([landing, mark]) => row(landing, mark)),
    result.figure > rounded
      ? `The ${TOLERANCE * 100}% edge comes to ${kilo(result.edge)}, under the latest floor plus ${kilo(FLOOR_MARGIN)} ` +
        `(${kilo(result.lower)})` +
        // a floor limit past the ceiling: the ceiling sets the figure.
        `${result.figure < result.lower ? `, which is past the ceiling, ${CEILING_PERCENT}% of the window (${kilo(result.upper)})` : ''}` +
        `, so the figure is ${kilo(result.figure)}.`
      : result.figure < rounded
        ? `The ${TOLERANCE * 100}% edge comes to ${kilo(result.edge)}, past the ceiling, ${CEILING_PERCENT}% of the window ` +
          `(${kilo(result.upper)}), so the figure is ${kilo(result.figure)}.`
        : `Auto sets the figure at the ${TOLERANCE * 100}% edge: ${kilo(result.figure)}.`,
    `Each shape's cheapest landing: ${result.shapes.map(one => `${one.shape} ${kilo(one.best)}`).join(', ')}.`,
    landingFact,
  ]
}
