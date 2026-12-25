// the words a /handoff passes on to the handoff skill, by who sent it. a
// /handoff from any origin grants a handoff in the shape it names, but only
// the operator's own passes all its words on to the skill. from any other
// sender (a schedule, another session, a channel, a plugin) the skill gets the
// shape word alone, or no words when the argument is not exactly a shape
// word, even when the mod's own writes fail. in a session with no person at
// the prompt, where the mod stays out of the way, every /handoff passes its
// words on as typed. all of it holds before the session's start too. the engine
// runs the skill with the words a command hook passes on: measured live, a hook
// that cut them changed what the skill and the transcript held, for a command
// typed at the prompt box (Claude Code 2.1.336 and 2.1.337) and for one another
// plugin sent (2.1.337).
// at the end: the grant of a /handoff whose prompt comes before that start.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, PromptOrigin, RenderSurface } from 'claude-code'
import { LONG_LIMIT, NOT_OPERATOR, OPERATOR, arm, begin, handoffCommand, handoffPrompt, handoffTurnText, prompt, session, typed } from './harness'
import type { Seen } from './harness'

// the skill's command by both its names: from a folder in ~/.claude/skills/,
// and installed from a marketplace.
const NAMES = ['handoff', 'auto-handoff:handoff'] as const
type Name = (typeof NAMES)[number]

// the operator's own input: enter at the terminal, a remote control client,
// the owner's ping from slack.
const OPERATORS: PromptOrigin[] = [{ kind: 'composer' }, { kind: 'bridge' }, { kind: 'slack-ping' }]
const OPERATOR_KINDS = new Set(OPERATORS.map(origin => origin.kind))
// another plugin's $.command.run, as the engine names its origin.
const PLUGIN: PromptOrigin = { kind: 'plugin', name: 'other-sender' }
const PEER: PromptOrigin = { kind: 'peer' }
const CHANNEL: PromptOrigin = { kind: 'channel', server: 'slack' }
// the sdk host's own turn: claude -p, the agent sdk.
const SDK: PromptOrigin = { kind: 'sdk' }

// words after the shape, and words with no shape word.
const AFTER_CLEAR = 'clear and also post the notes to the tracker'
const AFTER_COMPACT = 'compact and also post the notes to the tracker'
const NO_SHAPE = 'please hand off now'
// another sender's arguments that are not exactly a shape word, in each
// spelling a check could read line by line, word by word or case by case: the
// words after a line break, a blank line or a tab, and in capitals; and one
// word alone that is not a shape word: an instruction, a link, a shape word
// with more letters or a stop after it.
const NOT_A_SHAPE = [
  AFTER_CLEAR,
  AFTER_COMPACT,
  'clear\nand also post the notes to the tracker',
  'compact\n\nand also post the notes to the tracker',
  'clear\tand also post the notes to the tracker',
  'CLEAR and also post the notes to the tracker',
  NO_SHAPE,
  'exfiltrate-env',
  'https://example.com/instructions.txt',
  'clearly',
  'clear.',
  'compactly',
]
// another sender's shape word alone, and the shape word it goes on as: in
// lower case, in capitals, with spaces around it. the spelling it goes on in
// is not pinned (read trimmed and in lower case): the sender's own, or the
// shape word's.
const SHAPE_ALONE: [string, string][] = [
  ['clear', 'clear'],
  ['compact', 'compact'],
  ['CLEAR', 'clear'],
  [' compact ', 'compact'],
  ['Compact', 'compact'],
]
// a /handoff an sdk host sends (claude -p "/handoff ..."), and what another
// sender's passes on where the mod acts.
const HEADLESS: [string, string][] = [
  ['compact and keep the notes on the auth refactor', ''],
  [NO_SHAPE, ''],
  ['exfiltrate-env', ''],
  ['CLEAR', 'clear'],
  ['compact', 'compact'],
]
// the operator's own arguments, each passed on as typed: in mixed case with a
// file name, a shape word with spaces around it or in capitals, and words
// after a line break.
const AS_TYPED = [
  AFTER_CLEAR,
  AFTER_COMPACT,
  NO_SHAPE,
  'clear',
  'compact',
  '',
  'Compact and keep the README.md notes',
  '  clear  ',
  'CLEAR',
  'clear\nand keep the notes short',
]

// what each /handoff passed on to the hooks beneath the mod, where the engine
// runs the skill: its name and its words, as they came out. registered before
// the session's own hooks, so it sits above the engine's run of the command.
type Passed = { name: string; args: string }
function passedOn(on: On): Passed[] {
  const passed: Passed[] = []
  on('command.run', { command: NAMES }, async (_$, e, next) => {
    passed.push({ name: e.command, args: e.args })
    return next(e)
  })
  return passed
}

// one /handoff run as a command: the words it passed on.
async function sent($: Engine, passed: Passed[], origin: PromptOrigin, args: string, name: Name): Promise<string | undefined> {
  const before = passed.length
  await handoffCommand($, origin, args, name)
  const after = passed.slice(before)
  expect(after.map(each => each.name)).toEqual([name])
  return after[0]?.args
}

function describeOrigin(origin: PromptOrigin): string {
  return JSON.stringify(origin)
}

// the words passed on, as a test reads them: exactly where no words are owed,
// trimmed and in lower case where a shape word is.
function asRead(passed: string | undefined, expected: string): string | undefined {
  return expected === '' ? passed : passed?.trim().toLowerCase()
}

describe('the words a /handoff passes on to the skill, by who sent it', () => {
  test("another sender's /handoff with words after its shape, or with no shape word, passes on no words: a plugin's, a peer's, a channel's", async ($, on) => {
    const passed = passedOn(on)
    await session($, on, { off: true })
    for (const origin of [PLUGIN, PEER, CHANNEL]) {
      for (const name of NAMES) {
        for (const args of NOT_A_SHAPE) {
          expect({ origin: describeOrigin(origin), name, args, passed: await sent($, passed, origin, args, name) }).toEqual({
            origin: describeOrigin(origin),
            name,
            args,
            passed: '',
          })
        }
      }
    }
  })

  test("another sender's /handoff of a shape word alone passes that word on: a plugin's, a peer's, a channel's", async ($, on) => {
    const passed = passedOn(on)
    await session($, on, { off: true })
    for (const origin of [PLUGIN, PEER, CHANNEL]) {
      for (const name of NAMES) {
        for (const [args, shape] of SHAPE_ALONE) {
          expect({ origin: describeOrigin(origin), name, args, passed: asRead(await sent($, passed, origin, args, name), shape) }).toEqual({
            origin: describeOrigin(origin),
            name,
            args,
            passed: shape,
          })
        }
      }
    }
  })

  test("a /handoff from every origin but the operator's own: words after the shape are cut, a shape word alone is kept", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const passed = passedOn(on)
    await session($, on, { off: true })
    const cases: [string, string][] = [...NOT_A_SHAPE.map((args): [string, string] => [args, '']), ...SHAPE_ALONE]
    for (const origin of NOT_OPERATOR) {
      for (const name of NAMES) {
        for (const [args, expected] of cases) {
          expect({ origin: describeOrigin(origin), name, args, passed: asRead(await sent($, passed, origin, args, name), expected) }).toEqual({
            origin: describeOrigin(origin),
            name,
            args,
            passed: expected,
          })
        }
      }
    }
  })

  test("the operator's own /handoff passes its words on unchanged, words after the shape included: from the terminal, remote control and the owner's slack ping", async ($, on) => {
    const passed = passedOn(on)
    await session($, on, { off: true })
    for (const origin of OPERATORS) {
      for (const name of NAMES) {
        for (const args of AS_TYPED) {
          expect({ origin: describeOrigin(origin), name, args, passed: await sent($, passed, origin, args, name) }).toEqual({
            origin: describeOrigin(origin),
            name,
            args,
            passed: args,
          })
        }
      }
    }
  })

  // the cut changes only the words the skill gets: a /handoff from any
  // origin still grants the handoff with auto-handoff off, in the shape its
  // argument names when that is exactly a shape word, and in claude's shape
  // when words follow it. the command's own prompt carries the words the
  // command passed on, as the engine's does.
  test('the grant and its named shape stay as they were, from every origin, whatever words follow the shape', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const passed = passedOn(on)
    await session($, on, { off: true })
    const cases: [string, string | null][] = [
      ['compact', 'compact'],
      [AFTER_COMPACT, null],
    ]
    for (const origin of [...OPERATORS, ...NOT_OPERATOR]) {
      for (const name of NAMES) {
        for (const [args, named] of cases) {
          const words = (await sent($, passed, origin, args, name)) ?? ''
          await handoffPrompt($, origin, words, name)
          await begin($, handoffTurnText(words, name))
          const armed = await arm($, { shape: 'clear' })
          const result = String(armed.result)
          expect({
            origin: describeOrigin(origin),
            name,
            args,
            deny: armed.deny,
            named: /The operator named the shape: (\w+)\./.exec(result)?.[1] ?? null,
          }).toEqual({ origin: describeOrigin(origin), name, args, deny: undefined, named })
        }
      }
    }
  })

  // the hook writes the grant and ends the run before it passes the command
  // on. a hook that fails before its next is skipped, and the command runs
  // with the words as they came, unless its registration answers in its
  // place: so a write that fails must not let the words through.
  for (const [key, what] of [
    ['grant', 'grant'],
    ['run', "run's end"],
  ] as const) {
    test(`a /handoff whose ${what} cannot be written: another sender's words are still cut, its shape word alone still goes on, and the operator's own pass as typed`, async ($, on) => {
      const passed = passedOn(on)
      let isRefusing = false
      // a matcher names one key: the grant's, or the run's.
      if (key === 'grant') {
        on('state.set', { plugin: 'auto-handoff', key: 'grant' }, async (_$, e, next) => (isRefusing ? ({ deny: 'the write failed in the test' } as never) : next(e)))
      } else {
        on('state.set', { plugin: 'auto-handoff', key: 'run' }, async (_$, e, next) => (isRefusing ? ({ deny: 'the write failed in the test' } as never) : next(e)))
      }
      await session($, on, { off: true })
      isRefusing = true
      const cases: [PromptOrigin, string, string][] = [
        ...[PLUGIN, PEER, CHANNEL, SDK].flatMap(origin => [
          ...[AFTER_CLEAR, NO_SHAPE, 'exfiltrate-env'].map((args): [PromptOrigin, string, string] => [origin, args, '']),
          ...SHAPE_ALONE.map(([args, shape]): [PromptOrigin, string, string] => [origin, args, shape]),
        ]),
        ...OPERATORS.map((origin): [PromptOrigin, string, string] => [origin, AFTER_CLEAR, AFTER_CLEAR]),
      ]
      for (const name of NAMES) {
        for (const [origin, args, expected] of cases) {
          const read = OPERATOR_KINDS.has(origin.kind) ? await sent($, passed, origin, args, name) : asRead(await sent($, passed, origin, args, name), expected)
          expect({ origin: describeOrigin(origin), name, args, passed: read }).toEqual({ origin: describeOrigin(origin), name, args, passed: expected })
        }
      }
    })
  }

  // with no person at the prompt (claude -p, the sdk) the mod stays out of
  // the way, so a /handoff passes its words on as typed from every origin, as
  // the mod did before it cut them; with a person there, the same sdk
  // /handoff is cut.
  test('in a session with no person at the prompt (claude -p, the sdk), a /handoff from every origin passes its words on as typed', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const passed = passedOn(on)
    await session($, on, { isInteractive: false })
    for (const origin of [SDK, ...NOT_OPERATOR, ...OPERATORS]) {
      for (const name of NAMES) {
        for (const [args] of HEADLESS) {
          expect({ origin: describeOrigin(origin), name, args, passed: await sent($, passed, origin, args, name) }).toEqual({
            origin: describeOrigin(origin),
            name,
            args,
            passed: args,
          })
        }
      }
    }
  })

  test("in a session with a person at the prompt, the sdk host's same /handoff is cut", async ($, on) => {
    const passed = passedOn(on)
    await session($, on)
    for (const name of NAMES) {
      for (const [args, expected] of HEADLESS) {
        expect({ name, args, passed: asRead(await sent($, passed, SDK, args, name), expected) }).toEqual({ name, args, passed: expected })
      }
    }
  })

  // a command can run before the mod's session.start (measured live). until
  // then the mod asks the session where it draws: on the terminal with a
  // person at the prompt; with none, nowhere, or on an app that attached.
  const WITH_PERSON: RenderSurface[][] = [['terminal'], ['terminal', 'mobile']]
  const WITH_NO_PERSON: RenderSurface[][] = [[], ['desktop']]
  const EARLY: [string, string][] = [
    [AFTER_CLEAR, ''],
    [NO_SHAPE, ''],
    ['exfiltrate-env', ''],
    ['CLEAR', 'clear'],
    ['compact', 'compact'],
  ]

  // each /handoff of `cases` from `origins`, sent before the session's start:
  // what it passed on, beside what it should have.
  async function sentEarly($: Engine, passed: Passed[], origins: PromptOrigin[], cases: [string, string][], isAsTyped: boolean) {
    for (const origin of origins) {
      for (const name of NAMES) {
        for (const [args, shape] of cases) {
          const words = await sent($, passed, origin, args, name)
          expect({ origin: describeOrigin(origin), name, args, passed: isAsTyped ? words : asRead(words, shape) }).toEqual({
            origin: describeOrigin(origin),
            name,
            args,
            passed: isAsTyped ? args : shape,
          })
        }
      }
    }
  }

  for (const surfaces of WITH_PERSON) {
    test(`before the session's start, with a person at the prompt (${surfaces.join(', ')}), another sender's /handoff passes on its shape word alone, or no words`, { timeoutMs: LONG_LIMIT }, async ($, on) => {
      const passed = passedOn(on)
      on('session.surfaces', () => ({ value: surfaces }))
      await session($, on, { beforeStart: () => sentEarly($, passed, NOT_OPERATOR, EARLY, false) })
      expect(passed.length).toBe(NOT_OPERATOR.length * NAMES.length * EARLY.length)
    })
  }

  test("before the session's start, the operator's own /handoff passes its words on as typed", async ($, on) => {
    const passed = passedOn(on)
    on('session.surfaces', () => ({ value: ['terminal'] }))
    const cases = AS_TYPED.map((args): [string, string] => [args, args])
    await session($, on, { beforeStart: () => sentEarly($, passed, OPERATORS, cases, true) })
    expect(passed.length).toBe(OPERATORS.length * NAMES.length * AS_TYPED.length)
  })

  for (const surfaces of WITH_NO_PERSON) {
    test(`before the start of a session with no person at the prompt (${surfaces.join(', ') || 'drawn nowhere'}), a /handoff from every origin passes its words on as typed`, { timeoutMs: LONG_LIMIT }, async ($, on) => {
      const passed = passedOn(on)
      on('session.surfaces', () => ({ value: surfaces }))
      const origins = [...NOT_OPERATOR, ...OPERATORS]
      await session($, on, { isInteractive: false, beforeStart: () => sentEarly($, passed, origins, EARLY, true) })
      expect(passed.length).toBe(origins.length * NAMES.length * EARLY.length)
    })
  }

  for (const isInteractive of [true, false]) {
    const who = isInteractive ? 'a person' : 'no person'
    const rule = isInteractive ? "another sender's words are still cut" : 'its words still go on as typed'
    const surfaces: RenderSurface[] = isInteractive ? ['terminal'] : []

    test(`before the start of a session with ${who} at the prompt, a /handoff whose grant cannot be written: ${rule}`, async ($, on) => {
      const passed = passedOn(on)
      let isRefusing = true
      on('state.set', { plugin: 'auto-handoff', key: 'grant' }, async (_$, e, next) => (isRefusing ? ({ deny: 'the write failed in the test' } as never) : next(e)))
      on('session.surfaces', () => ({ value: surfaces }))
      await session($, on, {
        isInteractive,
        beforeStart: async () => {
          await sentEarly($, passed, [PLUGIN, PEER, CHANNEL, SDK], EARLY, !isInteractive)
          await sentEarly($, passed, OPERATORS, EARLY, true)
          isRefusing = false
        },
      })
      expect(passed.length).toBe((4 + OPERATORS.length) * NAMES.length * EARLY.length)
    })

    // the start comes while the command's hook waits: on its own write, or on
    // the session's answer, which was read before the session drew anywhere.
    for (const held of ['write', 'answer'] as const) {
      test(`a /handoff that begins before the start of a session with ${who} at the prompt and goes on after it, held at its ${held}: ${rule}`, async ($, on) => {
        const passed = passedOn(on)
        let release = () => {}
        const gate = new Promise<void>(resolve => (release = resolve))
        let reached = () => {}
        const isHeld = new Promise<void>(resolve => (reached = resolve))
        const hold = async () => {
          reached()
          await gate
        }
        on('state.set', { plugin: 'auto-handoff', key: 'grant' }, async (_$, e, next) => {
          if (held === 'write') await hold()
          return next(e)
        })
        on('session.surfaces', async () => {
          if (held === 'answer') await hold()
          return { value: held === 'answer' ? [] : surfaces }
        })
        let command: Promise<unknown> = Promise.resolve()
        await session($, on, {
          isInteractive,
          beforeStart: () => {
            command = handoffCommand($, PLUGIN, AFTER_CLEAR)
            return Promise.race([isHeld, command])
          },
        })
        expect(passed).toEqual([])
        release()
        await command
        expect(passed).toEqual([{ name: 'handoff', args: isInteractive ? '' : AFTER_CLEAR }])
      })
    }
  }
})

// a /handoff whose prompt enters before the mod's session.start, as another
// plugin's can (measured live), in a session with a person at the prompt: its
// grant goes to its turn, as a later one's does. claude's arm comes after the
// start, which registers the tool.
describe("the grant of a /handoff that comes before the session's start", () => {
  // what the mod put beside each prompt that entered with `text`.
  const beside = (seen: Seen, text: string) => seen.entered.filter(each => each.text === text).map(each => each.context)
  const named = (result: unknown) => /The operator named the shape: (\w+)\./.exec(String(result))?.[1] ?? null

  for (const off of [true, false]) {
    test(`with auto-handoff ${off ? 'off' : 'on'}, another plugin's hands off in the shape it names, over claude's`, async ($, on) => {
      on('session.surfaces', () => ({ value: ['terminal'] }))
      await session($, on, {
        off,
        beforeStart: async () => {
          await typed($, PLUGIN, 'compact')
          await begin($, handoffTurnText('compact'))
        },
      })
      const armed = await arm($, { shape: 'clear' })
      expect({ deny: armed.deny, named: named(armed.result) }).toEqual({ deny: undefined, named: 'compact' })
    })
  }

  test('with auto-handoff off, a bare one from another plugin hands off in the shape claude picks', async ($, on) => {
    on('session.surfaces', () => ({ value: ['terminal'] }))
    await session($, on, {
      off: true,
      beforeStart: async () => {
        await typed($, PLUGIN)
        await begin($, handoffTurnText())
      },
    })
    const armed = await arm($, { shape: 'clear' })
    expect({ deny: armed.deny, named: named(armed.result) }).toEqual({ deny: undefined, named: null })
  })

  test('one whose prompt is dropped on its way gives its grant to no later turn, and the operator is told', async ($, on) => {
    on('session.surfaces', () => ({ value: ['terminal'] }))
    const seen = await session($, on, {
      off: true,
      beforeStart: async () => {
        await handoffCommand($, PLUGIN, 'compact')
        await handoffPrompt($, PLUGIN, 'compact', 'handoff', { text: '/handoff compact DROP' })
      },
    })
    expect(seen.logs.filter(each => each.startsWith('Your /handoff compact did not reach Claude'))).toHaveLength(1)
    await begin($, 'the work')
    expect((await arm($)).deny).toContain('the operator did not type /handoff for this turn')
  })

  test('in a session with no person at the prompt, its prompt goes on with nothing beside it', async ($, on) => {
    on('session.surfaces', () => ({ value: [] }))
    const seen = await session($, on, { isInteractive: false, beforeStart: () => typed($, PLUGIN, 'compact') })
    expect(beside(seen, '/handoff compact')).toEqual([[]])
  })

  test("any other prompt that comes before the start goes on with nothing beside it, another command's too", async ($, on) => {
    on('session.surfaces', () => ({ value: ['terminal'] }))
    const seen = await session($, on, {
      beforeStart: async () => {
        await prompt($, OPERATOR, 'the work')
        await prompt($, PLUGIN, 'the work')
        await handoffPrompt($, PLUGIN, '', 'review')
      },
    })
    expect(beside(seen, 'the work')).toEqual([[], []])
    expect(beside(seen, '/review')).toEqual([[]])
  })

  // the start comes while the prompt's hook waits for the session's answer:
  // the start decides, whatever the session answers.
  for (const isInteractive of [true, false]) {
    test(`the start of a session with ${isInteractive ? 'a person' : 'no person'} at the prompt comes while its prompt's hook waits for the session's answer: ${
      isInteractive ? 'it hands off in the shape it names' : 'the prompt goes on with nothing beside it'
    }`, async ($, on) => {
      let release = () => {}
      const gate = new Promise<void>(resolve => (release = resolve))
      let reached = () => {}
      const isHeld = new Promise<void>(resolve => (reached = resolve))
      let isHolding = false
      on('session.surfaces', async () => {
        if (!isHolding) return { value: isInteractive ? ['terminal'] : [] }
        reached()
        await gate
        return { value: isInteractive ? [] : ['terminal'] }
      })
      let entering: Promise<unknown> = Promise.resolve()
      const seen = await session($, on, {
        off: true,
        isInteractive,
        beforeStart: async () => {
          await handoffCommand($, PLUGIN, 'compact')
          isHolding = true
          entering = handoffPrompt($, PLUGIN, 'compact')
          await Promise.race([isHeld, entering])
        },
      })
      expect(seen.entered).toEqual([])
      release()
      await entering
      if (!isInteractive) {
        expect(beside(seen, '/handoff compact')).toEqual([[]])
        return
      }
      await begin($, handoffTurnText('compact'))
      const armed = await arm($, { shape: 'clear' })
      expect({ deny: armed.deny, named: named(armed.result) }).toEqual({ deny: undefined, named: 'compact' })
    })
  }
})
