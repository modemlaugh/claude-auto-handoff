// the idle handoff: Claude Code's idle compaction is held back, and claude
// hands off instead, with a retention hint of its own.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import type { Seen } from './harness'
import {
  EARLIER, HOLD, AUTO_TARGET, IDLE_ON, IDLE_UNDER_OFF, IN_FLIGHT, LAST, NEXT, OPERATOR, OWN, PRESENTATION, ROOT, SESSION_ID, SETTING, session, arm, begin, end,
  command, drain, flush, prompt, refuse, refusals, retries, offElsewhere, settle, subagentBegins, NOT_OPERATOR, FROM_WHOM,
} from './harness'
import { ASK, IDLE_AFTER, asked, asks, idleCompact, idleSession } from './idle-shared'

// what the arm in the asked turn says (register.ts IDLE_ARMED).
const IDLE_ARMED = "This idle handoff compacts. Your continuation prompt goes with the next input: the operator's, or other input that wakes you."

const IDLE_OFF = "Idle handoff is OFF: Claude Code's idle compaction runs on its own, with its own summary."
const ON = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam.'
const OFF = 'Auto-handoff is OFF: Claude hands off only when you type /handoff.'

function saved(seen: Seen): unknown {
  const text = seen.files.get(SETTING)
  return text === undefined ? undefined : JSON.parse(text)
}

// the engine's queue, above the mod: the idle request waits here until the
// test releases it (releaseAsk), as a prompt queued behind input that starts
// its turn first. the whole chain, the mod's own prompt hook included, runs
// at the release: live, a plugin's prompt passes the hooks when it is
// dequeued. a plugin runs in a scope of its own, so the request's start is
// spelled out here.
const ASK_QUEUE: Plugin = {
  name: 'ask-queue',
  tier: 'prepend',
  register(on) {
    const held: (() => void)[] = []
    on('prompt.submit', async (_$, e, next) => {
      const isAsk = e.text.startsWith('auto-handoff: this session has been idle long enough that its prompt cache is about to expire')
      if (e.origin.kind === 'plugin' && e.origin.name === 'auto-handoff' && isAsk) {
        await new Promise<void>(resolve => held.push(resolve))
      }
      return next(e)
    })
    on('command.run', { command: 'release-ask' }, () => {
      for (const resolve of held.splice(0)) resolve()
      return { text: '' }
    })
  },
}

function releaseAsk($: Engine) {
  return $.command.run({ command: 'release-ask', args: '', origin: OPERATOR, presentation: PRESENTATION })
}

describe('the idle handoff', () => {
  test('an idle compaction is held back, and claude is asked once to hand off', async ($, on) => {
    const seen = await idleSession($, on)
    const result = await idleCompact($)
    expect(result.skip).toBeDefined()
    await settle($, () => seen.submits.length > 0)
    expect(seen.compacts).toEqual([])
    expect(asks(seen)).toHaveLength(1)
    expect(seen.submits).toHaveLength(1)
    expect(seen.logs.some(line => line.startsWith("held back Claude Code's idle compaction"))).toBe(true)
  })

  test('the idle request, which skips the skill, says what claude may write into the continuation, before the turn ends', async ($, on) => {
    const seen = await idleSession($, on)
    await idleCompact($)
    await settle($, () => asks(seen).length === 1)
    const ask = asks(seen)[0] ?? ''
    expect(ask).toContain(FROM_WHOM)
    expect(ask.endsWith(`${FROM_WHOM} Then end your turn.`)).toBe(true)
  })

  test('an idle summary computed ahead of time is held back the same way', async ($, on) => {
    const seen = await idleSession($, on)
    const result = await idleCompact($, 'precompute')
    expect(result.skip).toBeDefined()
    await settle($, () => seen.submits.length > 0)
    expect(seen.compacts).toEqual([])
    expect(asks(seen)).toHaveLength(1)
  })

  // the compaction at the window's threshold, and the other summaries
  // computed ahead of time, run inside a turn: in a long one, long after
  // the prompt that started it.
  test('a compaction while a main turn runs passes through, as before', async ($, on) => {
    const seen = await session($, on)
    await prompt($, OPERATOR, 'a long task')
    await begin($, 'a long task')
    await seen.clock.advance(IDLE_AFTER)
    await idleCompact($)
    await idleCompact($, 'precompute')
    await flush($)
    expect(seen.compacts).toEqual([undefined, undefined])
    expect(seen.submits).toEqual([])
  })

  // the turn begins after its prompt is through the prompt hooks, and its
  // start may not have reached the mod when its first compaction comes.
  test("the threshold's compaction in a turn whose start the mod has not seen passes through: its prompt just came", async ($, on) => {
    const seen = await idleSession($, on)
    await prompt($, OPERATOR, 'back again')
    await idleCompact($)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(asks(seen)).toEqual([])
  })

  test('a compaction as a turn ends passes through, a summary computed ahead of time too: the idle one comes only after a long stillness', async ($, on) => {
    const seen = await session($, on)
    await prompt($, OPERATOR, 'a long task')
    const turnId = await begin($, 'a long task')
    await seen.clock.advance(IDLE_AFTER)
    await end($, turnId)
    await idleCompact($)
    await idleCompact($, 'precompute')
    await flush($)
    expect(seen.compacts).toEqual([undefined, undefined])
    expect(asks(seen)).toEqual([])
  })

  // the turn end restarts the stillness before it clears the running turn: a
  // compaction that comes between the two sees either the turn or the move.
  // the hook beneath the mod raises the compaction right after that clear,
  // and the turn end waits on it.
  test('a summary computed ahead of time that comes as a turn end clears the running turn passes through: the clock moved first', async ($, on) => {
    let isArmed = false
    let raised = 0
    on('state.set', async (_$, e, next) => {
      const result = await next(e)
      if (isArmed && e.plugin === 'auto-handoff' && e.key === 'turn' && e.value === null) {
        isArmed = false
        raised += 1
        await idleCompact($, 'precompute')
      }
      return result
    })
    const seen = await session($, on)
    await prompt($, OPERATOR, 'a long task')
    const turnId = await begin($, 'a long task')
    await seen.clock.advance(IDLE_AFTER)
    isArmed = true
    await end($, turnId)
    await flush($)
    expect(raised).toBe(1)
    expect(seen.compacts).toEqual([undefined])
    expect(asks(seen)).toEqual([])
  })

  test('an idle-shaped compaction 19 minutes after a main turn ended passes through: the stillness needed is 20 minutes', async ($, on) => {
    const seen = await session($, on)
    await prompt($, OPERATOR, 'the work')
    await end($, await begin($, 'the work'))
    await seen.clock.advance(19 * 60_000)
    await idleCompact($)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(asks(seen)).toEqual([])
  })

  // the idle timer's least fraction of the cache's hour, 0.5.
  test("an idle compaction 30 minutes after the last turn ended, the engine's earliest, is held back", async ($, on) => {
    const seen = await session($, on)
    await prompt($, OPERATOR, 'the work')
    await end($, await begin($, 'the work'))
    await seen.clock.advance(30 * 60_000)
    expect((await idleCompact($)).skip).toBeDefined()
    await settle($, () => asks(seen).length === 1)
    expect(seen.compacts).toEqual([])
  })

  test('before the mod has seen a prompt or a turn end, an idle-shaped compaction passes through: it knows of no stillness', async ($, on) => {
    const seen = await session($, on)
    await seen.clock.advance(IDLE_AFTER)
    await idleCompact($)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(seen.submits).toEqual([])
  })

  test("a subagent's compaction of that shape passes through", async ($, on) => {
    const seen = await idleSession($, on)
    await $.session.compact({ trigger: 'auto', messages: EARLIER, agentId: 'agent-1' } as Parameters<Engine['session']['compact']>[0])
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(seen.submits).toEqual([])
  })

  test('/compact typed by the operator passes through after a long stillness', async ($, on) => {
    const seen = await idleSession($, on)
    await $.session.compact({ trigger: 'manual', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(seen.submits).toEqual([])
  })

  test('a compaction that carries instructions passes through after a long stillness: a plugin\'s, and an automatic one given some', async ($, on) => {
    const seen = await idleSession($, on)
    await $.session.compact({ trigger: 'plugin', instructions: OWN, messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    await $.session.compact({ trigger: 'auto', instructions: 'the engine rules', messages: EARLIER } as Parameters<
      Engine['session']['compact']
    >[0])
    await flush($)
    expect(seen.compacts).toEqual([OWN, 'the engine rules'])
    expect(seen.submits).toEqual([])
  })

  test('while a prompt is on its way, an idle compaction passes through', async ($, on) => {
    const seen = await idleSession($, on)
    let open = () => {}
    seen.gates.set('back again', new Promise<void>(resolve => (open = resolve)))
    const typed = prompt($, OPERATOR, 'back again')
    await flush($)
    await idleCompact($)
    expect(seen.compacts).toEqual([undefined])
    open()
    await typed
    await flush($)
    expect(asks(seen)).toEqual([])
  })

  test('a second idle compaction in the same idle stretch passes through', async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    // claude did not hand off.
    await end($, turnId)
    await seen.clock.advance(IDLE_AFTER)
    await idleCompact($)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(asks(seen)).toHaveLength(1)
  })

  test('a request that started no turn: the next idle compaction passes through', async ($, on) => {
    const seen = await idleSession($, on)
    // the request is dropped on its way, so it is no longer on its way, and
    // no turn starts.
    seen.refuse = 1
    await idleCompact($)
    // the mod hears of the drop once the request has passed its prompt hook.
    await settle($, () => seen.logs.some(line => line.startsWith('the request to hand off in place of the idle compaction was refused')))
    await seen.clock.advance(IDLE_AFTER)
    await idleCompact($)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(seen.drops.filter(text => text.startsWith(ASK))).toHaveLength(1)
    expect(asks(seen)).toEqual([])
  })

  test('after other input starts a turn, the next idle stretch asks again', async ($, on) => {
    const seen = await idleSession($, on)
    await end($, await asked($, seen))
    // the operator comes back, and goes away again.
    await prompt($, OPERATOR, 'back again')
    await end($, await begin($, 'back again'))
    await seen.clock.advance(IDLE_AFTER)
    await idleCompact($)
    await settle($, () => asks(seen).length === 2)
    expect(seen.compacts).toEqual([])
  })

  test('with auto-handoff off, an idle compaction passes through', async ($, on) => {
    const seen = await idleSession($, on, { off: true })
    await idleCompact($)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(seen.submits).toEqual([])
  })

  test('with /auto-handoff idle off, an idle compaction passes through untouched', async ($, on) => {
    const seen = await idleSession($, on)
    await command($, 'idle off')
    await idleCompact($)
    await idleCompact($, 'precompute')
    await flush($)
    expect(seen.compacts).toEqual([undefined, undefined])
    expect(seen.submits).toEqual([])
  })

  test("with the operator's idle off in the store, a copy that leaves idle out does not bring the idle handoff back", async ($, on) => {
    const seen = await idleSession($, on, { files: { [SETTING]: '{"enabled":true}\n' }, store: { [`setting:${ROOT}`]: { enabled: true, idle: false } } })
    await idleCompact($)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(seen.submits).toEqual([])
  })

  test('the asked turn hands off by a compaction with the hint, and the continuation waits for the next input', async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    // the request says when the continuation runs: with the next input, the
    // operator's or other input that wakes claude, so with the operator away.
    expect(asks(seen)[0]).not.toContain("waits for the operator's next input")
    expect(asks(seen)[0]).toContain('may run with the operator still away')
    // claude asks for a clear; the idle handoff compacts.
    const armed = await arm($, { shape: 'clear' })
    expect(String(armed.result)).toContain(IDLE_ARMED)
    expect(String(armed.result)).not.toContain("waits for the operator's next input")
    expect(String(armed.result)).toContain('When the turn ends, the session compacts with your retention hint.')
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    // armed as a compact: not a clear that fell back to one.
    expect(seen.logs.some(line => line.startsWith('compacting instead of clearing'))).toBe(false)
    await seen.clock.advance(HOLD)
    await flush($)
    // no turn from the continuation before the next input.
    expect(seen.submits).toHaveLength(1)
    expect(seen.logs).toContain('compacted 700000 → 90000 tokens; the continuation waits for the next input.')
    await prompt($, OPERATOR, 'back again')
    expect(seen.rows.find(row => row.startsWith('back again'))).toBe('back again')
    expect(seen.contexts.at(-1)?.join('\n')).toContain(NEXT)
    expect(seen.submits).toHaveLength(1)
  })

  for (const origin of [{ kind: 'peer' }, { kind: 'channel', server: 'slack' }, { kind: 'scheduled-trigger' }, { kind: 'plugin', name: 'other' }] as PromptOrigin[]) {
    test(`after an idle handoff, input from ${origin.kind} has the continuation beside it, and the operator's next input has nothing more`, async ($, on) => {
      const seen = await idleSession($, on)
      const turnId = await asked($, seen)
      await arm($)
      await end($, turnId)
      await flush($)
      await prompt($, origin, 'hello')
      expect(seen.rows.at(-1)).toBe('hello')
      expect(seen.contexts.at(-1)?.join('\n')).toContain(NEXT)
      await prompt($, OPERATOR, 'back again')
      expect(seen.rows.find(row => row.startsWith('back again'))).toBe('back again')
      expect(seen.contexts.at(-1)?.join('\n') ?? '').not.toContain(NEXT)
    })
  }

  // live, a subagent's run start reaches the mod inside the main turn.
  test("a subagent's start in the asked turn leaves it the idle request's turn: the handoff is idle, and the continuation waits for the next input", async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    await subagentBegins($)
    const armed = await arm($)
    expect(String(armed.result)).toContain(IDLE_ARMED)
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    await seen.clock.advance(HOLD)
    await flush($)
    expect(seen.submits).toHaveLength(1)
    expect(seen.logs).toContain('compacted 700000 → 90000 tokens; the continuation waits for the next input.')
    await prompt($, OPERATOR, 'back again')
    expect(seen.rows.find(row => row.startsWith('back again'))).toBe('back again')
    expect(seen.contexts.at(-1)?.join('\n')).toContain(NEXT)
  })

  test('a clear with no hint in the asked turn is refused: an idle handoff compacts, which needs one', async ($, on) => {
    const seen = await idleSession($, on)
    await asked($, seen)
    const refused = await $.tool.call({ tool: 'mcp__auto-handoff__handoff', shape: 'clear', continuation_prompt: NEXT } as Parameters<
      Engine['tool']['call']
    >[0])
    expect(refused.deny).toBe('retention_hint must be a non-empty string. An idle handoff compacts, which needs one.')
  })

  // the operator is away, so a session end (they quit, a restart for an
  // update, their own /clear) may come before the next input: the
  // continuation that still waits is logged, with its copy's path. here the
  // log stands for the transcript; live, where the line lands was measured
  // only for /exit and /clear. a crash runs no hook, so the safety copy is
  // then the only trace.
  for (const reason of ['prompt_input_exit', 'clear', 'other'] as const) {
    test(`a session end (${reason}) before the next input hands the waiting continuation back`, async ($, on) => {
      const seen = await idleSession($, on)
      const turnId = await asked($, seen)
      await arm($)
      await end($, turnId)
      await flush($)
      expect(seen.logs).toContain('compacted 700000 → 90000 tokens; the continuation waits for the next input.')
      const before = seen.logs.length
      await $.session.end({ reason, sessionId: SESSION_ID, resume: { id: SESSION_ID } })
      const after = seen.logs.slice(before)
      expect(after).toContain(`the session ended (${reason}) before the continuation prompt reached Claude.`)
      expect(after).toContain(NEXT)
      expect(after).toContain(`Both prompts are also in ${LAST}.`)
    })
  }

  test('without a safety copy, the continuation handed back at a session end does not claim one', async ($, on) => {
    const seen = await idleSession($, on, { readOnly: true })
    const turnId = await asked($, seen)
    await arm($)
    await end($, turnId)
    await flush($)
    const before = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    const after = seen.logs.slice(before)
    expect(after).toContain(NEXT)
    expect(after.some(line => line.includes('Both prompts are also in'))).toBe(false)
  })

  test('a continuation the next input carried is not handed back at the session end', async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    await arm($)
    await end($, turnId)
    await flush($)
    await prompt($, OPERATOR, 'back again')
    expect(seen.rows.find(row => row.startsWith('back again'))).toBe('back again')
    expect(seen.contexts.at(-1)?.join('\n')).toContain(NEXT)
    const before = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.logs.slice(before).some(line => line.includes(NEXT) || line.startsWith('the session ended'))).toBe(false)
  })

  test('an idle handoff that fails is not retried: the operator is away', async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    await arm($)
    seen.compact = 'reject'
    await end($, turnId)
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    expect(retries(seen)).toEqual([])
    expect(seen.logs.some(line => line.startsWith('the idle handoff failed'))).toBe(true)
  })

  test('a handoff in a later turn is not an idle one: its continuation goes on its own', async ($, on) => {
    const seen = await idleSession($, on)
    await end($, await asked($, seen))
    const later = await begin($, 'back again')
    await arm($)
    await end($, later)
    await flush($)
    expect(seen.submits.at(-1)).toContain(NEXT)
  })

  test('two idle compactions at the same moment ask once: the other passes through', async ($, on) => {
    const seen = await idleSession($, on)
    const results = await Promise.all([idleCompact($), idleCompact($)])
    await flush($)
    expect(results.filter(result => result.skip !== undefined)).toHaveLength(1)
    expect(seen.compacts).toEqual([undefined])
    expect(asks(seen)).toHaveLength(1)
  })

  test('a request queued behind input that starts its turn first never enters: that input ended the idle stretch', { plugins: [ASK_QUEUE] }, async ($, on) => {
    const seen = await idleSession($, on)
    expect((await idleCompact($)).skip).toBeDefined()
    await flush($)
    // the operator's prompt, queued ahead of the request, starts its turn first.
    await end($, await begin($, 'back again'))
    await releaseAsk($)
    await flush($)
    expect(asks(seen)).toEqual([])
    expect(seen.logs.some(line => line.includes('auto-handoff removed its idle request: other input came first'))).toBe(true)
    // the next idle stretch asks again.
    await seen.clock.advance(IDLE_AFTER)
    await idleCompact($)
    await flush($)
    await releaseAsk($)
    await settle($, () => asks(seen).length === 1)
    expect(seen.compacts).toEqual([])
  })

  test('a turn that starts while the mod decides on an idle compaction ends the idle stretch: the compaction passes through, and nothing is asked', async ($, on) => {
    const seen = await idleSession($, on)
    // both at once: the engine takes the mod's calls in turn, so the turn's
    // start lands between the mod's checks and its claim.
    const [result, other] = await Promise.all([idleCompact($, 'precompute'), begin($, 'back again')])
    expect(result.skip).toBeUndefined()
    await end($, other)
    await drain(seen)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(asks(seen)).toEqual([])
    // the claim was withdrawn, so the next idle stretch asks.
    await idleCompact($)
    await settle($, () => asks(seen).length === 1)
  })

  test('a prompt that comes while the mod decides on an idle compaction: the compaction passes through, and nothing is asked', async ($, on) => {
    const seen = await idleSession($, on)
    let open = () => {}
    seen.gates.set('back again', new Promise<void>(resolve => (open = resolve)))
    const compaction = idleCompact($, 'auto')
    const typed = prompt($, OPERATOR, 'back again')
    expect((await compaction).skip).toBeUndefined()
    open()
    await typed
    await drain(seen)
    await flush($)
    expect(seen.compacts).toEqual([undefined])
    expect(asks(seen)).toEqual([])
  })

  test('an idle handoff found off at its turn end is cancelled, and claude is not told: no turn starts', async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    await arm($)
    // another session of the project turns auto-handoff off.
    offElsewhere(seen)
    await end($, turnId)
    await drain(seen)
    await flush($)
    expect(seen.compacts).toEqual([])
    expect(seen.submits.filter(text => !text.startsWith(ASK))).toEqual([])
    expect(seen.logs.some(line => line.startsWith('cancelled the idle handoff: auto-handoff is off.'))).toBe(true)
  })

  test('an idle handoff held over, found off when the hold timer fires, is cancelled, and claude is not told', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    await arm($)
    await refuse($)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    offElsewhere(seen)
    await drain(seen)
    await flush($)
    expect(seen.compacts).toEqual([])
    expect(seen.submits.filter(text => !text.startsWith(ASK))).toEqual([])
    expect(seen.logs.some(line => line.startsWith('cancelled the idle handoff: auto-handoff is off.'))).toBe(true)
  })

  test('an idle handoff held over for the turn that won crosses at its end, and the continuation still waits for the next input', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    await arm($)
    await refuse($)
    await end($, turnId)
    await flush($)
    // a task's notice came in as the turn ended, and its turn started first.
    await end($, await begin($, 'a task finished'))
    await flush($)
    await drain(seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits.filter(text => !text.startsWith(ASK))).toEqual([])
    await prompt($, OPERATOR, 'back again')
    expect(seen.rows.find(row => row.startsWith('back again'))).toBe('back again')
    expect(seen.contexts.at(-1)?.join('\n')).toContain(NEXT)
  })

  test('an idle handoff held over until the failure limit stops, and claude is not told to keep working', { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await idleSession($, on)
    const turnId = await asked($, seen)
    await arm($)
    await refuse($, 10)
    await end($, turnId)
    await drain(seen)
    await flush($)
    expect(refusals(seen)).toBe(10)
    expect(seen.compacts).toEqual([])
    expect(seen.submits.filter(text => !text.startsWith(ASK))).toEqual([])
    expect(seen.logs.some(line => line.startsWith('the idle handoff failed') && line.includes('(10 failures in a row)'))).toBe(true)
  })
})

describe('/auto-handoff idle', () => {
  test('a project with no setting has idle handoff on, and the command and status show it', async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'idle')).text).toBe(IDLE_ON)
    expect((await command($, 'status')).text).toBe(`${ON} ${IDLE_ON} ${AUTO_TARGET}`)
    expect(seen.store.has(`setting:${ROOT}`)).toBe(false)
  })

  test('off and on are saved with the switch, and shown', async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'idle off')).text).toBe(
      "Idle handoff is now OFF for this project: Claude Code's idle compaction runs on its own, with its own summary.",
    )
    expect(saved(seen)).toEqual({ enabled: true, idle: false })
    expect((await command($, 'idle')).text).toBe(IDLE_OFF)
    expect((await command($, 'status')).text).toBe(`${ON} ${IDLE_OFF} ${AUTO_TARGET}`)
    expect((await command($, 'idle on')).text).toBe(
      'Idle handoff is now ON for this project: when a session of 200K tokens or more (or the minimum you set for Claude Code) ' +
        'sits idle for almost an hour, Claude hands off before its one-hour ' +
        "prompt cache expires, so the summary keeps what Claude chooses (until 99% of your plan's usage is used).",
    )
    expect(saved(seen)).toEqual({ enabled: true })
  })

  test('with auto-handoff off, the option shows that it does nothing, and turning it on says when it takes effect', async ($, on) => {
    await session($, on, { off: true })
    expect((await command($, 'idle')).text).toBe(IDLE_UNDER_OFF)
    expect((await command($, 'status')).text).toBe(`${OFF} ${IDLE_UNDER_OFF} ${AUTO_TARGET}`)
    expect((await command($, 'idle on')).text).toContain('Auto-handoff is OFF, so this takes effect when you turn it on.')
  })

  test('only the operator can turn it on or off; anyone may see it', async ($, on) => {
    const seen = await session($, on)
    for (const origin of NOT_OPERATOR) {
      expect((await command($, 'idle off', origin)).text).toBe('Refused: only the operator can turn idle handoff on or off.')
      expect((await command($, 'idle on', origin)).text).toBe('Refused: only the operator can turn idle handoff on or off.')
      expect((await command($, 'idle', origin)).text).toBe(IDLE_ON)
    }
    expect(seen.store.has(`setting:${ROOT}`)).toBe(false)
    await command($, 'idle off', { kind: 'bridge' })
    expect(saved(seen)).toEqual({ enabled: true, idle: false })
  })

  test('a flip and a target keep the option, and the option keeps both', async ($, on) => {
    const seen = await session($, on)
    await command($, 'idle off')
    await command($, 'off')
    expect(saved(seen)).toEqual({ enabled: false, idle: false })
    await command($, 'context-target 300K')
    expect(saved(seen)).toEqual({ enabled: false, target: 300_000, idle: false })
    await command($, 'idle on')
    expect(saved(seen)).toEqual({ enabled: false, target: 300_000 })
    await command($, 'idle off')
    expect(saved(seen)).toEqual({ enabled: false, target: 300_000, idle: false })
    expect(seen.store.get('setting:/projects/demo')).toEqual({ enabled: false, target: 300_000, idle: false })
    // with the file gone, the backup keeps it.
    seen.files.delete(SETTING)
    expect((await command($, 'idle')).text).toBe(IDLE_OFF)
  })

  test('an idle value in the store that is not false counts as on', async ($, on) => {
    const seen = await session($, on)
    for (const value of [true, 'no', 0, null]) {
      seen.store.set(`setting:${ROOT}`, { enabled: true, idle: value })
      expect((await command($, 'idle')).text).toBe(IDLE_ON)
      expect(saved(seen)).toEqual({ enabled: true })
    }
  })

  test('a word other than on or off gets the usage', async ($, on) => {
    await session($, on)
    expect((await command($, 'idle maybe')).text).toBe(
      'Usage: /auto-handoff on|off|status, /auto-handoff idle on|off, /auto-handoff context-target <size>|auto, ' +
        '/auto-handoff default on|off, or /auto-handoff metrics [refresh], ' +
        'the size in tokens such as 300K.',
    )
  })
})
