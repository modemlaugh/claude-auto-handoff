// the clear shape: claude, or the operator, picks clear or compact; a
// clear-shaped handoff requests /clear at its turn end and the cleared
// conversation gets the continuation, or compacts instead when it cannot
// clear cleanly, and says why.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On } from 'claude-code'
import {
  OWN, NOT_FOR_YOU, TOOL, HINT, NEXT, HEADER, FOLDER, ROOT, SESSION_ID, TRANSCRIPT, SCOUT, OPERATOR, IN_FLIGHT, HOLD, session, arm, begin, end, flush, prompt,
  refuse, settle, switchLine, turnEnd, goalRow, typed, drain, ESC_BEFORE_COMPACTION,
} from './harness'
import type { Options, Seen } from './harness'

const CLEARED_ID = 'session-2'
const CLEARED = 'You are on the other side of a handoff: this session was just cleared.'
const AGAIN = 'Your /goal was set again with the same condition; act on this continuation first, in this turn, then go on with the goal.'
const MARK = `${FOLDER}/cleared-for-handoff.json`
const GOAL_A = 'a.txt and b.txt exist in this folder'
const GOAL_B = 'the report is written to report.md'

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

// a session whose transcript exists and holds no goal record, unless the
// options give it other rows.
function start($: Engine, on: On, options: Options = {}) {
  return session($, on, { ...options, files: { [TRANSCRIPT]: '', ...options.files } })
}

// the engine runs the /clear the mod requested: the session ends, and the
// conversation goes on under a new id from its SessionStart "clear", whose
// result the test reads.
async function engineClears($: Engine) {
  await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
  const started = await $.classic.SessionStart({
    source: 'clear',
    session_id: CLEARED_ID,
    transcript_path: `${TRANSCRIPT}.cleared`,
    cwd: ROOT,
  } as Parameters<Engine['classic']['SessionStart']>[0])
  await flush($)
  return started
}

// a turn that arms a clear and ends, with the Stop input the engine raises.
async function armedClear($: Engine, extra: Record<string, unknown> = {}, stop: Parameters<typeof turnEnd>[1] = {}) {
  const turnId = await begin($)
  const armed = await arm($, { shape: 'clear', ...extra })
  await turnEnd($, stop)
  await end($, turnId)
  return armed
}

function fallbacks(seen: Seen): string[] {
  return seen.logs.filter(line => line.startsWith('compacting instead of clearing: '))
}

describe('the shape', () => {
  test('the tool takes a shape, clear or compact; any other value is refused', async ($, on) => {
    const seen = await start($, on)
    await begin($)
    expect((await arm($, { shape: 'fresh' })).deny).toContain('shape must be clear or compact')
    expect((await arm($, { shape: 7 })).deny).toContain('shape must be clear or compact')
    const clear = String((await arm($, { shape: 'clear' })).result)
    expect(clear).toContain('When the turn ends, the session clears')
    expect(clear).toContain('it compacts instead, with your retention hint')
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('the session compacts with your retention hint')
    const schema = seen.registered[0]?.inputSchema as { properties: Record<string, { enum?: string[] }>; required: string[] }
    expect(schema.properties.shape?.enum).toEqual(['clear', 'compact'])
  })

  test('a compact needs a retention hint; a clear arms without one', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    expect((await $.tool.call({ tool: TOOL, continuation_prompt: NEXT })).deny).toContain('retention_hint must be a non-empty string')
    expect((await $.tool.call({ tool: TOOL, shape: 'compact', continuation_prompt: NEXT })).deny).toContain('retention_hint')
    const clear = await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })
    expect(clear.deny).toBeUndefined()
    expect(String(clear.result)).toContain('it compacts instead, without a retention hint')
    // a hint given with a clear is still checked.
    expect((await arm($, { shape: 'clear', retention_hint: 'x'.repeat(4001) })).deny).toContain('the limit is 4000')
    await turnEnd($)
    await end($, turnId)
    expect(seen.ran).toEqual(['clear'])
  })

  test("/handoff clear and /handoff compact name the shape over claude's; a bare /handoff leaves it to claude", async ($, on) => {
    const seen = await start($, on)
    await typed($, OPERATOR, ' Clear ')
    let turnId = await begin($)
    const named = String((await arm($, { shape: 'compact' })).result)
    expect(named).toContain('The operator named the shape: clear.')
    // a re-arm in that turn keeps it.
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('the session clears')
    await turnEnd($)
    await end($, turnId)
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([])

    await engineClears($)
    await typed($, OPERATOR, 'compact')
    turnId = await begin($)
    expect(String((await arm($, { shape: 'clear' })).result)).toContain('The operator named the shape: compact.')
    await turnEnd($)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.ran).toEqual(['clear'])

    await typed($)
    turnId = await begin($)
    expect(String((await arm($, { shape: 'clear' })).result)).not.toContain('The operator named')
    await turnEnd($)
    await end($, turnId)
    expect(seen.ran).toEqual(['clear', 'clear'])
  })

  test("a compact the operator named needs the hint, and the refusal says the operator named it", async ($, on) => {
    await start($, on)
    await typed($, OPERATOR, 'compact')
    await begin($)
    expect((await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })).deny).toBe(
      'retention_hint must be a non-empty string. The operator named the shape: compact, which needs one.',
    )
    expect((await $.tool.call({ tool: TOOL, continuation_prompt: NEXT })).deny).toContain('which needs one')
    expect((await $.tool.call({ tool: TOOL, shape: 'compact', continuation_prompt: NEXT })).deny).toBe('retention_hint must be a non-empty string.')
  })
})

describe('the named shape across a retry and a hold-over', () => {
  test("the retry of the operator's failed /handoff clear keeps the named shape", async ($, on) => {
    const seen = await start($, on, { compact: 'skip' })
    await typed($, OPERATOR, 'clear')
    const turnId = await begin($)
    await arm($)
    // no Stop input: the clear compacts instead, and the compaction is vetoed.
    await end($, turnId)
    // the retry goes a few seconds after the turn end, once no turn runs.
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    const asked = seen.submits.find(text => text.startsWith('The handoff failed')) ?? ''
    expect(asked.endsWith('Keep the shape: clear. (Failure 1 of at most 10 in a row.)')).toBe(true)
    seen.compact = 'compacted'
    await begin($, asked)
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('The operator named the shape: clear.')
  })

  test('a handoff held for the turn that won keeps the named shape at a re-arm', { plugins: [IN_FLIGHT] }, async ($, on) => {
    await start($, on)
    await typed($, OPERATOR, 'clear')
    const turnId = await begin($)
    await arm($)
    await refuse($)
    await end($, turnId)
    await begin($, 'the input that came in first')
    expect(String((await arm($, { shape: 'compact' })).result)).toContain('The operator named the shape: clear.')
  })
})

describe('a clear crossing', () => {
  test('a clear-shaped arm requests /clear at its turn end without awaiting it, and compacts nothing', async ($, on) => {
    const seen = await start($, on)
    // the engine runs the /clear only once the session is idle: a turn end
    // that awaited it would never end.
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const later = (async () => {
      for (let i = 0; i < 50; i++) await flush($)
      return 'the turn end is still waiting'
    })()
    expect(await Promise.race([end($, turnId).then(() => 'ended'), later])).toBe('ended')
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([])
    expect(seen.logs).toContain('clearing; the continuation goes to the cleared conversation.')
    // the engine runs the /clear once the session is idle: left hanging, it
    // would be rejected as the test ends, and taken for a refused one.
    seen.finishClear()
    await flush($)
    expect(fallbacks(seen)).toEqual([])
  })

  test('an Esc in the arming turn of a clear hands back with /clear in the prompt box, and clears nothing', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    // a clear with no hint: the hand-back has none to show.
    expect((await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })).deny).toBeUndefined()
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([])
    expect(seen.fills).toEqual(['/clear'])
    expect(seen.logs).toContain('continuation prompt:')
    expect(seen.logs).not.toContain('retention hint:')
  })

  // once the mod compacts a clear instead, a hand-back offers that compaction,
  // with the hint if the arm gave one, never the clear the mod refused.
  for (const each of [
    { with: 'with a hint', args: { retention_hint: HINT }, fill: `/compact ${HINT}`, step: '/compact with the retention hint' },
    { with: 'with no hint', args: {}, fill: '/compact', step: '/compact' },
  ]) {
    test(`an Esc after the mod chose to compact a clear instead hands back with /compact in the prompt box, ${each.with}`, { plugins: [ESC_BEFORE_COMPACTION] }, async ($, on) => {
      const seen = await start($, on)
      const turnId = await begin($)
      expect((await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT, ...each.args })).deny).toBeUndefined()
      await turnEnd($, { mode: 'plan' })
      await end($, turnId)
      await settle($, () => seen.fills.length > 0)
      expect(fallbacks(seen)).toEqual(['compacting instead of clearing: the session is in plan mode, which a clear does not keep.'])
      expect(seen.ran).toEqual([])
      expect(seen.compacts).toEqual([])
      expect(seen.fills).toEqual([each.fill])
      expect(seen.logs).toContain(`The prompt box holds ${each.step}; send the continuation prompt after it.`)
    })
  }

  test('the continuation reaches the cleared conversation only at the SessionStart "clear" that follows, and shows in the transcript', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    expect(seen.submits).toEqual([])
    const started = await engineClears($)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).toBe(
      `${CLEARED} Nothing of the earlier conversation is in this context: only what follows, and what is on disk. ` +
        `What follows is the continuation prompt you wrote for yourself before the clear:\n\n${NEXT}`,
    )
    expect(started.additionalContext ?? []).toEqual([])
    const at = seen.logs.indexOf('cleared; the continuation prompt:')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(seen.logs[at + 1]).toBe(NEXT)
    // it entered once: nothing is owed, so the next input's row carries
    // nothing, and a later operator's /clear sends nothing.
    await prompt($, OPERATOR, 'a later prompt')
    expect(seen.rows.find(row => row.startsWith('a later prompt'))).toBe('a later prompt')
    await engineClears($)
    expect(seen.submits).toHaveLength(1)
  })

  test("an operator's /clear with nothing owed sends nothing", async ($, on) => {
    const seen = await start($, on)
    await end($, await begin($))
    const started = await engineClears($)
    expect(seen.submits).toEqual([])
    expect(started.additionalContext ?? []).toEqual([])
    expect(seen.logs.some(line => line.startsWith('cleared;'))).toBe(false)
    expect(seen.files.has(MARK)).toBe(false)
  })

  test('a handoff that compacted, then an operator\'s /clear, sends nothing more', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await arm($)
    await turnEnd($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toHaveLength(1)
    await engineClears($)
    expect(seen.submits).toHaveLength(1)
  })

  test('a line over 2000 characters goes to the transcript in rows of 2000', async ($, on) => {
    const seen = await start($, on)
    const line = `${'abcdefghij'.repeat(450)}\u{1F600}end`
    await armedClear($, { continuation_prompt: line })
    await engineClears($)
    const at = seen.logs.indexOf('cleared; the continuation prompt:')
    const rows = seen.logs.slice(at + 1, at + 4)
    expect(rows.map(row => [...row].length)).toEqual([2000, 2000, 504])
    expect(rows.join('')).toBe(line)
  })

  test('after a clear crossing: the context file for the new id, the gauge floor measured again, and the clear mark', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    // a compaction, and the first reading after it: a fresh context here starts at 110K.
    seen.usage = { window: 400_000, tokens: 300_000, percent: 75 }
    let turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    seen.usage = { window: 400_000, tokens: 110_000, percent: 27 }
    await end($, await begin($))
    expect(await switchLine($)).not.toContain('A fresh context here starts around')

    seen.usage = { window: 400_000, tokens: 250_000, percent: 62 }
    turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await end($, turnId)
    expect(typeof (JSON.parse(seen.files.get(MARK) ?? '{}') as { at?: unknown }).at).toBe('number')
    await engineClears($)
    expect(JSON.parse(seen.files.get(`${FOLDER}/context-${CLEARED_ID}.json`) ?? 'null')).toMatchObject({ sessionId: CLEARED_ID, tokens: null })
    // the line takes up the floor measured before the clear, as after a compaction,
    expect(await switchLine($)).toContain('A fresh context here starts around 110K tokens.')
    // and the first reading after the clear measures a new one, which the next crossing shows.
    seen.usage = { window: 400_000, tokens: 60_000, percent: 15 }
    await end($, await begin($))
    seen.usage = { window: 400_000, tokens: 300_000, percent: 75 }
    turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(await switchLine($)).toContain('A fresh context here starts around 60K tokens.')
  })

  test('a /clear that has not ended the session 30 seconds after the request compacts instead, and says why', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    await armedClear($)
    await seen.clock.advance(29_000)
    await flush($)
    expect(seen.compacts).toEqual([])
    await seen.clock.advance(1_000)
    await settle($, () => seen.submits.length === 1)
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: no clear followed the request.'])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: no clear followed the request. `)).toBe(true)
  })

  test('a clear that ends the session in time is not taken for a refused one', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    await engineClears($)
    await seen.clock.advance(60_000)
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toHaveLength(1)
  })

  test('a continuation that never enters after a clear: claude is told to tell the operator and wait, not to go on from a summary', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    seen.refuse = 10
    await engineClears($)
    await drain(seen)
    await flush($)
    expect(seen.drops).toHaveLength(10)
    expect(seen.submits).toEqual([
      'Your continuation prompt could not be delivered after the clear (10 failures in a row). ' +
        'The operator has it in the transcript. Tell the operator in your next message, and wait for the operator.',
    ])
  })

  test('a refused /clear compacts instead, and says why', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'refused'
    await armedClear($)
    await settle($, () => seen.submits.length === 1)
    expect(fallbacks(seen)).toHaveLength(1)
    expect(fallbacks(seen)[0]).toMatch(/^compacting instead of clearing: the \/clear was refused: /)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: the /clear was refused: `)).toBe(true)
  })
})

// each case where the mod cannot clear cleanly: it compacts with the hint,
// and the transcript says why in one line.
describe('compacting instead of clearing', () => {
  // `why` is the line's reason, or a pattern for it where the test engine's own words end it.
  const cases: { when: string; why: string | RegExp; run: ($: Engine, seen: Seen) => Promise<unknown> }[] = [
    {
      when: 'the turn ended in an error',
      why: 'the turn ended as error',
      run: async $ => {
        const turnId = await begin($)
        await arm($, { shape: 'clear' })
        await end($, turnId, 'error')
      },
    },
    {
      // nothing is on its way: the input came into the turn.
      when: 'a prompt was typed over the arming turn',
      why: 'a prompt came into the arming turn, and a clear would wipe that exchange',
      run: async $ => {
        const turnId = await begin($)
        await arm($, { shape: 'clear' })
        await prompt($, OPERATOR, 'one more thing', turnId)
        await turnEnd($)
        await end($, turnId)
      },
    },
    {
      when: 'another turn started first',
      why: 'input is on its way, and a clear would leave it in the old conversation',
      run: async $ => {
        const turnId = await begin($)
        await arm($, { shape: 'clear' })
        await turnEnd($)
        await begin($, 'a queued prompt')
        await end($, turnId)
      },
    },
    {
      when: 'no Stop input came at the turn end',
      why: 'the mod saw no Stop input at this turn end',
      run: async $ => {
        const turnId = await begin($)
        await arm($, { shape: 'clear' })
        await end($, turnId)
      },
    },
    {
      when: 'the Stop input lacks the background work',
      why: 'the Stop input does not list the background work, so the mod cannot tell what a clear would end',
      run: $ => armedClear($, {}, { tasks: null }),
    },
    {
      when: 'the Stop input lacks the scheduled tasks',
      why: 'the Stop input does not list the background work, so the mod cannot tell what a clear would end',
      run: $ => armedClear($, {}, { crons: null }),
    },
    {
      when: 'a background subagent or a workflow runs',
      why: 'background work a clear can end is running (subagent, workflow)',
      run: $ => armedClear($, {}, { tasks: ['shell', 'subagent', 'monitor', 'workflow'] }),
    },
    {
      when: 'a subagent is at work',
      why: '1 subagent is still running: scan the logs. A clear can end its work',
      run: async ($, seen) => {
        seen.agents = [SCOUT]
        await armedClear($)
      },
    },
    {
      when: 'the session is in plan mode',
      why: 'the session is in plan mode, which a clear does not keep',
      run: $ => armedClear($, {}, { mode: 'plan' }),
    },
    {
      when: 'the transcript cannot be read',
      why: "the transcript could not be read for the /goal's state (exit 3)",
      run: async ($, seen) => {
        seen.files.delete(TRANSCRIPT)
        await armedClear($)
      },
    },
    {
      when: 'no command can run on the host',
      // the test engine skips a hook that throws, so the call fails with the engine's words, not the test's.
      why: /^compacting instead of clearing: the transcript could not be read for the \/goal's state: \S.*\.$/,
      run: async ($, seen) => {
        seen.isProcessBroken = true
        await armedClear($)
      },
    },
    {
      when: "the latest goal record's shape is unknown",
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        const odd = JSON.parse(goalRow('check', GOAL_A)) as { attachment: Record<string, unknown> }
        odd.attachment.verdict = 'impossible'
        seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), JSON.stringify(odd)].join('\n'))
        await armedClear($)
      },
    },
    {
      when: 'a row names the goal_status type after the latest goal record',
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), '{"type":"system","goal":{"type":"goal_status","met":true}}'].join('\n'))
        await armedClear($)
      },
    },
    {
      when: 'a live goal did not block a turn end it checked',
      why: 'the /goal did not block this turn end, so it may have been met just now',
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
        await armedClear($)
      },
    },
    {
      when: "a /goal's check names another condition than the latest record",
      why: "the /goal's check at this turn end does not match the transcript's latest goal record",
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, goalRow('set', GOAL_A))
        seen.stopBlock = `[${GOAL_B}]: report.md is missing.`
        await armedClear($)
      },
    },
  ]
  for (const each of cases) {
    test(`when ${each.when}`, async ($, on) => {
      const seen = await start($, on, { files: { [TRANSCRIPT]: '{"type":"user"}' } })
      await each.run($, seen)
      await flush($)
      if (typeof each.why === 'string') expect(fallbacks(seen)).toEqual([`compacting instead of clearing: ${each.why}.`])
      else {
        expect(fallbacks(seen)).toHaveLength(1)
        expect(fallbacks(seen)[0]).toMatch(each.why)
      }
      expect(seen.ran).toEqual([])
      expect(seen.compacts).toEqual([OWN])
      // the continuation's opening line tells claude too: its own
      // prompt still says clear.
      await settle($, () => seen.submits.length === 1)
      const reason = fallbacks(seen)[0]?.slice('compacting instead of clearing: '.length) ?? ''
      expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: ${reason} `)).toBe(true)
      expect(seen.submits[0]?.endsWith(`What follows is the continuation prompt you wrote for yourself before the compaction:\n\n${NEXT}`)).toBe(true)
    })
  }

  test('background shell commands, monitors and scheduled tasks do not stop a clear', async ($, on) => {
    const seen = await start($, on)
    await armedClear($, {}, { tasks: ['shell', 'monitor'], crons: 2 })
    expect(fallbacks(seen)).toEqual([])
    expect(seen.ran).toEqual(['clear'])
  })

  test("a clear held over for the turn that won compacts at that turn's end: that exchange stays in the next context", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await refuse($)
    await turnEnd($)
    const won = await begin($, 'the input that came in first')
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes('started a turn first'))).toBe(true)
    await turnEnd($)
    await end($, won)
    await flush($)
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: input is on its way, and a clear would leave it in the old conversation.'])
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    // the reason outlives the hold: the continuation at the end of the turn that won still says it.
    await settle($, () => seen.submits.length === 1)
    expect(
      seen.submits[0]?.startsWith(
        `${HEADER} It was armed as a clear, and the mod compacted instead: input is on its way, and a clear would leave it in the old conversation. `,
      ),
    ).toBe(true)
  })

  test('a clear with no hint that compacts instead compacts without one', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([NOT_FOR_YOU])
    expect(seen.submits).toHaveLength(1)
  })
})

describe('a clear under a /goal', () => {
  test("a live goal is set again with the latest record's exact condition, and the continuation goes with the goal's first turn", { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    // the last row quotes a record's text, as a tool call that greps for it
    // would: inside a JSON string the quotes are escaped, so it is no record.
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('check', GOAL_A), '{"type":"user","text":"\\"attachment\\":{\\"type\\":\\"goal_status\\""}'].join('\n'))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    await armedClear($)
    expect(seen.ran).toEqual(['clear'])
    expect(seen.logs).toContain('clearing; the continuation goes to the cleared conversation, and the /goal is set again.')
    const started = await engineClears($)
    expect(seen.ran).toEqual(['clear', `goal ${GOAL_A}`])
    expect(seen.submits).toEqual([])
    expect((started.additionalContext ?? []).join('')).toBe(
      `${CLEARED} ${AGAIN} Nothing of the earlier conversation is in this context: only what follows, and what is on disk. ` +
        `What follows is the continuation prompt you wrote for yourself before the clear:\n\n${NEXT}`,
    )
    expect(seen.logs).toContain('cleared; the /goal is set again; the continuation prompt:')
  })

  test('a /goal that cannot be set again after the clear: a message starts the turn and says so', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    seen.isGoalRefused = true
    await armedClear($)
    const started = await engineClears($)
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits).toEqual([
      "Your /goal could not be set again after the handoff's clear, so it is not set. Act on the continuation prompt " +
        'in your context, and tell the operator in your next message that the /goal is not set.',
    ])
    expect(seen.logs.filter(line => line.startsWith('the /goal could not be set again: '))).toHaveLength(1)
    expect((started.additionalContext ?? []).join('').endsWith(`\n\n${NEXT}`)).toBe(true)
  })

  test('the latest goal record wins: a goal set after another is the one set again', async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('cleared', GOAL_A), goalRow('set', GOAL_B), goalRow('check', GOAL_B)].join('\n'))
    // a background shell runs, so the goal skipped its check: the transcript alone decides.
    await armedClear($, {}, { tasks: ['shell'] })
    await engineClears($)
    expect(seen.ran).toEqual(['clear', `goal ${GOAL_B}`])
  })

  const done: [string, string[]][] = [
    ['achieved', [goalRow('set', GOAL_A), goalRow('achieved', GOAL_A)]],
    // judged impossible: Claude Code clears the goal and records a failed
    // entry, met false (the goal docs, and a probe).
    ['judged impossible', [goalRow('set', GOAL_A), goalRow('failed', GOAL_A)]],
    ['cleared', [goalRow('set', GOAL_A), goalRow('cleared', GOAL_A)]],
    ['never set', []],
  ]
  for (const [what, rows] of done) {
    test(`a goal ${what} sets no goal after the clear`, async ($, on) => {
      const seen = await start($, on, { files: { [TRANSCRIPT]: rows.join('\n') } })
      await armedClear($)
      const started = await engineClears($)
      expect(seen.ran).toEqual(['clear'])
      expect(started.additionalContext ?? []).toEqual([])
      expect(seen.submits).toHaveLength(1)
    })
  }

  test('a long continuation goes with the goal in strings the cap lets through whole', async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    const long = 'carry on with the work, café 日本 \u{1F600}. '.repeat(600).trim()
    await armedClear($, { continuation_prompt: long })
    const started = await engineClears($)
    const strings = started.additionalContext ?? []
    expect(strings.length).toBeGreaterThan(2)
    expect(strings.every(each => [...each].length <= 9000)).toBe(true)
    expect(strings.join('').endsWith(`\n\n${long}`)).toBe(true)
  })
})
