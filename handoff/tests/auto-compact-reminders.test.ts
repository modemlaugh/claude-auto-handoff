// the 65% and the 70% note when the size that the context is counted against
// changes within one context: a correction that held, a /model, a size that
// comes back. each note comes once for a context, and one given against a
// smaller size uses up none of a larger size's: 65% of 400K is 260K tokens, and
// 65% of the full window 650K. where each note comes at one size that stays is
// in auto-compact-gauge.test.ts.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { begin, end, use } from './harness'
import type { Seen } from './harness'
import { DEFAULT_400, ENV_400, FULL, SAVED_400, SONNET, UNSAVED, model, opened, resize, settled, soon } from './auto-compact-shared'
import type { Size } from './auto-compact-shared'

// what a tool result's notes say of the context at each of these fills:
// '65%', '70%' (the last call), or '' for no note. the percent is of the
// model's window, as Claude Code reports it.
async function notes($: Engine, seen: Seen, fills: number[], window = 1_000_000): Promise<string[]> {
  const given = []
  for (const tokens of fills) {
    seen.usage = { window, tokens, percent: Math.round((tokens / window) * 100) }
    const text = await use($)
    given.push(text.includes('last call') ? '70%' : text.includes('context usage') ? '65%' : text)
  }
  return given
}

// the size changes in the running turn, and the mod reads it.
async function becomes($: Engine, seen: Seen, size: Size) {
  await model($, seen, size)
  await soon($, seen)
}

const WHOLE: Size = { raw: 1_000_000, source: 'settings' }

describe('the reminders when the size the context is counted against grows', () => {
  // a prompt comes with the start, so the start's check finds 400K inside the
  // first turn, and the correction waits for that turn's end.
  test('a correction that held after both notes at 400K: both come again, at 65% and 70% of the full window, once each', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    seen.autocompact = 'hangs'
    const first = await begin($, 'some work')
    await soon($, seen)
    expect(await notes($, seen, [256_000, 260_000, 270_000, 280_000, 290_000])).toEqual(['', '65%', '', '70%', ''])
    await end($, first)
    await seen.finishAutocompact('sets')
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    await begin($, 'more work')
    expect(await notes($, seen, [300_000, 640_000, 650_000, 660_000, 700_000, 720_000])).toEqual(['', '', '65%', '', '70%', ''])
  })

  // no size is saved. the first turn starts at once, so the start's command
  // waits; Esc ends the turn and drops the command; the next prompt comes
  // before that turn end's check, which then reads 400K.
  test('the same where Esc dropped the first correction, and the last call alone came at 400K', async ($, on) => {
    const seen = await opened($, on, UNSAVED)
    seen.autocompact = 'hangs'
    const first = await begin($, 'some work')
    await soon($, seen)
    resize(seen, DEFAULT_400)
    await seen.finishAutocompact('refused')
    await end($, first, 'aborted')
    const second = await begin($, 'do it this way instead')
    await soon($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
    expect(await notes($, seen, [285_000])).toEqual(['70%'])
    await end($, second)
    await seen.finishAutocompact('sets')
    await soon($, seen)
    await begin($, 'more work')
    expect(await notes($, seen, [650_000, 700_000, 710_000])).toEqual(['65%', '70%', ''])
  })

  test('a /model from a 200K window to a 1M one: both come again', async ($, on) => {
    const seen = await settled($, on)
    await begin($, 'some work')
    expect(await notes($, seen, [130_000, 140_000, 150_000], 200_000)).toEqual(['65%', '70%', ''])
    await becomes($, seen, { ...WHOLE, window: 1_000_000, model: SONNET })
    expect(seen.ran).toEqual([])
    expect(await notes($, seen, [160_000, 650_000, 700_000, 710_000])).toEqual(['', '65%', '70%', ''])
  })
})

describe('the reminders when that size gets smaller, or stays', () => {
  test('both given against the full window: neither comes again at 400K', async ($, on) => {
    const seen = await settled($, on)
    await begin($, 'some work')
    expect(await notes($, seen, [650_000, 700_000])).toEqual(['65%', '70%'])
    await becomes($, seen, ENV_400)
    expect(await notes($, seen, [265_000, 285_000, 710_000])).toEqual(['', '', ''])
  })

  test('both given at 400K, then the first at the full window: back at 400K, neither comes again', async ($, on) => {
    const seen = await opened($, on, ENV_400)
    await soon($, seen)
    await begin($, 'some work')
    expect(await notes($, seen, [260_000, 280_000])).toEqual(['65%', '70%'])
    await becomes($, seen, WHOLE)
    expect(await notes($, seen, [650_000])).toEqual(['65%'])
    await becomes($, seen, ENV_400)
    expect(await notes($, seen, [660_000])).toEqual([''])
  })

  test('the first given against the full window, then the last call at 400K: back at the full window, only the last call is left', async ($, on) => {
    const seen = await settled($, on)
    await begin($, 'some work')
    expect(await notes($, seen, [650_000])).toEqual(['65%'])
    await becomes($, seen, ENV_400)
    expect(await notes($, seen, [660_000])).toEqual(['70%'])
    await becomes($, seen, WHOLE)
    expect(await notes($, seen, [670_000, 700_000])).toEqual(['', '70%'])
  })

  test('a last call that came first uses up the note at 65% of the same size', async ($, on) => {
    const seen = await settled($, on)
    await begin($, 'some work')
    expect(await notes($, seen, [720_000, 660_000])).toEqual(['70%', ''])
  })
})
