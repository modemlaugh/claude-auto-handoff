// the size that everything the mod says of the context counts against: the
// size at which Claude Code compacts on its own, where that is smaller than
// the model's window, and the window everywhere else. each text is shown in
// three sessions on a 1M model, all at 268K tokens, which Claude Code reports
// as 27% of the window: at a size of 400K that the mod cannot correct, at
// 400K with auto-compact off, and after a correction that held. of 400K, the
// ceiling is 260K, half is 200K, and 268K is 67%. each text is shown at a
// second size too, 300K, with 201K tokens: the ceiling is 195K, half is 150K,
// and 201K is 67%.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { CONTEXT, FOLDER, OPERATOR, SESSION_ID, arm, begin, command, end, flush, prompt, session, switchLine, use } from './harness'
import type { Options, Seen } from './harness'
import { engineClears } from './clear-shared'
import { CALIBRATION, SEEDED, liveHandoff, liveRecord, seeded, stored } from './calibrate-shared'
import { DEFAULT_400, ENV_400, FULL, SAVED_400, corrections, model, opened, resize, soon, turn } from './auto-compact-shared'

const AT_268: Seen['usage'] = { window: 1_000_000, tokens: 268_000, percent: 27 }

// the environment variable holds the size at 400K, so no command moves it.
async function at400($: Engine, on: On, options: Options = {}): Promise<Seen> {
  const seen = await opened($, on, ENV_400, options)
  await soon($, seen)
  seen.usage = AT_268
  return seen
}

// the same at 300K, with 201K tokens, which are 20% of the window.
async function at300($: Engine, on: On, options: Options = {}): Promise<Seen> {
  const seen = await opened($, on, { raw: 300_000, source: 'env' }, options)
  await soon($, seen)
  seen.usage = { window: 1_000_000, tokens: 201_000, percent: 20 }
  return seen
}

// a size of 400K, and Claude Code does not compact on its own.
async function autoCompactOff($: Engine, on: On, options: Options = {}): Promise<Seen> {
  const seen = await opened($, on, { ...SAVED_400, isOn: false }, options)
  await soon($, seen)
  seen.usage = AT_268
  return seen
}

// the mod found 400K, and set the full window.
async function correctedTo1M($: Engine, on: On, options: Options = {}): Promise<Seen> {
  const seen = await opened($, on, DEFAULT_400, options)
  await soon($, seen)
  expect(corrections(seen)).toEqual([FULL])
  seen.usage = AT_268
  return seen
}

async function gauge($: Engine, seen: Seen): Promise<string> {
  await prompt($, OPERATOR)
  return seen.contexts.at(-1)?.find(text => text.startsWith('[Context gauge]')) ?? ''
}

async function contextTool($: Engine): Promise<string> {
  return String((await $.tool.call({ tool: CONTEXT } as Parameters<Engine['tool']['call']>[0])).result)
}

async function says($: Engine, args: string): Promise<string> {
  return String((await command($, args)).text)
}

// the five recorded handoffs from which the calibration works out 343K where
// no ceiling clips it: four of them landed 100K under their figure.
const CALIBRATED = seeded([...SEEDED, liveRecord(500_000)].map((one, i) => (i < 4 ? { ...one, figure: one.landing + 100_000 } : one)))

// each text: what it says at 400K, at 300K and at the full window, and how a
// session shows it.
type Text = { what: string; small: string; smaller: string; full: string; options?: Options; read: ($: Engine, seen: Seen) => Promise<string> }
const TEXTS: Text[] = [
  {
    what: "the gauge line on a prompt",
    small: '[Context gauge] 67% of the window used (268K of 400K tokens).',
    smaller: '[Context gauge] 67% of the window used (201K of 300K tokens).',
    full: '[Context gauge] 27% of the window used (268K of 1000K tokens).',
    read: gauge,
  },
  {
    what: "the system prompt's line, its figure and its ceiling",
    small: 'Around 200K tokens of context, a clean seam is a good time to hand off. 65% of the window (260K) is the ceiling',
    smaller: 'Around 150K tokens of context, a clean seam is a good time to hand off. 65% of the window (195K) is the ceiling',
    full: 'Around 400K tokens of context, a clean seam is a good time to hand off. 65% of the window (650K) is the ceiling',
    read: async $ => (await switchLine($)) ?? '',
  },
  {
    what: "the system prompt's line once auto-handoff is turned off",
    small: 'Past 65% of the window (260K), tell the operator in plain words that the context has reached the ceiling, so they can type /handoff',
    smaller: 'Past 65% of the window (195K), tell the operator in plain words that the context has reached the ceiling, so they can type /handoff',
    full: 'Past 65% of the window (650K), tell the operator in plain words that the context has reached the ceiling, so they can type /handoff',
    read: async $ => {
      await command($, 'off')
      return (await switchLine($)) ?? ''
    },
  },
  {
    what: "the system prompt's line once it is turned off, under a rule that denies the handoff tool",
    small: 'Past 65% of the window (260K), tell the operator in plain words that the context has reached the ceiling, and that the rule stops every handoff',
    smaller: 'Past 65% of the window (195K), tell the operator in plain words that the context has reached the ceiling, and that the rule stops every handoff',
    full: 'Past 65% of the window (650K), tell the operator in plain words that the context has reached the ceiling, and that the rule stops every handoff',
    options: { check: 'deny' },
    read: async $ => {
      await command($, 'off')
      return (await switchLine($)) ?? ''
    },
  },
  {
    what: 'the context tool',
    small: 'The context is at 268K of 400K tokens (67%). Around 200K, a clean seam is a good time to hand off; 65% (260K) is the ceiling.',
    smaller: 'The context is at 201K of 300K tokens (67%). Around 150K, a clean seam is a good time to hand off; 65% (195K) is the ceiling.',
    full: 'The context is at 268K of 1000K tokens (27%). Around 400K, a clean seam is a good time to hand off; 65% (650K) is the ceiling.',
    read: contextTool,
  },
  {
    what: '/auto-handoff status',
    small: 'The context is at 268K of 400K tokens (67%); around 200K, a clean seam is a good time to hand off, and 65% (260K) is the ceiling.',
    smaller: 'The context is at 201K of 300K tokens (67%); around 150K, a clean seam is a good time to hand off, and 65% (195K) is the ceiling.',
    full: 'The context is at 268K of 1000K tokens (27%); around 400K, a clean seam is a good time to hand off, and 65% (650K) is the ceiling.',
    read: $ => says($, 'status'),
  },
  {
    what: 'the answer to a context target of 300K',
    small: ' In this session the figure is 260K: the ceiling, 65% of the window, caps it.',
    smaller: ' In this session the figure is 195K: the ceiling, 65% of the window, caps it.',
    full: "Auto-handoff's context target for this project is now 300K tokens, ",
    read: async $ => {
      const text = await says($, 'context-target 300K')
      return text.includes(' In this session') ? text.slice(text.indexOf(' In this session')) : text
    },
  },
  {
    what: 'the calibrated context target in the status, which the ceiling clips',
    small: "auto: 400K tokens, or half the window if that is smaller, in this context; from the next handoff on, 260K, calibrated from this project's handoffs.",
    smaller: "auto: 400K tokens, or half the window if that is smaller, in this context; from the next handoff on, 195K, calibrated from this project's handoffs.",
    full: "auto: 400K tokens, or half the window if that is smaller, in this context; from the next handoff on, 343K, calibrated from this project's handoffs.",
    options: { store: CALIBRATED },
    read: async ($, seen) => {
      // the context took up its figure, none, at its first read; the project's
      // next calculation left one of 343K.
      await switchLine($)
      seen.store.set(CALIBRATION, { ...stored(seen), figure: 343_000 })
      return says($, 'status')
    },
  },
  {
    what: 'the metrics, whose figure the ceiling clips',
    small: 'The 2% edge less the gap comes to 343K, past the ceiling, 65% of the window (260K), so the figure is 260K.',
    smaller: 'The 2% edge less the gap comes to 343K, past the ceiling, 65% of the window (195K), so the figure is 195K.',
    full: 'Auto sets the figure at the 2% edge less the gap: 343K.',
    options: { store: CALIBRATED },
    read: $ => says($, 'metrics'),
  },
]

describe('the size the context is counted against', () => {
  for (const { what, small, smaller, full, options, read } of TEXTS) {
    test(`${what}: the smaller size, where Claude Code compacts at one`, async ($, on) => {
      const seen = await at400($, on, options)
      expect(await read($, seen)).toContain(small)
    })

    test(`${what}: a second smaller size, where Claude Code compacts at that one`, async ($, on) => {
      const seen = await at300($, on, options)
      expect(await read($, seen)).toContain(smaller)
    })

    test(`${what}: the window, where auto-compact is off`, async ($, on) => {
      const seen = await autoCompactOff($, on, options)
      const text = await read($, seen)
      expect(text).toContain(full)
      expect(text).not.toContain(small)
    })

    test(`${what}: the window, once a correction held`, async ($, on) => {
      const seen = await correctedTo1M($, on, options)
      const text = await read($, seen)
      expect(text).toContain(full)
      expect(text).not.toContain(small)
    })
  }

  // 67K of 100K is 67%; half is 50K, and the ceiling 65K.
  test('the context tool on a 200K model at a size of 100K: that size', async ($, on) => {
    const seen = await opened($, on, { window: 200_000, raw: 100_000, source: 'env' })
    await soon($, seen)
    seen.usage = { window: 200_000, tokens: 67_000, percent: 34 }
    expect(await contextTool($)).toContain(
      'The context is at 67K of 100K tokens (67%). Around 50K, a clean seam is a good time to hand off; 65% (65K) is the ceiling.',
    )
  })

  // the handoff's own calculation, from its record and four before it, comes
  // to 205K: past 195K, the ceiling of 300K, and under 650K, the window's. the
  // figure before it was 250K, past that ceiling too, so the figure here has
  // not changed, and the status names no time of a change.
  test("a figure that a handoff works out: the smaller size's ceiling clips it, before and after", async ($, on) => {
    // the four ran under a 410K figure: with 400K the edge less the gap would
    // be 195K, the ceiling itself, and nothing would be clipped.
    const records = SEEDED.map(one => ({ ...one, figure: 410_000 }))
    const seen = await opened($, on, { raw: 300_000, source: 'env' }, { store: { [CALIBRATION]: { records, figure: 250_000, changedAt: null } } })
    await soon($, seen)
    await liveHandoff($, seen)
    expect(stored(seen).records).toHaveLength(5)
    const status = await says($, 'status')
    expect(status).toContain("The context target is auto: 195K tokens, calibrated from this project's handoffs.")
    expect(status).not.toContain('It last changed on')
    expect(await says($, 'metrics')).toContain(
      'The 2% edge less the gap comes to 205K, past the ceiling, 65% of the window (195K), so the figure is 195K.',
    )
  })
})

describe('the reminders against the size the context is counted against', () => {
  const REMINDS = "You're at 65% context usage. If it makes sense to, hand off at the next clean seam"
  const LAST_CALL = "You're at 70% context usage: last call. An automatic compaction may come soon"

  // the notes on one tool result each, at these tokens; `percent` is the
  // window's, as Claude Code reports it.
  async function notes($: Engine, seen: Seen, fills: [number, number][]): Promise<string[]> {
    await begin($, 'some work')
    const given = []
    for (const [tokens, percent] of fills) {
      seen.usage = { window: 1_000_000, tokens, percent }
      given.push(await use($))
    }
    return given
  }

  test('at a size of 400K: one at 260K, 65%, and the last call at 280K, 70%', async ($, on) => {
    const seen = await at400($, on)
    const [under, at65, at70, after] = await notes($, seen, [[256_000, 26], [260_000, 26], [280_000, 28], [290_000, 29]])
    expect(under).toBe('')
    expect(at65).toContain(REMINDS)
    expect(at70).toContain(LAST_CALL)
    expect(after).toBe('')
  })

  test('at a size of 300K: one at 195K, 65%, and the last call at 210K, 70%', async ($, on) => {
    const seen = await at300($, on)
    const [under, at65, at70, after] = await notes($, seen, [[192_000, 19], [195_000, 20], [210_000, 21], [220_000, 22]])
    expect(under).toBe('')
    expect(at65).toContain(REMINDS)
    expect(at70).toContain(LAST_CALL)
    expect(after).toBe('')
  })

  for (const [where, opens] of [['auto-compact off', autoCompactOff], ['a correction that held', correctedTo1M]] as const) {
    test(`with ${where}: none at 260K or 280K, one at 650K, 65%, and the last call at 700K, 70%`, async ($, on) => {
      const seen = await opens($, on)
      const [at260, at280, at65, at70] = await notes($, seen, [[260_000, 26], [280_000, 28], [650_000, 65], [700_000, 70]])
      expect(at260).toBe('')
      expect(at280).toBe('')
      expect(at65).toContain(REMINDS)
      expect(at70).toContain(LAST_CALL)
    })
  }
})

describe("the reading's file against the size the context is counted against", () => {
  async function written($: Engine, seen: Seen): Promise<unknown> {
    await end($, await begin($, 'some work'))
    await flush($)
    return JSON.parse(seen.files.get(`${FOLDER}/context-${SESSION_ID}.json`) ?? 'null')
  }

  test('at a size of 400K: that size, and the percent of it', async ($, on) => {
    const seen = await at400($, on)
    expect(await written($, seen)).toMatchObject({ tokens: 268_000, window: 400_000, percent: 67 })
  })

  test('at a size of 300K: that size, and the percent of it', async ($, on) => {
    const seen = await at300($, on)
    expect(await written($, seen)).toMatchObject({ tokens: 201_000, window: 300_000, percent: 67 })
  })

  for (const [where, opens] of [['auto-compact off', autoCompactOff], ['a correction that held', correctedTo1M]] as const) {
    test(`with ${where}: the window, and Claude Code's own percent`, async ($, on) => {
      const seen = await opens($, on)
      expect(await written($, seen)).toMatchObject({ tokens: 268_000, window: 1_000_000, percent: 27 })
    })
  }
})

describe('the percent of a smaller size, and how long that size counts', () => {
  test("the percent is rounded as Claude Code rounds its own: 47,478 of 400,000 is 12%", async ($, on) => {
    const seen = await at400($, on)
    seen.usage = { window: 1_000_000, tokens: 47_478, percent: 5 }
    expect(await gauge($, seen)).toBe('[Context gauge] 12% of the window used (47K of 400K tokens).')
  })

  test('the percent is never over 100', async ($, on) => {
    const seen = await at400($, on)
    seen.usage = { window: 1_000_000, tokens: 430_000, percent: 43 }
    expect(await gauge($, seen)).toBe('[Context gauge] 100% of the window used (430K of 400K tokens).')
  })

  test('on a model with a smaller window than the last size read, the gauge counts against that window', async ($, on) => {
    const seen = await at400($, on)
    expect(await gauge($, seen)).toContain('(268K of 400K tokens)')
    seen.usage = { window: 200_000, tokens: 50_000, percent: 25 }
    expect(await gauge($, seen)).toBe('[Context gauge] 25% of the window used (50K of 200K tokens).')
  })

  test('the size goes from one smaller size to another: from the next moment on, the gauge counts against the new one', async ($, on) => {
    const seen = await at400($, on)
    seen.usage = { window: 1_000_000, tokens: 201_000, percent: 20 }
    expect(await gauge($, seen)).toBe('[Context gauge] 50% of the window used (201K of 400K tokens).')
    resize(seen, { raw: 300_000 })
    await model($, seen)
    await soon($, seen)
    expect(await gauge($, seen)).toBe('[Context gauge] 67% of the window used (201K of 300K tokens).')
    resize(seen, { raw: 500_000 })
    await turn($)
    await soon($, seen)
    expect(await gauge($, seen)).toBe('[Context gauge] 40% of the window used (201K of 500K tokens).')
  })

  test('a /clear keeps the last size read', async ($, on) => {
    const seen = await at400($, on)
    await engineClears($)
    expect(await switchLine($)).toContain('65% of the window (260K) is the ceiling')
  })

  test('a moment with no word from Claude Code on the size keeps the last size read', async ($, on) => {
    const seen = await at400($, on)
    seen.isBreakdownMissing = true
    await model($, seen)
    await soon($, seen)
    expect(await gauge($, seen)).toBe('[Context gauge] 67% of the window used (268K of 400K tokens).')
  })

  test('auto-compact turned off in the session: from the next moment on, the gauge counts against the window', async ($, on) => {
    const seen = await at400($, on)
    expect(await gauge($, seen)).toContain('(268K of 400K tokens)')
    resize(seen, { isOn: false })
    await model($, seen)
    await soon($, seen)
    expect(await gauge($, seen)).toBe('[Context gauge] 27% of the window used (268K of 1000K tokens).')
  })

  test('a correction that waits: the gauge counts against the smaller size until it is through', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    seen.usage = AT_268
    expect(await gauge($, seen)).toBe('[Context gauge] 67% of the window used (268K of 400K tokens).')
    await seen.finishAutocompact('sets')
    expect(await gauge($, seen)).toBe('[Context gauge] 27% of the window used (268K of 1000K tokens).')
  })

  test('a correction that did not hold: the gauge counts against the size that stands', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'overridden'
    await soon($, seen)
    seen.usage = AT_268
    expect(await gauge($, seen)).toBe('[Context gauge] 67% of the window used (268K of 400K tokens).')
  })

  test('a smaller size read while a handoff is armed counts at once, though no command runs', async ($, on) => {
    const seen = await session($, on)
    await soon($, seen)
    seen.usage = AT_268
    await begin($, 'some work')
    await arm($)
    resize(seen, SAVED_400)
    await model($, seen)
    await soon($, seen)
    expect(await contextTool($)).toContain('The context is at 268K of 400K tokens (67%).')
    expect(seen.ran).toEqual([])
  })
})
