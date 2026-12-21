// when the mod looks at the auto-compact window: at the session's start (its
// sizes are in auto-compact-rows.test.ts), when the conversation starts
// again, after a /model, when auto-handoff is turned on, and at each main
// turn's end. only in an interactive session, in a project where auto-handoff
// is on. Claude Code refuses a command that is run inside a hook that a turn
// or the session's start waits on, and the test engine does not, so each test
// of a moment also shows that nothing ran before the clock moved.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { OPERATOR, PRESENTATION, SESSION_ID, begin, command, end, flush, session, subagentBegins } from './harness'
import {
  DEFAULT_400, ENV_400, FULL, HELD, MOMENTS, SAVED_400, SONNET, corrections, everyMoment, lines, model, opened, resize, settled, soon, turn,
} from './auto-compact-shared'

describe('the moments the auto-compact window is looked at', () => {
  for (const [what, comes] of MOMENTS) {
    test(`${what}: a smaller size is corrected within 2 seconds, and not before the hook is through`, async ($, on) => {
      const seen = await settled($, on)
      expect(seen.ran).toEqual([])
      resize(seen, SAVED_400)
      await comes($, seen)
      await flush($)
      expect(seen.ran).toEqual([])
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
      expect(lines(seen)).toEqual([HELD])
    })
  }

  test('time alone is no moment: a size that changed waits for the next one', async ($, on) => {
    const seen = await settled($, on)
    resize(seen, SAVED_400)
    await seen.clock.advance(600_000)
    expect(seen.ran).toEqual([])
    await turn($)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('two moments close together bring one command and one line', async ($, on) => {
    const seen = await opened($, on, DEFAULT_400)
    await seen.clock.advance(1_000)
    await turn($)
    await soon($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
    expect(lines(seen)).toEqual([HELD])
  })

  for (const reason of ['aborted', 'error', 'refusal'] as const) {
    test(`a main turn that ended as ${reason} is a moment too`, async ($, on) => {
      const seen = await settled($, on)
      resize(seen, DEFAULT_400)
      await turn($, reason)
      expect(seen.ran).toEqual([])
      await soon($, seen)
      expect(seen.ran).toEqual([FULL])
    })
  }

  test("a subagent's turn end is none; the main turn's end is", async ($, on) => {
    const seen = await settled($, on)
    resize(seen, DEFAULT_400)
    const main = await begin($, 'some work')
    await end($, await subagentBegins($), 'answer', 'agent-1')
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await end($, main)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

describe('the auto-compact window after a /model', () => {
  const NEW = { model: SONNET, raw: 1_000_000, source: 'model-default' } as const

  test('a model with no saved size gets its full window saved, before any turn on it', async ($, on) => {
    const seen = await settled($, on)
    await model($, seen, NEW)
    await flush($)
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('the command names the window of the new model', async ($, on) => {
    const seen = await settled($, on)
    await model($, seen, { model: 'claude-haiku-4-5', window: 200_000, raw: 100_000, source: 'settings' })
    await soon($, seen)
    expect(seen.ran).toEqual(['autocompact 200000'])
  })

  test('a /model with no words, which opens the picker, counts too', async ($, on) => {
    const seen = await settled($, on)
    await model($, seen, NEW, { args: '' })
    await flush($)
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('a /model that another plugin runs counts too', async ($, on) => {
    const seen = await settled($, on)
    await model($, seen, NEW, { origin: { kind: 'plugin', name: 'other' } })
    await flush($)
    expect(corrections(seen)).toEqual([])
    await soon($, seen)
    expect(corrections(seen)).toEqual([FULL])
  })

  test('a picker left open for a minute: the model picked at its end is the one corrected', async ($, on) => {
    const seen = await settled($, on)
    let picks = () => {}
    const isPicked = new Promise<void>(resolve => (picks = resolve))
    seen.inModel = async () => {
      await isPicked
      resize(seen, NEW)
    }
    const running = $.command.run({ command: 'model', args: '', origin: OPERATOR, presentation: PRESENTATION })
    await seen.clock.advance(60_000)
    expect(seen.ran).toEqual([])
    picks()
    await running
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('another command is no moment; a /model after it is', async ($, on) => {
    const seen = await settled($, on)
    resize(seen, DEFAULT_400)
    await $.command.run({ command: 'cost', args: '', origin: OPERATOR, presentation: PRESENTATION })
    await command($, 'status')
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await model($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

describe('the auto-compact window when auto-handoff is turned on', () => {
  const DEFAULT_OFF = { 'default-setting': { enabled: false } }

  test('/auto-handoff on: nothing before it, and a smaller size is corrected within 2 seconds of it', async ($, on) => {
    const seen = await opened($, on, SAVED_400, { off: true })
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await command($, 'on')
    await flush($)
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('/auto-handoff default on, in a project with no setting of its own: the same', async ($, on) => {
    const seen = await opened($, on, SAVED_400, { store: DEFAULT_OFF })
    await soon($, seen)
    expect(seen.ran).toEqual([])
    await command($, 'default on')
    await flush($)
    expect(seen.ran).toEqual([])
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('/auto-handoff default on, in a project whose own setting is off: nothing; its own on corrects', async ($, on) => {
    const seen = await opened($, on, SAVED_400, { off: true, store: DEFAULT_OFF })
    await command($, 'default on')
    await soon($, seen)
    expect(seen.ran).toEqual([])
    expect(lines(seen)).toEqual([])
    await command($, 'on')
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  test('turned off right after the start: the size is left alone; turned on again, it is corrected', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    await command($, 'off')
    await soon($, seen)
    expect(seen.ran).toEqual([])
    expect(lines(seen)).toEqual([])
    expect(seen.breakdowns).toBe(0)
    await command($, 'on')
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })
})

describe('where the auto-compact window is never touched', () => {
  // the process starts on an earlier conversation: the SessionStart hooks
  // come before session.start, which says whether there is a person.
  const resumed = ($: Engine) => () => $.classic.SessionStart({ source: 'resume', session_id: SESSION_ID } as Parameters<Engine['classic']['SessionStart']>[0])

  // the partner of the tests below: an interactive session, with auto-handoff
  // on, where each moment tries again after a refused call.
  test('in an interactive session with auto-handoff on, the start and every later moment each try', async ($, on) => {
    const seen = await opened($, on, SAVED_400)
    seen.autocompact = 'refused'
    await everyMoment($, seen)
    expect(seen.refusedRuns).toEqual([FULL, FULL, FULL, FULL, FULL, FULL])
    // each asked Claude Code for the size, which the sessions below never do.
    expect(seen.breakdowns).toBeGreaterThan(0)
  })

  test('a session with no person: no moment asks for the size, runs the command or says a word', async ($, on) => {
    const seen = await opened($, on, SAVED_400, { isInteractive: false })
    await everyMoment($, seen)
    await command($, 'on')
    await command($, 'default on')
    await soon($, seen)
    expect(seen.ran).toEqual([])
    expect(lines(seen)).toEqual([])
    expect(seen.breakdowns).toBe(0)
  })

  test('a session with no person, under the environment variable: nothing is said', async ($, on) => {
    const seen = await opened($, on, ENV_400, { isInteractive: false })
    await everyMoment($, seen)
    expect(seen.ran).toEqual([])
    expect(lines(seen)).toEqual([])
    expect(seen.breakdowns).toBe(0)
  })

  test('a resumed process with no person: nothing runs', async ($, on) => {
    const seen = await opened($, on, SAVED_400, { isInteractive: false, beforeStart: resumed($) })
    await soon($, seen)
    expect(seen.ran).toEqual([])
    expect(lines(seen)).toEqual([])
    expect(seen.breakdowns).toBe(0)
  })

  test('a resumed process with a person: the size is corrected, once', async ($, on) => {
    const seen = await opened($, on, SAVED_400, { beforeStart: resumed($) })
    await soon($, seen)
    await soon($, seen)
    expect(seen.ran).toEqual([FULL])
  })

  const off: [string, Parameters<typeof session>[2]][] = [
    ['its own setting', { off: true }],
    ["the operator's default", { store: { 'default-setting': { enabled: false } } }],
  ]
  for (const [how, options] of off) {
    test(`a project where auto-handoff is off by ${how}: no moment asks for the size, runs the command or says a word`, async ($, on) => {
      const seen = await opened($, on, SAVED_400, options)
      await everyMoment($, seen)
      expect(seen.ran).toEqual([])
      expect(lines(seen)).toEqual([])
      expect(seen.breakdowns).toBe(0)
    })

    test(`a project where auto-handoff is off by ${how}, under the environment variable: nothing is said`, async ($, on) => {
      const seen = await opened($, on, ENV_400, options)
      await everyMoment($, seen)
      expect(seen.ran).toEqual([])
      expect(lines(seen)).toEqual([])
      expect(seen.breakdowns).toBe(0)
    })
  }
})
