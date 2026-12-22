// what follows the command that sets the full window: it held, it did not,
// it still waits for the session to be idle, or Claude Code refused it.
// Claude Code can answer the command and change nothing (measured live, where
// a higher-priority override is active): the mod then runs it once for that
// model in that session, and says so once.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { OPERATOR, PRESENTATION, begin, command, end } from './harness'
import type { Seen } from './harness'
import { engineClears } from './clear-shared'
import {
  BY_ENV, DEFAULT_400, ENV_400, FULL, HELD, NOT_HELD, OPUS, SAVED_400, SONNET, UNSAVED, corrections, lines, model, opened, resize, settled, soon, turn,
} from './auto-compact-shared'

// three more turn ends and a /clear, each with its time.
async function goesOn($: Engine, seen: Seen) {
  for (let i = 0; i < 3; i++) {
    await turn($)
    await soon($, seen)
  }
  await engineClears($)
  await soon($, seen)
}

// the operator sets a size by hand.
function setsByHand($: Engine, seen: Seen, raw: number) {
  seen.inCommand = async () => resize(seen, { raw, source: 'settings' })
  return $.command.run({ command: 'autocompact', args: String(raw), origin: OPERATOR, presentation: PRESENTATION })
}

describe('a correction of the auto-compact window that does not hold', () => {
  test('the size is still smaller at once: one line, and no second command over three turns and a /clear', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'overridden'
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([NOT_HELD])
    await goesOn($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([NOT_HELD])
  })

  test('the size gets smaller only after the first reply: the line comes then, once, and no second command', async ($, on) => {
    const seen = await opened($, on, UNSAVED)
    seen.autocompact = 'overridden'
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    // the full window still stands, and no setting holds it: nothing to say yet.
    expect(lines(seen)).toEqual([])
    const first = await begin($, 'some work')
    resize(seen, DEFAULT_400)
    await end($, first)
    await soon($, seen)
    expect(lines(seen)).toEqual([NOT_HELD])
    await goesOn($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([NOT_HELD])
  })

  test('a saved size that the command leaves as it was: the same line, and no second command', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    seen.autocompact = 'overridden'
    await soon($, seen)
    await goesOn($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([NOT_HELD])
  })

  test('auto-compact goes off while the command waits: the line comes once it is on again', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    resize(seen, { isOn: false })
    await seen.finishAutocompact('overridden')
    await turn($)
    await soon($, seen)
    expect(lines(seen)).toEqual([])
    resize(seen, { isOn: true })
    await goesOn($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([NOT_HELD])
  })

  test('another model gets its own try; back on the first one, nothing more runs and nothing more is said', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'overridden'
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    seen.autocompact = 'sets'
    await model($, seen, { ...DEFAULT_400, model: SONNET })
    await soon($, seen)
    expect(corrections(seen)).toEqual([FULL, FULL])
    expect(lines(seen)).toEqual([NOT_HELD, HELD])
    await model($, seen, { ...DEFAULT_400, model: OPUS })
    await soon($, seen)
    await goesOn($, seen)
    expect(corrections(seen)).toEqual([FULL, FULL])
    expect(lines(seen)).toEqual([NOT_HELD, HELD])
  })
})

describe('an auto-compact window that the environment variable sets', () => {
  test('one line, and no command, over three turns and a /clear', async ($, on) => {
    const seen = await opened($, on, ENV_400)
    await soon($, seen)
    expect(lines(seen)).toEqual([BY_ENV])
    await goesOn($, seen)
    expect(lines(seen)).toEqual([BY_ENV])
    expect(seen.ran).toEqual([])
  })

  test('another model gets its own line; back on the first one, nothing more is said', async ($, on) => {
    const seen = await opened($, on, ENV_400)
    await soon($, seen)
    await model($, seen, { ...ENV_400, model: SONNET })
    await soon($, seen)
    expect(lines(seen)).toEqual([BY_ENV, BY_ENV])
    await model($, seen, { ...ENV_400, model: OPUS })
    await soon($, seen)
    expect(lines(seen)).toEqual([BY_ENV, BY_ENV])
    expect(corrections(seen)).toEqual([])
  })
})

describe('a correction of the auto-compact window that held', () => {
  // nothing was smaller here: the size is saved before a first reply can
  // bring a smaller one, and the line says why all the same.
  test('no saved size at the start: the line comes once, over three turns and a /clear', async ($, on) => {
    const seen = await opened($, on, UNSAVED)
    await soon($, seen)
    expect(lines(seen)).toEqual([HELD])
    await goesOn($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  test('no saved size after a /model: the line comes once, over three turns and a /clear', async ($, on) => {
    const seen = await settled($, on)
    await model($, seen, { ...UNSAVED, model: SONNET })
    await soon($, seen)
    expect(lines(seen)).toEqual([HELD])
    await goesOn($, seen)
    expect(corrections(seen)).toEqual([FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  test('nothing more runs and nothing more is said over three turns and a /clear', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    await soon($, seen)
    await goesOn($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  test('a size made smaller again later is corrected again', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    await setsByHand($, seen, 400_000)
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
    expect(lines(seen)).toEqual([HELD, HELD])
  })
})

describe('a correction of the auto-compact window that waits for the session to be idle', () => {
  test('a turn that starts first brings no second command and no word that it did not hold', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    await turn($)
    await soon($, seen)
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([])
    await seen.finishAutocompact('sets')
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  test('no other moment brings a second command: a /clear, a /model, auto-handoff turned on', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    for (const comes of [() => engineClears($), () => model($, seen), () => command($, 'on')]) {
      await comes()
      await soon($, seen)
    }
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([])
    await seen.finishAutocompact('sets')
    expect(lines(seen)).toEqual([HELD])
  })

  // the breakdown is what the mod asks Claude Code for to know the size. the
  // answer that counts is the one after the command.
  test('while it waits, no moment asks Claude Code for the size, over a turn, a /model and a /clear; once it is through, the mod asks', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    const asked = seen.breakdowns
    expect(asked).toBeGreaterThan(0)
    for (const comes of [() => turn($), () => model($, seen), () => engineClears($)]) {
      await comes()
      await soon($, seen)
      expect(seen.breakdowns).toBe(asked)
    }
    await seen.finishAutocompact('sets')
    expect(seen.breakdowns).toBeGreaterThan(asked)
    expect(lines(seen)).toEqual([HELD])
  })

  test('once it is through, a later moment can correct again', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    await seen.finishAutocompact('sets')
    seen.autocompact = 'sets'
    await setsByHand($, seen, 400_000)
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
  })

  test('it did not hold, but the model changed meanwhile: nothing is said, and the next moment corrects the new model', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    await model($, seen, { ...DEFAULT_400, model: SONNET })
    await soon($, seen)
    await seen.finishAutocompact('overridden')
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([])
    seen.autocompact = 'sets'
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  test('the model changed meanwhile and changed back later: the first model is corrected too, as its result was never one', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    await model($, seen, { ...DEFAULT_400, model: SONNET })
    await soon($, seen)
    await seen.finishAutocompact('overridden')
    expect(lines(seen)).toEqual([])
    seen.autocompact = 'sets'
    await model($, seen, { ...DEFAULT_400, model: OPUS })
    await soon($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  test('it set the full window of a model that came meanwhile: nothing is said, and nothing more runs for that model', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'hangs'
    await soon($, seen)
    await model($, seen, { ...DEFAULT_400, model: SONNET })
    await soon($, seen)
    await seen.finishAutocompact('sets')
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([])
  })
})

describe('a correction of the auto-compact window that Claude Code refuses', () => {
  test('nothing is said, and the next moment tries again', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    seen.autocompact = 'refused'
    await soon($, seen)
    expect(seen.refusedRuns).toEqual([FULL])
    expect(lines(seen)).toEqual([])
    seen.autocompact = 'sets'
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  test('a command that waited and then failed: the same', async ($, on) => {
    const seen = await settled($, on)
    resize(seen, DEFAULT_400)
    seen.autocompact = 'hangs'
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    await seen.finishAutocompact('refused')
    expect(lines(seen)).toEqual([])
    seen.autocompact = 'sets'
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL, FULL])
    expect(lines(seen)).toEqual([HELD])
  })
})
