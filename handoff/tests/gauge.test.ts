import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import type { Seen } from './harness'
import {
  CONTEXT, NEXT, HEADER, TELL, ROOT, FOLDER, SESSION_ID, FOLDER_IGNORE, session, begin, end, attempt, OPERATOR,
  command, prompt, switchLine, EARLIER, use, note
} from './harness'

describe('context guidance', () => {
  test('the line states the guidance for the window', async ($, on) => {
    await session($, on)
    const line = await switchLine($)
    // what claude itself does, not a command only the operator can type.
    expect(line).toContain(
      'Auto-handoff is ON: you may hand off on your own. To hand off, load the handoff skill with the Skill tool and follow it.',
    )
    expect(line).not.toContain('/handoff')
    expect(line).toContain('Around 400K tokens of context, a clean seam is a good time to hand off.')
    expect(line).toContain('65% of the window (650K) is the ceiling')
    expect(line).toContain("The operator's own requests for a handoff apply at any size.")
    expect(line).not.toContain('fresh context')
  })

  test('a smaller window halves the guidance', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 200_000 }
    const line = await switchLine($)
    expect(line).toContain('Around 100K tokens of context')
    expect(line).toContain('65% of the window (130K)')
  })

  test('off, the line says only the operator hands off, and to tell the operator past the ceiling', async ($, on) => {
    await session($, on, { off: true })
    expect(await switchLine($)).toBe(
      'Auto-handoff is OFF for this project: do not hand off on your own. The operator hands off by typing /handoff. ' +
        `Past 65% of the window (650K), ${TELL}.`,
    )
  })

  test('the floor is measured after a compaction, and the line shows it from the next one', async ($, on) => {
    const seen = await session($, on)
    await attempt($, seen)
    seen.usage = { window: 1_000_000, tokens: 112_000, percent: 11 }
    await begin($)
    const before = await switchLine($)
    await use($)
    // the line stays the same within a context, so the prompt cache holds.
    expect(await switchLine($)).toBe(before)
    expect((await command($, 'status')).text).toContain('A fresh context here started at 112K.')
    seen.usage = { window: 1_000_000, tokens: 400_000, percent: 40 }
    await use($)
    await attempt($, seen)
    expect(await switchLine($)).toContain('A fresh context here starts around 112K tokens.')
  })

  test('a turn that ends with no tool call measures the floor too', async ($, on) => {
    const seen = await session($, on)
    await attempt($, seen)
    seen.usage = { window: 1_000_000, tokens: 118_000, percent: 12 }
    await end($, await begin($))
    expect((await command($, 'status')).text).toContain('A fresh context here started at 118K.')
  })

  test('status shows the context against the guidance', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 230_000, percent: 23 }
    expect((await command($, 'status')).text).toBe(
      'Auto-handoff is ON: Claude may hand off on its own at a clean seam. The context is at 230K of 1000K tokens (23%); around 400K, a clean seam is a good time ' +
        'to hand off, and 65% (650K) is the ceiling.',
    )
  })

  test('at 65% a main-thread tool result carries the reminder, once', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 640_000, percent: 64 }
    expect(await note($)).toBeUndefined()
    seen.usage = { window: 1_000_000, tokens: 655_000, percent: 65 }
    expect(await note($)).toBe(
      "You're at 65% context usage. If it makes sense to, hand off at the next clean seam: load the handoff skill " +
        'with the Skill tool and follow it.',
    )
    expect(await note($)).toBeUndefined()
  })

  test('with auto-handoff off, the reminder says to tell the operator in plain words', async ($, on) => {
    const seen = await session($, on, { off: true })
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    expect(await note($)).toBe(`You're at 66% context usage, and auto-handoff is off. In your next message, ${TELL}.`)
  })

  test('at 70% comes the last call, once', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    await note($)
    seen.usage = { window: 1_000_000, tokens: 710_000, percent: 71 }
    expect(await note($)).toBe(
      "You're at 71% context usage: last call. An automatic compaction may come soon, and it keeps no retention hint. " +
        'Hand off at the next clean seam: load the handoff skill with the Skill tool and follow it.',
    )
    expect(await note($)).toBeUndefined()
  })

  test('a jump past 70% gives the last call alone', async ($, on) => {
    const seen = await session($, on, { off: true })
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 720_000, percent: 72 }
    expect(await note($)).toBe(
      "You're at 72% context usage: last call, and auto-handoff is off. An automatic compaction may come soon, " +
        `and it keeps no retention hint. In your next message, ${TELL}.`,
    )
    seen.usage = { window: 1_000_000, tokens: 730_000, percent: 73 }
    expect(await note($)).toBeUndefined()
  })

  test('the percent is worked out from the tokens when the engine gives none', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 668_000 }
    expect(await note($)).toContain("You're at 66% context usage.")
  })

  test("a subagent's tool result carries no reminder", async ($, on) => {
    const seen = await session($, on)
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    expect(await note($, 'agent-1')).toBeUndefined()
    expect(await note($)).toContain("You're at 66%")
  })

  test('a compaction re-arms the reminders', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    expect(await note($)).toContain("You're at 66%")
    await $.session.compact({ trigger: 'manual', instructions: 'the operator ran /compact', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    expect(await note($)).toContain("You're at 66%")
  })

  test('the session ending re-arms the reminders', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    await note($)
    await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
    expect(await note($)).toContain("You're at 66%")
  })

  test('a summary computed ahead of time re-arms nothing', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    await note($)
    await $.session.compact({ trigger: 'precompute', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    expect(await note($)).toBeUndefined()
  })
})

describe('the guidance figure', () => {
  // a fresh context here measured at `floor` tokens, then compacted again so
  // the line shows it; the window stays `window` throughout.
  async function measured($: Engine, seen: Seen, window: number, floor: number) {
    seen.usage = { window }
    await attempt($, seen)
    seen.usage = { window, tokens: floor, percent: Math.floor((floor / window) * 100) }
    await end($, await begin($))
    await attempt($, seen)
  }

  test('a 200K window with a floor near 110K: the line and status hold the figure at the ceiling', async ($, on) => {
    const seen = await session($, on)
    await measured($, seen, 200_000, 110_000)
    const line = await switchLine($)
    expect(line).toContain('Around 130K tokens of context, a clean seam is a good time to hand off. 65% of the window (130K) is the ceiling')
    expect(line).toContain('A fresh context here starts around 110K tokens.')
    expect((await command($, 'status')).text).toBe(
      'Auto-handoff is ON: Claude may hand off on its own at a clean seam. The context is at 110K of 200K tokens (55%); around 130K, a clean seam is a good time ' +
        'to hand off, and 65% (130K) is the ceiling. A fresh context here started at 110K.',
    )
  })

  test('a 1M window with a floor near 110K: the figure stays at 400K', async ($, on) => {
    const seen = await session($, on)
    await measured($, seen, 1_000_000, 110_000)
    const line = await switchLine($)
    expect(line).toContain('Around 400K tokens of context, a clean seam is a good time to hand off. 65% of the window (650K) is the ceiling')
    expect(line).toContain('A fresh context here starts around 110K tokens.')
    expect((await command($, 'status')).text).toBe(
      'Auto-handoff is ON: Claude may hand off on its own at a clean seam. The context is at 110K of 1000K tokens (11%); around 400K, a clean seam is a good time ' +
        'to hand off, and 65% (650K) is the ceiling. A fresh context here started at 110K.',
    )
  })

  test('a 400K window with a floor near 110K: the line and status put the figure at the floor plus 100K', async ($, on) => {
    const seen = await session($, on)
    await measured($, seen, 400_000, 110_000)
    const line = await switchLine($)
    expect(line).toContain('Around 210K tokens of context, a clean seam is a good time to hand off. 65% of the window (260K) is the ceiling')
    expect(line).toContain('A fresh context here starts around 110K tokens.')
    expect((await command($, 'status')).text).toBe(
      'Auto-handoff is ON: Claude may hand off on its own at a clean seam. The context is at 110K of 400K tokens (27%); around 210K, a clean seam is a good time ' +
        'to hand off, and 65% (260K) is the ceiling. A fresh context here started at 110K.',
    )
  })
})

// the session id after a /clear, which NEW_ID_AT_CLEAR gives.
const CLEARED_ID = 'session-2'

// the engine's session id: after a /clear, the conversation goes on under a
// new one. a test plugin's scope is its own, so the ids are written here.
const NEW_ID_AT_CLEAR: Plugin = {
  name: 'new-id-at-clear',
  tier: 'prepend',
  register(on) {
    let id = 'session-1'
    on('session.id', () => ({ value: id }))
    on('session.end', async (_$, e, next) => {
      const result = await next(e)
      if (e.reason === 'clear') id = 'session-2'
      return result
    })
  },
}

// the session id after an in-session /resume, which RESUMES_ANOTHER gives:
// the id of the session it returns to.
const RESUMED_ID = 'session-0'

// the engine's session id: after an in-session /resume, the conversation goes
// on under the id of the session it returns to, but only once the SessionStart
// "resume" hooks are done; while they run, the id is still the old one, and
// their input names the new one (measured live).
const RESUMES_ANOTHER: Plugin = {
  name: 'resumes-another',
  tier: 'prepend',
  register(on) {
    let id = 'session-1'
    on('session.id', () => ({ value: id }))
    on('classic.SessionStart', async (_$, e, next) => {
      const result = await next(e)
      if (e.source === 'resume') id = 'session-0'
      return result
    })
  },
}

// the session id after an in-session /branch, which BRANCHES gives: the new
// branch's own id.
const BRANCHED_ID = 'session-3'

// the engine's session id: after an in-session /branch, the conversation goes
// on under a new id, but only once the SessionStart "fork" hooks are done;
// while they run, the id is still the old one, and their input names the new
// one (measured live). a test plugin's scope is its own, so the ids are
// written here.
const BRANCHES: Plugin = {
  name: 'branches',
  tier: 'prepend',
  register(on) {
    let id = 'session-1'
    on('session.id', () => ({ value: id }))
    on('classic.SessionStart', async (_$, e, next) => {
      const result = await next(e)
      if (e.source === 'fork') id = 'session-3'
      return result
    })
  },
}

describe('the context gauge', () => {
  const NO_READING =
    "[Context gauge] No reading yet: no response has reported the context's size since the session started, was cleared, or was compacted."
  const READING = `${FOLDER}/context-${SESSION_ID}.json`

  function read($: Engine, agentId?: string) {
    return $.tool.call({ tool: CONTEXT, ...(agentId === undefined ? {} : { agentId }) } as Parameters<Engine['tool']['call']>[0])
  }

  // the gauge line the last prompt carried.
  async function line($: Engine, seen: Seen, origin: PromptOrigin = OPERATOR): Promise<string | undefined> {
    await prompt($, origin)
    return seen.contexts.at(-1)?.find(text => text.startsWith('[Context gauge]'))
  }

  function written(seen: Seen): Record<string, unknown> | null {
    const text = seen.files.get(READING)
    return text === undefined ? null : (JSON.parse(text) as Record<string, unknown>)
  }

  test('each prompt carries the reading Claude Code reports, and it follows the fill', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    expect(await line($, seen)).toBe('[Context gauge] 41% of the window used (412K of 1000K tokens).')
    seen.usage = { window: 200_000, tokens: 131_000, percent: 65 }
    expect(await line($, seen)).toBe('[Context gauge] 65% of the window used (131K of 200K tokens).')
  })

  test("a prompt from anywhere carries it: a task's notice, a plugin's message", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    expect(await line($, seen, { kind: 'task-notification' } as PromptOrigin)).toContain('41% of the window used')
    expect(await line($, seen, { kind: 'plugin', name: 'other' } as PromptOrigin)).toContain('41% of the window used')
  })

  test('with no percent from Claude Code, the gauge works it out and rounds down', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 668_900 }
    expect(await line($, seen)).toBe('[Context gauge] 66% of the window used (669K of 1000K tokens).')
  })

  test('before any response there is no reading', async ($, on) => {
    const seen = await session($, on)
    expect(await line($, seen)).toBe(NO_READING)
    seen.usage = { window: 0, tokens: 5_000 }
    expect(await line($, seen)).toBe(NO_READING)
  })

  test("after the handoff's compaction the continuation carries no reading, never the old figure", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    await attempt($, seen)
    expect(seen.submits.some(text => text.startsWith(HEADER))).toBe(true)
    // the test engine keeps reporting the old figure, the worst case: claude
    // code reports none, or 0, until the new context's first response.
    expect(seen.contexts.at(-1)).toContain(NO_READING)
    expect(seen.contexts.at(-1)?.join('\n')).not.toContain('70%')
    expect(await line($, seen)).toBe(NO_READING)
    // a response in the new context: its tool result takes the reading.
    seen.usage = { window: 1_000_000, tokens: 92_000, percent: 9 }
    await use($)
    expect(await line($, seen)).toBe('[Context gauge] 9% of the window used (92K of 1000K tokens).')
  })

  test("after the engine's own compaction there is no reading until a response gives one", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    await use($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    expect(await line($, seen)).toBe(NO_READING)
    const turnId = await begin($)
    seen.usage = { window: 1_000_000, tokens: 95_000, percent: 9 }
    await end($, turnId)
    expect(await line($, seen)).toContain('9% of the window used')
  })

  test("a subagent's compaction leaves the reading", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER, agentId: 'agent-1' } as Parameters<
      Engine['session']['compact']
    >[0])
    expect(await line($, seen)).toContain('41% of the window used')
  })

  // the gauge line of every prompt the engine was handed.
  function lines(seen: Seen): (string | undefined)[] {
    return seen.contexts.map(context => context.find(text => text.startsWith('[Context gauge]')))
  }

  // the operator types a prompt while a compaction runs.
  function typed($: Engine) {
    return $.prompt.submit({ text: 'typed during the compaction', origin: OPERATOR, wait: false } as Parameters<Engine['prompt']['submit']>[0])
  }

  test('an interrupt after a compaction in the turn takes no reading, though the turn had responses before it', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    const turnId = await begin($)
    await use($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    await $.turn.complete({
      answer: '',
      durationMs: 1,
      isAborted: true,
      turnId,
      reason: 'aborted',
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-haiku-4-5' },
    })
    expect(await line($, seen)).toBe(NO_READING)
  })

  test('a /clear during a compaction that does not happen keeps the mark the /clear set', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await use($)
    seen.during = () => $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.compact({ trigger: 'manual', instructions: 'the operator rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    expect(await line($, seen)).toBe(NO_READING)
  })

  test('a turn that ends with no response takes no reading: an interrupt after the handoff', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    await attempt($, seen)
    await end($, await begin($), 'aborted')
    expect(written(seen)).toMatchObject({ tokens: null, window: null, percent: null })
    expect(await line($, seen)).toBe(NO_READING)
  })

  test('a turn that ends with no response takes no reading: an api error after /compact', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    await use($)
    await $.session.compact({ trigger: 'manual', instructions: 'the operator rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    await end($, await begin($), 'error')
    expect(await line($, seen)).toBe(NO_READING)
  })

  test("a prompt typed during the handoff's compaction carries no reading, never the old figure", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    seen.during = () => typed($)
    await attempt($, seen)
    expect(seen.during).toBeUndefined()
    // the typed prompt alone: its row carried the continuation, so the
    // continuation's own copy was dropped.
    expect(lines(seen)).toEqual([NO_READING])
    expect(seen.rows.at(-1)).toContain(NEXT)
  })

  test("a prompt typed during the engine's compaction carries no reading", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    await use($)
    seen.during = () => typed($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    expect(lines(seen)).toEqual([NO_READING])
  })

  test('a compaction that does not happen gives the reading back', async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await use($)
    await $.session.compact({ trigger: 'manual', instructions: 'the operator rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    expect(await line($, seen)).toContain('41% of the window used')
  })

  test('a compaction that is rejected gives the reading back', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await use($)
    await $.session
      .compact({ trigger: 'manual', instructions: 'the operator rules', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
      .catch(() => undefined)
    expect(await line($, seen)).toContain('41% of the window used')
  })

  test("a handoff whose compaction does not happen gives the reading back", async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await use($)
    await attempt($, seen)
    expect(seen.submits.some(text => text.startsWith(HEADER))).toBe(false)
    expect(await line($, seen)).toContain('41% of the window used')
  })

  test('a handoff whose compaction is rejected gives the reading back', async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await use($)
    await attempt($, seen)
    expect(seen.submits.some(text => text.startsWith(HEADER))).toBe(false)
    expect(await line($, seen)).toContain('41% of the window used')
  })

  test('a compaction that does not happen keeps the mark an earlier one set', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    await use($)
    await $.session.compact({ trigger: 'manual', instructions: 'the operator rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    seen.compact = 'skip'
    await $.session.compact({ trigger: 'manual', instructions: 'the operator rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    expect(await line($, seen)).toBe(NO_READING)
  })

  test('after /clear there is no reading until a response gives one', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    expect(await line($, seen)).toBe(NO_READING)
    await use($)
    expect(await line($, seen)).toContain('41% of the window used')
  })

  test('the tool reads the context, with the guidance', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    const read1 = await read($)
    expect(read1.deny).toBeUndefined()
    expect(String(read1.result)).toBe(
      'The context is at 412K of 1000K tokens (41%). Around 400K, a clean seam is a good time to hand off; 65% (650K) is the ceiling.',
    )
    expect(seen.checks).toEqual([CONTEXT])
  })

  test('right after a compaction the tool has no reading either', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    await attempt($, seen)
    expect(String((await read($)).result)).toBe(NO_READING.replace('[Context gauge] ', ''))
  })

  test("a subagent is refused: the figures are the main session's", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    const refused = await read($, 'agent-1')
    expect(refused.deny).toContain('Only the main thread can read the context here')
    expect(refused.result).toBeUndefined()
  })

  test('a permission deny stops the tool', async ($, on) => {
    const seen = await session($, on, { check: 'deny' })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    const refused = await read($)
    expect(refused.deny).toContain('A permission rule denies this tool')
    expect(refused.result).toBeUndefined()
  })

  test('each main turn end writes the reading to a file for shell readers', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await end($, await begin($))
    expect(written(seen)).toMatchObject({ sessionId: SESSION_ID, tokens: 412_000, window: 1_000_000, percent: 41 })
    expect(typeof written(seen)?.at).toBe('string')
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
    seen.usage = { window: 1_000_000, tokens: 433_000, percent: 43 }
    await end($, await begin($))
    expect(written(seen)).toMatchObject({ tokens: 433_000, percent: 43 })
  })

  test('a compaction writes the file with no figures', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 700_000, percent: 70 }
    await end($, await begin($))
    expect(written(seen)).toMatchObject({ tokens: 700_000 })
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    expect(written(seen)).toMatchObject({ sessionId: SESSION_ID, tokens: null, window: null, percent: null })
  })

  test("a subagent's turn end writes nothing", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await end($, 'turn-sub', 'answer', 'agent-1')
    // the session start's file, with no figures.
    expect(written(seen)).toMatchObject({ tokens: null, window: null, percent: null })
  })

  test('a failed write is logged once a session, and the turn end goes on', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await end($, await begin($))
    await end($, await begin($))
    const lines = seen.logs.filter(text => text.startsWith('could not write the context reading for shell readers'))
    // the test engine words the failed write its own way.
    expect(lines).toHaveLength(1)
    expect(await line($, seen)).toContain('41% of the window used')
  })

  test('after /clear a failed write is logged again', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await end($, await begin($))
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await end($, await begin($))
    expect(seen.logs.filter(text => text.startsWith('could not write the context reading for shell readers'))).toHaveLength(2)
  })

  // a /clear goes on under a new session id, and no session.start fires
  // for it (the engine's types); the engine raises the classic SessionStart
  // "clear". the status line shows its dot only when the file for its
  // session id exists, so that file is written then, not at the first turn's
  // end. NEW_ID_AT_CLEAR gives the new id, as the engine does.
  test("a /clear writes the file for the conversation's new session id at once", { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await session($, on)
    const after = `${FOLDER}/context-${CLEARED_ID}.json`
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.files.has(after)).toBe(false)
    await $.classic.SessionStart({ source: 'clear', session_id: CLEARED_ID } as Parameters<Engine['classic']['SessionStart']>[0])
    expect(JSON.parse(seen.files.get(after) ?? 'null')).toMatchObject({ sessionId: CLEARED_ID, tokens: null, percent: null })
  })

  // an in-session /resume goes on under the id of the session it
  // returns to, and no session.start fires for it (measured live on Claude
  // Code 2.1.296); the engine raises the classic SessionStart "resume", whose
  // input names that id while the engine's own still names the old session.
  // as after a /clear, the file for the new id is written then, not at the
  // first turn's end. RESUMES_ANOTHER gives the ids, as the engine does.
  test("an in-session /resume writes the file for the resumed session's id at once", { plugins: [RESUMES_ANOTHER] }, async ($, on) => {
    const seen = await session($, on)
    const after = `${FOLDER}/context-${RESUMED_ID}.json`
    await $.session.end({ reason: 'resume', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.files.has(after)).toBe(false)
    await $.classic.SessionStart({ source: 'resume', session_id: RESUMED_ID } as Parameters<Engine['classic']['SessionStart']>[0])
    expect(JSON.parse(seen.files.get(after) ?? 'null')).toMatchObject({ sessionId: RESUMED_ID, tokens: null, percent: null })
  })

  // an in-session /branch goes on under a new id, and no session.start
  // fires for it; its session.end says "resume", and the engine raises the
  // classic SessionStart "fork", whose input names the new id while the
  // engine's own still names the old session (measured live on Claude Code
  // 2.1.296). as after a resume, the file for the new id is written then.
  // BRANCHES gives the ids, as the engine does.
  test("an in-session /branch writes the file for the branch's new id at once", { plugins: [BRANCHES] }, async ($, on) => {
    const seen = await session($, on)
    const after = `${FOLDER}/context-${BRANCHED_ID}.json`
    await $.session.end({ reason: 'resume', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.files.has(after)).toBe(false)
    await $.classic.SessionStart({ source: 'fork', session_id: BRANCHED_ID } as Parameters<Engine['classic']['SessionStart']>[0])
    expect(JSON.parse(seen.files.get(after) ?? 'null')).toMatchObject({ sessionId: BRANCHED_ID, tokens: null, percent: null })
  })

  // at a process's start the engine raises the classic SessionStart
  // before session.start (measured live: `claude -p --resume`), so the mod
  // does not know yet whether a person is at the prompt. it stays inert until
  // session.start says so: a print run that resumes a session writes no file.
  test('a print run that resumes a session writes no context file', async ($, on) => {
    const seen = await session($, on, {
      isInteractive: false,
      beforeStart: () => $.classic.SessionStart({ source: 'resume', session_id: SESSION_ID } as Parameters<Engine['classic']['SessionStart']>[0]),
    })
    expect([...seen.files.keys()].filter(path => path.includes('/context-'))).toEqual([])
  })

  test("the tool's guidance counts what a fresh context here starts at", async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 200_000, tokens: 150_000, percent: 75 }
    await attempt($, seen)
    seen.usage = { window: 200_000, tokens: 92_000, percent: 46 }
    await use($)
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    seen.usage = { window: 200_000, tokens: 95_000, percent: 47 }
    await use($)
    // half the window is 100K; the floor, 92K, plus 100K passes the ceiling.
    expect(String((await read($)).result)).toBe(
      'The context is at 95K of 200K tokens (47%). Around 130K, a clean seam is a good time to hand off; ' +
        '65% (130K) is the ceiling. A fresh context here starts around 92K tokens.',
    )
  })

  test('the line goes after what the prompt already carried', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await $.prompt.submit({ text: 'a prompt', origin: OPERATOR, wait: false, context: ['from a hook above'] } as Parameters<
      Engine['prompt']['submit']
    >[0])
    expect(seen.contexts.at(-1)).toEqual(['from a hook above', '[Context gauge] 41% of the window used (412K of 1000K tokens).'])
  })

  test('a session with no person at the prompt gets no gauge', async ($, on) => {
    const seen = await session($, on, { isInteractive: false })
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    expect(await line($, seen)).toBeUndefined()
    expect(seen.registered).toEqual([])
    expect((await read($)).deny).toBe('The auto-handoff plugin runs only in interactive sessions.')
    await end($, await begin($))
    expect(written(seen)).toBeNull()
  })
})
