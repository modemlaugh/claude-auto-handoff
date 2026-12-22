// what the mod does with each size it can find, seen at the session's start:
// it sets the full window, says that it cannot, or leaves the size alone.
import { describe, expect, test } from 'claude-code/testing'
import type { ContextWindowSource } from 'claude-code'
import { BY_ENV, DEFAULT_400, ENV_400, FULL, HELD, SAVED_400, UNSAVED, lines, opened, resize, soon, turn } from './auto-compact-shared'
import type { Size } from './auto-compact-shared'

describe("the auto-compact window at a session's start", () => {
  // the size found, and the command that follows.
  const corrected: [string, Size, string][] = [
    ['a size of 400K that a person saved, on a 1M model', SAVED_400, FULL],
    ["Claude Code's own 400K, on a 1M model", DEFAULT_400, FULL],
    ['a size one token under the window', { raw: 999_999, source: 'settings' }, FULL],
    ['a size of 100K, on a 200K model', { window: 200_000, raw: 100_000, source: 'settings' }, 'autocompact 200000'],
    ['no saved size on a 1M model, though the size still reads as the full window', UNSAVED, FULL],
    ['no saved size on a model one token over 400K', { window: 400_001, raw: 400_001, source: 'model-default' }, 'autocompact 400001'],
  ]
  for (const [what, size, ran] of corrected) {
    test(`${what}: set to the full window within 2 seconds, and not before the start is through`, async ($, on) => {
      const seen = await opened($, on, size)
      expect(seen.ran).toEqual([])
      await soon($, seen)
      expect(seen.ran).toEqual([ran])
    })
  }

  // every other source but the settings and the environment: no size is saved.
  for (const source of ['clientdata', 'experiment', 'unknown-model', 'auto'] as ContextWindowSource[]) {
    test(`a full window that no setting holds (${source}), on a 1M model: saved as the full window`, async ($, on) => {
      const seen = await opened($, on, { raw: 1_000_000, source })
      expect(seen.ran).toEqual([])
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
    })
  }

  test('a size that was set: one line says why, and how to keep a smaller one', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    await soon($, seen)
    expect(lines(seen)).toEqual([HELD])
  })

  test('the line names the window of the model: 200K', async ($, on) => {
    const seen = await opened($, on, { window: 200_000, raw: 100_000, source: 'settings' })
    await soon($, seen)
    expect(lines(seen)).toEqual([
      "set Claude Code's auto-compact window to 200K tokens, this model's full window: with a smaller one, Claude Code " +
        "can compact on its own before auto-handoff's ceiling. The size is saved in your user settings. To keep a smaller " +
        'one, turn auto-handoff off here (/auto-handoff off), then set it with /autocompact.',
    ])
  })

  test('a size that the environment variable sets under the window: one line names the variable, and no command runs', async ($, on) => {
    const seen = await opened($, on, ENV_400)
    expect(lines(seen)).toEqual([])
    await soon($, seen)
    expect(lines(seen)).toEqual([BY_ENV])
    expect(seen.ran).toEqual([])
  })

  // where the mod leaves the size alone: no command, no line, at the start
  // or at the next turn end. each differs in one thing from a case above,
  // where the mod acts.
  const left: [string, Size][] = [
    ['auto-compact off, with a size of 400K on a 1M model', { ...DEFAULT_400, isOn: false }],
    ['auto-compact off, with 400K by the environment variable', { ...ENV_400, isOn: false }],
    ['auto-compact off, with no saved size on a 1M model', { ...UNSAVED, isOn: false }],
    ['the full window by the environment variable', { raw: 1_000_000, source: 'env' }],
    ['the full window saved in the settings', { raw: 1_000_000, source: 'settings' }],
    ['a saved size over the window', { window: 200_000, raw: 1_000_000, source: 'settings' }],
    ['no saved size on a model of exactly 400K', { window: 400_000, raw: 400_000, source: 'model-default' }],
    ['no saved size on a 200K model', { window: 200_000, raw: 200_000, source: 'model-default' }],
  ]
  for (const [what, size] of left) {
    test(`${what}: left alone, and nothing is said`, async ($, on) => {
      const seen = await opened($, on, size)
      await soon($, seen)
      await turn($)
      await soon($, seen)
      expect(seen.ran).toEqual([])
      expect(lines(seen)).toEqual([])
    })
  }

  test('no word from Claude Code on the size: nothing runs and nothing is said, and the next turn end that has it corrects', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.isBreakdownMissing = true
    await soon($, seen)
    expect(seen.ran).toEqual([])
    expect(lines(seen)).toEqual([])
    seen.isBreakdownMissing = false
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('auto-compact turned on again in the session: the next turn end corrects', async ($, on) => {
    const seen = await opened($, on, { ...DEFAULT_400, isOn: false })
    await soon($, seen)
    expect(seen.ran).toEqual([])
    resize(seen, { isOn: true })
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})
