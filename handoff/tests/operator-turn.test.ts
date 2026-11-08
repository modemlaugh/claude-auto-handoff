// the typed /handoff's own turn: the operator's permission waits for the
// turn that the command's own prompt starts. a turn that other input starts
// neither takes nor clears it, and a turn that another source started never
// gets it, even with the command's own prompt in it.
import { describe, expect, test } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import type { Seen } from './harness'
import { session, arm, begin, end, command, prompt, OPERATOR, SELF, typed, typedLive, handoffCommand, handoffPrompt, handoffTurnText } from './harness'

// input from another source that can start a turn while a /handoff waits.
const OTHERS: PromptOrigin[] = [{ kind: 'task-notification' }, { kind: 'peer' }, { kind: 'scheduled-trigger' }, { kind: 'channel', server: 'slack' }]
const NOTICE = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>'
const PEER: PromptOrigin = { kind: 'peer' }

// the operator was told that a /handoff did not hand off: a line shown to
// the operator (in the transcript or a toast) says the /handoff did not come
// through, and one says to type /handoff again. the wording and the channel
// are the mod's to choose.
function toldToRetype(seen: Seen): boolean {
  const shown = [...seen.logs, ...seen.toasts].filter(text => /\/handoff\b/.test(text))
  const isLost = shown.some(text => /\b(not|no|never)\b|n't\b/i.test(text))
  const isRetype = shown.some(text => /\btype\b/i.test(text) && /\bagain\b/i.test(text))
  return isLost && isRetype
}

// requirement tests: input that starts a turn between the /handoff's command
// and its own prompt. not reproduced live (the queue kept the two together
// in every run measured); the plugin must not depend on that order.
describe("the typed /handoff's own turn, with other input between the command and its prompt", () => {
  for (const origin of OTHERS) {
    test(`off, a turn that ${origin.kind} starts before the /handoff's own prompt takes nothing and clears nothing; the /handoff's own turn gets the permission`, async ($, on) => {
      await session($, on, { off: true })
      await handoffCommand($, OPERATOR, 'clear')
      await prompt($, origin, 'the build finished')
      const other = await begin($, 'the build finished')
      expect((await arm($, { shape: 'clear' })).deny).toContain('Auto-handoff is off')
      await end($, other)
      await handoffPrompt($, OPERATOR, 'clear')
      await begin($, handoffTurnText('clear'))
      const armed = await arm($, { shape: 'compact' })
      expect(armed.deny).toBeUndefined()
      expect(String(armed.result)).toContain('The operator named the shape: clear.')
    })
  }

  test("on, the /handoff's own turn after another source's turn hands off as the operator's, in the shape it named", async ($, on) => {
    await session($, on)
    await handoffCommand($, OPERATOR, 'clear')
    await prompt($, { kind: 'task-notification' }, NOTICE)
    await end($, await begin($, NOTICE))
    await handoffPrompt($, OPERATOR, 'clear')
    await begin($, handoffTurnText('clear'))
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('The operator named the shape: clear.')
    expect((await command($, 'status')).text).toContain('the operator asked for it')
  })

  test("off, a /handoff from a schedule keeps its permission for its own turn when another session's turn starts first", async ($, on) => {
    await session($, on, { off: true })
    const schedule: PromptOrigin = { kind: 'scheduled-trigger' }
    await handoffCommand($, schedule, 'compact')
    await prompt($, PEER, 'a message from another session')
    const other = await begin($, 'a message from another session')
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, other)
    await handoffPrompt($, schedule, 'compact')
    await begin($, handoffTurnText('compact'))
    const armed = await arm($, { shape: 'clear' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: compact.')
  })

  test("off, the operator's ordinary prompt that starts a turn before the /handoff's own prompt does not take the permission; the /handoff's own turn does", async ($, on) => {
    await session($, on, { off: true })
    await handoffCommand($)
    await prompt($, OPERATOR, 'and the notes too')
    const other = await begin($, 'and the notes too')
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, other)
    await handoffPrompt($)
    await begin($, handoffTurnText())
    expect((await arm($)).deny).toBeUndefined()
  })

  test("off, the mod's own prompt that starts a turn before the /handoff's own prompt does not take the permission; the /handoff's own turn does", async ($, on) => {
    await session($, on, { off: true })
    await handoffCommand($)
    await prompt($, SELF, 'a message of the mod')
    const other = await begin($, 'The auto-handoff plugin sent a message:\na message of the mod')
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, other)
    await handoffPrompt($)
    await begin($, handoffTurnText())
    expect((await arm($)).deny).toBeUndefined()
  })

  // the command's line and its transcript form are public text: a prompt
  // that copies either, with no command set by the engine, is not the
  // command's own, whoever sent it, the operator's own sender included.
  const copies: [PromptOrigin, string][] = [
    [PEER, '/handoff clear'],
    [{ kind: 'task-notification' }, handoffTurnText('clear')],
    [OPERATOR, '/handoff clear'],
    [OPERATOR, handoffTurnText('clear')],
  ]
  for (const [origin, text] of copies) {
    test(`off, a ${origin.kind} prompt that copies ${text.startsWith('/') ? "the command's line" : "the command's transcript form"}, with no command, takes nothing; the /handoff's own turn gets the permission and its shape`, async ($, on) => {
      await session($, on, { off: true })
      await handoffCommand($, OPERATOR, 'clear')
      await prompt($, origin, text)
      const other = await begin($, text)
      expect((await arm($, { shape: 'clear' })).deny).toContain('Auto-handoff is off')
      await end($, other)
      await handoffPrompt($, OPERATOR, 'clear')
      await begin($, handoffTurnText('clear'))
      const armed = await arm($, { shape: 'compact' })
      expect(armed.deny).toBeUndefined()
      expect(String(armed.result)).toContain('The operator named the shape: clear.')
    })
  }

  test('off, a later /handoff replaces a waiting one, with its own origin and shape', async ($, on) => {
    await session($, on, { off: true })
    await handoffCommand($, OPERATOR, 'clear')
    await handoffCommand($, PEER, 'compact')
    await handoffPrompt($, PEER, 'compact')
    await begin($, handoffTurnText('compact'))
    const armed = await arm($, { shape: 'clear' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: compact.')
  })
})

// the orders measured live (Claude Code 2.1.316), with the hooks
// overlapping as they did there.
describe("the typed /handoff's own turn, in the orders measured live", () => {
  // a /handoff typed while a turn runs waits for that turn's end: its
  // command and its own prompt run there, while the mod's state still names
  // the ending turn.
  test("off, a /handoff typed while a turn runs gives that turn nothing; the turn its own prompt starts gets the permission and its shape", async ($, on) => {
    const seen = await session($, on, { off: true })
    const running = await begin($, 'run the build')
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    seen.atTurnEnd = () => typed($, OPERATOR, 'compact')
    await end($, running)
    await begin($, handoffTurnText('compact'))
    const armed = await arm($, { shape: 'clear' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: compact.')
  })

  // the send-now key on a queued /handoff ends the running turn as aborted
  // (its foreground command goes on in the background); then come the
  // command and its own prompt, which starts its own turn.
  test("off, a /handoff sent with the send-now key gives the turn it ended nothing; its own turn gets the permission", async ($, on) => {
    const seen = await session($, on, { off: true })
    await prompt($, { kind: 'task-notification' }, NOTICE)
    const running = await begin($, NOTICE)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    seen.atTurnEnd = () => typed($, OPERATOR, 'compact')
    await end($, running, 'aborted')
    await begin($, handoffTurnText('compact'))
    const armed = await arm($, { shape: 'clear' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: compact.')
  })

  // the command's own prompt begins inside the command's run, and the turn
  // it starts begins before the mod's prompt hook has returned (as some live
  // runs showed).
  test("off, the /handoff's own turn gets the permission when it starts before the prompt's hooks have returned", async ($, on) => {
    const seen = await session($, on, { off: true })
    await typedLive($, seen, { args: 'clear', isTurnInside: true })
    const armed = await arm($, { shape: 'compact' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: clear.')
  })

  // the same, with the turn beginning after the prompt entered (as other
  // live runs showed).
  test("off, the /handoff's own turn gets the permission when it starts after the prompt entered", async ($, on) => {
    const seen = await session($, on, { off: true })
    await typedLive($, seen, { args: 'clear', isTurnInside: false })
    const armed = await arm($, { shape: 'compact' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: clear.')
  })

  // a task's notice queued behind the /handoff is delivered into the
  // /handoff's own turn.
  test("off, a notice delivered into the /handoff's own turn leaves the permission there", async ($, on) => {
    await session($, on, { off: true })
    await typed($, OPERATOR, 'compact')
    const its = await begin($, handoffTurnText('compact'))
    await prompt($, { kind: 'task-notification' }, NOTICE, its)
    const armed = await arm($, { shape: 'clear' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: compact.')
  })

  // a task's notice queued ahead of the /handoff runs its whole turn first,
  // and the /handoff's command comes after that turn ends.
  test("off, a notice's turn that runs before the /handoff's command gets nothing; the /handoff's own turn gets the permission", async ($, on) => {
    await session($, on, { off: true })
    await prompt($, { kind: 'task-notification' }, NOTICE)
    const other = await begin($, NOTICE)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, other)
    await typed($, OPERATOR, 'compact')
    await begin($, handoffTurnText('compact'))
    expect((await arm($)).deny).toBeUndefined()
  })
})

// not seen live, with the default queue or the send-now key (which ends the
// running turn instead); the declarations allow any prompt to come with the
// id of a running turn. that turn was started by other input, so it gets
// nothing, and the operator is told.
describe("a /handoff's own prompt that comes into a running turn", () => {
  for (const [starter, text] of [[{ kind: 'task-notification' }, NOTICE], [OPERATOR, 'run the build']] as [PromptOrigin, string][]) {
    test(`off, into a turn ${starter.kind === 'composer' ? "the operator's own prompt" : 'a notice'} started: that turn gets nothing, before or after it, and the operator is told`, async ($, on) => {
      const seen = await session($, on, { off: true })
      await prompt($, starter, text)
      const running = await begin($, text)
      expect((await arm($)).deny).toContain('Auto-handoff is off')
      await handoffCommand($, OPERATOR, 'clear')
      await handoffPrompt($, OPERATOR, 'clear', 'handoff', { turnId: running })
      expect((await arm($, { shape: 'clear' })).deny).toContain('Auto-handoff is off')
      expect(toldToRetype(seen)).toBe(true)
    })
  }

  test("on, into a turn a notice started: a handoff there is claude's own, in claude's shape, and the operator is told", async ($, on) => {
    const seen = await session($, on)
    await prompt($, { kind: 'task-notification' }, NOTICE)
    const running = await begin($, NOTICE)
    await handoffCommand($, OPERATOR, 'clear')
    await handoffPrompt($, OPERATOR, 'clear', 'handoff', { turnId: running })
    expect(String((await arm($, { shape: 'compact' })).result)).not.toContain('The operator named')
    expect((await command($, 'status')).text).not.toContain('the operator asked for it')
    expect(toldToRetype(seen)).toBe(true)
  })

  test("off, after the /handoff's own prompt came into a running turn, no later turn gets the permission", async ($, on) => {
    await session($, on, { off: true })
    await prompt($, { kind: 'task-notification' }, NOTICE)
    const running = await begin($, NOTICE)
    await handoffCommand($)
    await handoffPrompt($, OPERATOR, '', 'handoff', { turnId: running })
    await end($, running)
    await prompt($, OPERATOR, 'carry on')
    await begin($, 'carry on')
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })
})

describe("a /handoff whose own prompt does not enter", () => {
  // measured live (Claude Code 2.1.316): a settings UserPromptSubmit hook's
  // block reaches the mod's prompt hook as a drop, and no turn starts.
  for (const args of ['', 'clear', 'compact']) {
    test(`/handoff${args === '' ? '' : ` ${args}`} dropped beneath the mod: the operator is told, and no later turn gets the permission`, async ($, on) => {
      const seen = await session($, on, { off: true })
      await handoffCommand($, OPERATOR, args)
      const dropped = await handoffPrompt($, OPERATOR, args, 'handoff', { text: `/handoff ${args} DROP`.replace('  ', ' ') })
      expect(dropped.drop).toBeDefined()
      expect(toldToRetype(seen)).toBe(true)
      await prompt($, OPERATOR, 'something else')
      await begin($, 'something else')
      expect((await arm($)).deny).toContain('Auto-handoff is off')
    })
  }

  test("a /handoff's own prompt dropped on its way into a running turn: the operator is told, and that turn gets nothing", async ($, on) => {
    const seen = await session($, on, { off: true })
    const running = await begin($, 'run the build')
    await handoffCommand($, OPERATOR, 'compact')
    const dropped = await handoffPrompt($, OPERATOR, 'compact', 'handoff', { turnId: running, text: '/handoff compact DROP' })
    expect(dropped.drop).toBeDefined()
    expect(toldToRetype(seen)).toBe(true)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  // only the /handoff's own prompt: another prompt dropped while a /handoff
  // waits says nothing about the /handoff, which still gets its own turn.
  for (const origin of [OPERATOR, PEER]) {
    test(`off, a ${origin.kind} prompt dropped while a /handoff waits raises no such notice; the /handoff's own turn gets the permission and its shape`, async ($, on) => {
      const seen = await session($, on, { off: true })
      await handoffCommand($, OPERATOR, 'clear')
      expect((await prompt($, origin, 'something else DROP')).drop).toBeDefined()
      expect(toldToRetype(seen)).toBe(false)
      await handoffPrompt($, OPERATOR, 'clear')
      await begin($, handoffTurnText('clear'))
      const armed = await arm($, { shape: 'compact' })
      expect(armed.deny).toBeUndefined()
      expect(String(armed.result)).toContain('The operator named the shape: clear.')
    })
  }

  test('a /handoff whose own prompt enters raises no such notice', async ($, on) => {
    const seen = await session($, on, { off: true })
    await typed($, OPERATOR, 'clear')
    await begin($, handoffTurnText('clear'))
    expect(toldToRetype(seen)).toBe(false)
  })
})

// the module's prompt hook marks the waiting grant as the /handoff's own
// prompt passes it. when that write fails, the engine skips the hook, and
// the prompt goes on as it came: it reaches claude, but its turn does not
// take the grant. the operator is told, and a /handoff typed again asks
// again.
describe("a /handoff whose grant cannot be marked", () => {
  test("off, the grant's mark fails: the operator is told to type /handoff again, its own turn does not get the permission, and a /handoff typed again does", async ($, on) => {
    let isRefusing = true
    on('state.set', { plugin: 'auto-handoff', key: 'grant' }, async (_$, e, next) => {
      if (isRefusing && (e.value as { isEntering?: boolean } | null)?.isEntering === true) return { deny: 'the write failed in the test' } as never
      return next(e)
    })
    const seen = await session($, on, { off: true })
    await handoffCommand($, OPERATOR, 'compact')
    expect((await handoffPrompt($, OPERATOR, 'compact')).drop).toBeUndefined()
    expect(toldToRetype(seen)).toBe(true)
    const its = await begin($, handoffTurnText('compact'))
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, its)
    isRefusing = false
    await typed($, OPERATOR, 'compact')
    await begin($, handoffTurnText('compact'))
    const armed = await arm($, { shape: 'clear' })
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('The operator named the shape: compact.')
  })
})
