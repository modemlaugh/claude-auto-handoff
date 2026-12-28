// the idle handoff on the mod's own timer: Claude Code runs no idle
// compaction near the plan's usage limit, so the mod asks claude itself,
// shortly before the prompt cache expires.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On, PromptOrigin, SessionPromptCache } from 'claude-code'
import type { Options, Seen } from './harness'
import {
  EARLIER, HOME, IN_FLIGHT, NEXT, OPERATOR, OWN, PRESENTATION, SESSION_ID, START, acrossReload, arm, begin, command, drain, end, flush, prompt, refuse, session,
  settle, typed,
} from './harness'
import { IDLE_AFTER, asks, idleCompact } from './idle-shared'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
// when the mod asks: four minutes before the hour is over.
const ASKED_AT = 56 * MINUTE
const NOT_YET = '2099-01-01T00:00:00.000Z'

type How = { tokens?: number; used?: number }

function warmUntil(expiresAt: number): SessionPromptCache {
  return { isWarm: true, ttl: '1h', expiresAt }
}

// what the engine reports after a request just now: a one-hour cache,
// `tokens` in the context, and `used` percent of the week's usage.
function afterRequest(seen: Seen, { tokens = 250_000, used = 84 }: How = {}) {
  seen.usage = { tokens, window: 1_000_000, percent: Math.round(tokens / 10_000) }
  seen.promptCache = warmUntil(seen.clock.now() + HOUR)
  seen.rateLimits = [{ kind: 'seven_day', percentUsed: used, resetsAt: NOT_YET }]
}

// one turn of the operator's, which ends on a request; the session is idle then.
async function turn($: Engine, seen: Seen, how: How = {}) {
  await prompt($, OPERATOR, 'the work')
  const turnId = await begin($, 'the work')
  afterRequest(seen, how)
  await end($, turnId)
  await flush($)
}

async function idle($: Engine, on: On, how: How = {}, options: Options = {}): Promise<Seen> {
  const seen = await session($, on, options)
  await turn($, seen, how)
  return seen
}

// `ms` go by, and what they started settles.
async function pass($: Engine, seen: Seen, ms: number) {
  await seen.clock.advance(ms)
  await flush($)
}

// once raised, the mod's next read or write (`event`) of the idle request's own
// state has a main turn start inside it, and end there too where `isOver`: the
// read before the claim, and the claim.
function turnInside(on: On, event: 'state.get' | 'state.set', isOver: boolean) {
  const ids: string[] = []
  let engine: Engine | null = null
  const inside = async (key: string) => {
    if (engine === null || key !== 'idle') return
    const $ = engine
    engine = null
    const turnId = await begin($, 'back again')
    ids.push(turnId)
    if (isOver) await end($, turnId)
  }
  if (event === 'state.get') {
    on('state.get', async (_$, e, next) => {
      const result = await next(e)
      await inside(e.key)
      return result
    })
  } else {
    on('state.set', async (_$, e, next) => {
      const result = await next(e)
      await inside(e.key)
      return result
    })
  }
  return { ids, raise: ($: Engine) => void (engine = $) }
}

// /hold-next <event> keeps the mod's next call of that event waiting, once it
// is answered, until /let-go: what the timer's check reads on its way.
const HOLD_CHECK: Plugin = {
  name: 'hold-check',
  tier: 'prepend',
  register(on) {
    let at = ''
    const held: (() => void)[] = []
    const hold = async (event: string) => {
      if (at !== event) return
      at = ''
      await new Promise<void>(resolve => held.push(resolve))
    }
    on('session.usage', async (_$, e, next) => {
      const result = await next(e)
      await hold('session.usage')
      return result
    })
    on('settings.read', async (_$, e, next) => {
      const result = await next(e)
      await hold('settings.read')
      return result
    })
    on('env.get', async (_$, e, next) => {
      const result = await next(e)
      await hold('env.get')
      return result
    })
    on('tool.check', async (_$, e, next) => {
      const result = await next(e)
      await hold('tool.check')
      return result
    })
    on('command.run', { command: 'hold-next' }, (_$, e) => {
      at = e.args
      return { text: '' }
    })
    on('command.run', { command: 'let-go' }, () => {
      const waited = held.splice(0)
      for (const resolve of waited) resolve()
      return { text: String(waited.length) }
    })
  },
}

// what a permission rule on one of the mod's two tools answers, the other tool
// having none. a plugin runs in a scope of its own, so each rule is one.
function ruled(name: string, register: Plugin['register']): { plugins: Plugin[] } {
  return { plugins: [{ name, tier: 'prepend', register }] }
}
const DENY_HANDOFF = ruled('deny-handoff', on => {
  on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, () => ({ decision: 'deny' as const, rule: 'mcp__auto-handoff__handoff' }))
})
const ASK_HANDOFF = ruled('ask-handoff', on => {
  on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, () => ({ decision: 'ask' as const, rule: 'mcp__auto-handoff__handoff' }))
})
const DENY_CONTEXT = ruled('deny-context', on => {
  on('tool.check', { tool: 'mcp__auto-handoff__context' }, () => ({ decision: 'deny' as const, rule: 'mcp__auto-handoff__context' }))
})
const ASK_CONTEXT = ruled('ask-context', on => {
  on('tool.check', { tool: 'mcp__auto-handoff__context' }, () => ({ decision: 'ask' as const, rule: 'mcp__auto-handoff__context' }))
})

// claude's own handoff in a turn that a request out of date started.
const STALE =
  'This request is out of date: the session has been used since it was sent. Do not hand off in this turn. If other ' +
  'input has come into it, go on with that input; if none has, there is nothing to do: end your turn now.'

describe("the idle handoff on the mod's own timer", () => {
  test('near the usage limit, with no idle compaction from Claude Code, claude is asked once, four minutes before the cache expires', async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, ASKED_AT - 1)
    expect(seen.submits).toEqual([])
    await pass($, seen, 1)
    expect(asks(seen)).toHaveLength(1)
    await pass($, seen, HOUR)
    expect(seen.submits).toHaveLength(1)
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes('Claude Code has not compacted this idle session'))).toBe(true)
  })

  test('the asked turn hands off by a compaction with the hint, and the continuation waits for the next input', async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, ASKED_AT)
    const turnId = await begin($, asks(seen)[0])
    await arm($)
    await end($, turnId)
    await settle($, () => seen.compacts.length > 0)
    await drain(seen)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
  })

  test("Claude Code's idle compaction comes first where it comes: claude is asked once, not again from the timer", async ($, on) => {
    const seen = await idle($, on, { used: 40 })
    await seen.clock.advance(IDLE_AFTER)
    expect((await idleCompact($)).skip).toBeDefined()
    await pass($, seen, HOUR)
    expect(asks(seen)).toHaveLength(1)
    expect(seen.submits).toHaveLength(1)
  })

  for (const [used, times] of [[40, 1], [98.9, 1], [99, 0], [100, 0]] as const) {
    test(`at ${used}% of the plan's usage claude is asked ${times === 1 ? 'once' : 'nothing'}`, async ($, on) => {
      const seen = await idle($, on, { used })
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(times)
    })
  }

  test('one window of the plan at 99% is enough to ask nothing', async ($, on) => {
    const seen = await idle($, on)
    seen.rateLimits = [{ kind: 'seven_day', percentUsed: 50, resetsAt: NOT_YET }, { kind: 'five_hour', percentUsed: 99, resetsAt: NOT_YET }]
    await pass($, seen, HOUR)
    expect(asks(seen)).toEqual([])
  })

  for (const kind of ['five_hour', 'seven_day', 'seven_day_opus']) {
    for (const [what, resetsAt] of [['no reset time', undefined], ['a reset time that cannot be read', 'soon'], ['a reset a moment after the timer', new Date(START + ASKED_AT + 1).toISOString()]] as const) {
      for (const isFirst of [true, false]) {
        test(`a full ${kind} window with ${what}, ${isFirst ? 'before' : 'after'} one with room, is enough to ask nothing`, async ($, on) => {
          const seen = await idle($, on)
          expect(seen.clock.now()).toBe(START)
          const full = { kind, percentUsed: 99, ...(resetsAt === undefined ? {} : { resetsAt }) }
          const room = { kind: 'other_window', percentUsed: 10, resetsAt: NOT_YET }
          seen.rateLimits = isFirst ? [full, room] : [room, full]
          await pass($, seen, HOUR)
          expect(asks(seen)).toEqual([])
        })
      }
    }
  }

  test('a full window that has reset since its last reading does not count', async ($, on) => {
    const seen = await idle($, on)
    seen.rateLimits = [{ kind: 'seven_day', percentUsed: 100, resetsAt: new Date(seen.clock.now() + 10 * MINUTE).toISOString() }]
    await pass($, seen, HOUR)
    expect(asks(seen)).toHaveLength(1)
  })

  test('with no window of a plan to read, claude is asked nothing: Claude Code compacts there itself', async ($, on) => {
    const seen = await idle($, on)
    seen.rateLimits = [{ kind: 'spend_limit', percentUsed: 10 }]
    await pass($, seen, HOUR)
    expect(asks(seen)).toEqual([])
  })

  for (const [tokens, min, times] of [
    [200_000, undefined, 1], [199_999, undefined, 0], [150_000, '150000', 1], [149_999, '150000', 0],
    [100_000, '5000', 1], [99_999, '5000', 0], [200_000, 'many', 1], [199_999, 'many', 0],
    [300_000, '300000', 1], [299_999, '300000', 0], [100_000, '1', 1],
    // no positive whole number in digits: Claude Code ignores it, and so its default holds.
    ...['300K', '0', '-1', '+150000', '1e6', '1e5', '150000.5', '250_000', '250,000', '0x20000', '150000 tokens', ''].flatMap(
      min => [[200_000, min, 1], [199_999, min, 0]] as const,
    ),
  ] as const) {
    test(`at ${tokens} tokens, with Claude Code's minimum ${min ?? 'not set'}, claude is asked ${times === 1 ? 'once' : 'nothing'}`, async ($, on) => {
      const env = { HOME, ...(min === undefined ? {} : { CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS: min }) }
      const seen = await idle($, on, { tokens }, { env })
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(times)
    })
  }

  test('after a compaction, with no response since, claude is asked nothing, whatever size the engine still reports', async ($, on) => {
    const seen = await idle($, on)
    await $.session.compact({ trigger: 'manual', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    await pass($, seen, HOUR)
    expect(asks(seen)).toEqual([])
  })

  // a five-minute cache can be kept warm, by a subagent say, for longer than
  // the main loop must be still, so the stillness does not stop a request on it.
  test('a five-minute cache is not waited for', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($, 'the work')
    afterRequest(seen)
    const readNow = () => void (seen.promptCache = { isWarm: true, ttl: '5m', expiresAt: seen.clock.now() + 5 * MINUTE })
    readNow()
    await end($, turnId)
    // read twice a minute for half an hour, so that a timer on it, set for four
    // minutes before its end, would find it read since each time, and wait
    // again. then it is left to expire.
    for (let halfMinutes = 0; halfMinutes < 60; halfMinutes++) {
      await pass($, seen, MINUTE / 2)
      readNow()
    }
    await pass($, seen, HOUR)
    expect(seen.submits).toEqual([])
  })

  test('a cache read since is waited for anew: claude is asked four minutes before its new end', async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, 30 * MINUTE)
    seen.promptCache = warmUntil(seen.clock.now() + HOUR)
    await pass($, seen, ASKED_AT - 1)
    expect(seen.submits).toEqual([])
    await pass($, seen, 1)
    expect(asks(seen)).toHaveLength(1)
  })

  for (const [left, times] of [[MINUTE, 1], [MINUTE - 1, 0], [-1, 0]] as const) {
    test(`a timer that fires late, as after a sleep of the machine, with ${left} ms of the cache left: claude is asked ${times === 1 ? 'once' : 'nothing'}`, async ($, on) => {
      const seen = await idle($, on)
      seen.promptCache = warmUntil(seen.clock.now() + ASKED_AT + left)
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(times)
    })
  }

  test('input that starts a turn starts the wait over', async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, 50 * MINUTE)
    await turn($, seen)
    await pass($, seen, ASKED_AT - 1)
    expect(seen.submits).toEqual([])
    await pass($, seen, 1)
    expect(asks(seen)).toHaveLength(1)
  })

  // a turn can end long after its last request: a permission prompt or a long
  // command waited, and the operator came back to it. the cache is then about
  // to expire, but the session has not been idle.
  for (const reason of ['aborted', 'error', 'answer', 'refusal'] as const) {
    for (const [waited, times] of [[59, 0], [57, 0], [56, 0], [37, 0], [36, 1]] as const) {
      test(`a turn that ends as ${reason} ${waited} minutes after its last request: claude is asked ${times === 1 ? 'once, 20 minutes later' : 'nothing'}`, async ($, on) => {
        const seen = await session($, on)
        await prompt($, OPERATOR, 'the work')
        const turnId = await begin($, 'the work')
        afterRequest(seen)
        await seen.clock.advance(waited * MINUTE)
        await end($, turnId, reason)
        await flush($)
        await pass($, seen, 1)
        expect(seen.submits).toEqual([])
        await pass($, seen, HOUR)
        expect(asks(seen)).toHaveLength(times)
      })
    }
  }

  for (const [at, times] of [[37, 0], [36, 1]] as const) {
    test(`a prompt that did not enter ${at} minutes into the idle stretch, from someone who was there: claude is asked ${times === 1 ? 'once' : 'nothing'}`, async ($, on) => {
      const seen = await idle($, on)
      await pass($, seen, at * MINUTE)
      await prompt($, OPERATOR, 'DROP this one')
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(times)
    })
  }

  test('while a main turn runs, claude is asked nothing', async ($, on) => {
    const seen = await idle($, on)
    await prompt($, OPERATOR, 'a long task')
    await begin($, 'a long task')
    await pass($, seen, HOUR)
    expect(seen.submits).toEqual([])
  })

  // the check reads several things before it claims the stretch, and a turn can
  // start at any of them.
  for (const isOver of [false, true]) {
    const what = isOver ? 'starts and ends' : 'starts'
    for (const event of ['session.usage', 'settings.read', 'env.get', 'tool.check'] as const) {
      test(`a turn that ${what} while the timer's check waits for ${event}: claude is asked nothing, and in the next idle stretch it is`, { plugins: [HOLD_CHECK] }, async ($, on) => {
        const seen = await idle($, on)
        await pass($, seen, ASKED_AT - 1)
        await $.command.run({ command: 'hold-next', args: event, origin: OPERATOR, presentation: PRESENTATION })
        await seen.clock.advance(1)
        const turnId = await begin($, 'back again')
        if (isOver) await end($, turnId)
        expect((await $.command.run({ command: 'let-go', args: '', origin: OPERATOR, presentation: PRESENTATION })).text).toBe('1')
        await pass($, seen, 1)
        expect(asks(seen)).toEqual([])
        if (!isOver) await end($, turnId)
        await turn($, seen)
        await pass($, seen, HOUR)
        expect(asks(seen)).toHaveLength(1)
      })
    }

    for (const [event, when] of [['state.get', 'before'], ['state.set', 'as']] as const) {
      test(`a turn that ${what} ${when} the timer claims the idle stretch: claude is asked nothing, and in the next one it is`, async ($, on) => {
        const { ids, raise } = turnInside(on, event, isOver)
        const seen = await idle($, on)
        await pass($, seen, ASKED_AT - 1)
        raise($)
        await pass($, seen, 1)
        expect(ids).toHaveLength(1)
        expect(asks(seen)).toEqual([])
        if (!isOver) await end($, ids[0] ?? '')
        await turn($, seen)
        await pass($, seen, HOUR)
        expect(asks(seen)).toHaveLength(1)
      })
    }
  }

  test('while a prompt is on its way as the timer fires, claude is asked nothing', async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, ASKED_AT - 1)
    let open = () => {}
    seen.gates.set('back again', new Promise<void>(resolve => (open = resolve)))
    const typedNow = prompt($, OPERATOR, 'back again')
    await flush($)
    await pass($, seen, 1)
    open()
    await typedNow
    await pass($, seen, HOUR)
    expect(asks(seen)).toEqual([])
  })

  test('a request whose turn did not hand off is not made again in the same idle stretch', async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, ASKED_AT)
    const turnId = await begin($, asks(seen)[0])
    afterRequest(seen)
    await end($, turnId)
    await pass($, seen, HOUR)
    expect(seen.submits).toHaveLength(1)
  })

  for (const words of ['idle off', 'off']) {
    test(`after /auto-handoff ${words} claude is asked nothing, and after the same word's on it is`, async ($, on) => {
      const seen = await idle($, on)
      await command($, words)
      await pass($, seen, HOUR)
      expect(asks(seen)).toEqual([])
      await command($, words.replace('off', 'on'))
      await turn($, seen)
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(1)
    })
  }

  for (const key of ['idleCompaction', 'autoCompactEnabled'] as const) {
    test(`with Claude Code's own ${key} false claude is asked nothing, and with it true it is`, async ($, on) => {
      const seen = await idle($, on)
      seen.settings = { [key]: false } as Seen['settings']
      await pass($, seen, HOUR)
      expect(asks(seen)).toEqual([])
      seen.settings = { [key]: true } as Seen['settings']
      await turn($, seen)
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(1)
    })
  }

  for (const key of ['idleCompaction', 'autoCompactEnabled'] as const) {
    for (const source of ['user', 'project', 'local', 'flag', 'policy'] as const) {
      test(`with ${key} false in the ${source} settings alone claude is asked nothing`, async ($, on) => {
        const seen = await idle($, on)
        seen.sources = { [source]: { [key]: false } } as Seen['sources']
        await pass($, seen, HOUR)
        expect(asks(seen)).toEqual([])
      })
    }

    test(`with ${key} false in the user settings and true in the project's, which wins, claude is asked once`, async ($, on) => {
      const seen = await idle($, on)
      seen.sources = { user: { [key]: false }, project: { [key]: true } } as Seen['sources']
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(1)
    })
  }

  for (const name of ['DISABLE_COMPACT', 'DISABLE_AUTO_COMPACT'] as const) {
    for (const [values, times] of [[['1', 'true', 'TRUE', 'yes', 'on', ' 1 ', '2'], 0], [['0', 'false', 'FALSE', 'no', 'off', '', ' '], 1]] as const) {
      for (const value of values) {
        test(`${name}=${JSON.stringify(value)}, alone: claude is asked ${times === 1 ? 'once' : 'nothing'}`, async ($, on) => {
          const seen = await idle($, on, {}, { env: { HOME, [name]: value } })
          await pass($, seen, HOUR)
          expect(asks(seen)).toHaveLength(times)
        })
      }
    }
  }

  for (const [name, value, times] of [
    ['DISABLE_COMPACT', '1', 0], ['DISABLE_AUTO_COMPACT', 'true', 0], ['DISABLE_COMPACT', '0', 1], ['DISABLE_AUTO_COMPACT', '', 1],
  ] as const) {
    test(`with ${name} set to ${JSON.stringify(value)} claude is asked ${times === 1 ? 'once' : 'nothing'}`, async ($, on) => {
      const seen = await idle($, on, {}, { env: { HOME, [name]: value } })
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(times)
    })
  }

  test('under a permission rule that denies the handoff tool claude is asked nothing', async ($, on) => {
    const seen = await idle($, on, {}, { check: 'deny' })
    await pass($, seen, HOUR)
    expect(asks(seen)).toEqual([])
  })

  // each rule names one tool: the rule on the handoff tool decides, whatever
  // the other tool has.
  for (const [what, rule, times] of [
    ['denies the handoff tool', DENY_HANDOFF, 0], ['asks for confirmation of the handoff tool', ASK_HANDOFF, 0],
    ['denies the context tool', DENY_CONTEXT, 1], ['asks for confirmation of the context tool', ASK_CONTEXT, 1],
  ] as const) {
    test(`under a permission rule that ${what} alone claude is asked ${times === 1 ? 'once' : 'nothing'}`, rule, async ($, on) => {
      const seen = await idle($, on, {}, { check: 'allow' })
      await pass($, seen, HOUR)
      expect(asks(seen)).toHaveLength(times)
    })
  }

  test('a session with no person is asked nothing', async ($, on) => {
    const seen = await idle($, on, {}, { isInteractive: false })
    await pass($, seen, HOUR)
    expect(seen.submits).toEqual([])
  })

  test('a conversation that ended is asked nothing', async ($, on) => {
    const seen = await idle($, on)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await pass($, seen, HOUR)
    expect(asks(seen)).toEqual([])
  })

  acrossReload(
    'after a reload of the mod in an idle stretch claude is still asked, four minutes before the cache expires',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await turn($, seen)
      await pass($, seen, 30 * MINUTE)
      return seen
    },
    async ($, on, kept) => {
      const now = kept.now ?? START
      const seen = await session($, on, { kept, promptCache: warmUntil(now + 30 * MINUTE) })
      seen.usage = { tokens: 250_000, window: 1_000_000, percent: 25 }
      seen.rateLimits = [{ kind: 'seven_day', percentUsed: 84, resetsAt: NOT_YET }]
      await pass($, seen, 26 * MINUTE - 1)
      expect(seen.submits).toEqual([])
      await pass($, seen, 1)
      expect(asks(seen)).toHaveLength(1)
    },
  )

  // the module that comes back does not know when the main loop last moved:
  // somebody was there to reload it, so the reload counts as the last move.
  for (const [at, times] of [[57, 0], [53, 0], [37, 0], [36, 1]] as const) {
    acrossReload(
      `a reload of the mod ${at} minutes into an idle stretch: claude is asked ${times === 1 ? 'once, 20 minutes later' : 'nothing'}`,
      {},
      async ($, on, kept) => {
        const seen = await session($, on, { kept })
        await turn($, seen)
        await seen.clock.advance(at * MINUTE)
        return seen
      },
      async ($, on, kept) => {
        const now = kept.now ?? START
        const seen = await session($, on, { kept, promptCache: warmUntil(now + (60 - at) * MINUTE) })
        seen.usage = { tokens: 250_000, window: 1_000_000, percent: 25 }
        seen.rateLimits = [{ kind: 'seven_day', percentUsed: 84, resetsAt: NOT_YET }]
        await pass($, seen, HOUR)
        expect(asks(seen)).toHaveLength(times)
      },
    )
  }
})

// the timer's request skips the mod's own prompt hook, so nothing drops it when
// other input starts its turn ahead of it: its turn runs, and hands off nothing.
describe('a request of the timer that other input came ahead of', () => {
  // the request is sent, and the turn of other input starts and ends first.
  async function overtaken($: Engine, on: On, options: Options = {}): Promise<{ seen: Seen; ask: string }> {
    const seen = await idle($, on, {}, options)
    await pass($, seen, ASKED_AT)
    const ask = asks(seen)[0] ?? ''
    await turn($, seen)
    return { seen, ask }
  }

  test("claude's own handoff in its turn is refused, and claude is told that there is nothing to do: nothing is compacted, and nothing starts a turn", async ($, on) => {
    const { seen, ask } = await overtaken($, on)
    const turnId = await begin($, ask)
    expect((await arm($)).deny).toBe(STALE)
    expect((await arm($, { shape: 'clear' })).deny).toBe(STALE)
    await end($, turnId)
    await flush($)
    await seen.clock.advance(10 * MINUTE)
    await flush($)
    expect(seen.compacts).toEqual([])
    expect(seen.ran).toEqual([])
    expect(seen.submits).toHaveLength(1)
  })

  test("where the operator's prompt joined its turn, the refusal has claude go on with that prompt", async ($, on) => {
    const { seen, ask } = await overtaken($, on)
    const turnId = await begin($, ask)
    await prompt($, OPERATOR, 'now the other module', turnId)
    expect((await arm($)).deny).toContain('If other input has come into it, go on with that input;')
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([])
  })

  test('the next turn can hand off, and the next idle stretch is asked again', async ($, on) => {
    const { seen, ask } = await overtaken($, on)
    await end($, await begin($, ask))
    await turn($, seen)
    await pass($, seen, ASKED_AT)
    expect(asks(seen)).toHaveLength(2)
    const later = await begin($, 'more work')
    expect((await arm($)).deny).toBeUndefined()
    await end($, later)
    await settle($, () => seen.compacts.length > 0)
    expect(seen.compacts).toEqual([OWN])
  })

  test("a turn of other input whose end the mod did not see counts too", async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, ASKED_AT)
    await begin($, 'a task finished')
    await begin($, asks(seen)[0])
    expect((await arm($)).deny).toBe(STALE)
  })

  test('a conversation cleared since is not handed off', async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, ASKED_AT)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await begin($, asks(seen)[0])
    expect((await arm($)).deny).toBe(STALE)
  })

  test("the operator's own handoff held over to its turn is theirs: it can be armed again there, and it crosses", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await idle($, on)
    await pass($, seen, ASKED_AT)
    await typed($)
    const own = await begin($, '/handoff')
    await arm($)
    await refuse($)
    await end($, own)
    await flush($)
    const turnId = await begin($, asks(seen)[0])
    expect((await arm($)).deny).toBeUndefined()
    await end($, turnId)
    await settle($, () => seen.compacts.length > 0)
    expect(seen.compacts).toEqual([OWN])
  })

  test("the operator's /handoff whose words quote the request is never refused by it", async ($, on) => {
    const { ask } = await overtaken($, on)
    await typed($, OPERATOR, ask)
    await begin($, `/handoff ${ask}`)
    expect((await arm($)).deny).toBeUndefined()
  })

  test("a prompt of the operator's that quotes the request is no request: claude can hand off in its turn", async ($, on) => {
    const { ask } = await overtaken($, on)
    const quote = `what does this mean? ${ask}`
    await prompt($, OPERATOR, quote)
    await begin($, quote)
    expect((await arm($)).deny).toBeUndefined()
  })

  test('a quote that did not enter does not make the request itself pass for one', async ($, on) => {
    const { ask } = await overtaken($, on)
    await prompt($, OPERATOR, `DROP ${ask}`)
    await begin($, ask)
    expect((await arm($)).deny).toBe(STALE)
  })

  // the quote's turn takes the request's place, as it did before, with less
  // power than a plain message; the request itself then comes too late.
  for (const origin of [{ kind: 'peer' }, { kind: 'channel', server: 'slack' }, OPERATOR] as PromptOrigin[]) {
    test(`a message from ${origin.kind} that quotes the request while it waits gets the idle handoff, a compaction, and the request itself is out of date`, async ($, on) => {
      const seen = await idle($, on)
      await pass($, seen, ASKED_AT)
      const ask = asks(seen)[0] ?? ''
      await prompt($, origin, ask)
      const quoted = await begin($, ask)
      const armed = await arm($, { shape: 'clear' })
      expect(String(armed.result)).toContain('This idle handoff compacts.')
      await end($, quoted)
      await settle($, () => seen.compacts.length > 0)
      expect(seen.compacts).toEqual([OWN])
      expect(seen.submits.filter(text => text.includes(NEXT))).toEqual([])
      await begin($, ask)
      expect((await arm($)).deny).toBe(STALE)
    })
  }

  acrossReload(
    'a request sent before a reload of the mod, with a turn ahead of it since, is out of date too',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await turn($, seen)
      await pass($, seen, ASKED_AT)
      expect(asks(seen)).toHaveLength(1)
      kept.files.set('/projects/demo/ask', asks(seen)[0] ?? '')
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await turn($, seen)
      await begin($, kept.files.get('/projects/demo/ask'))
      expect((await arm($)).deny).toBe(STALE)
    },
  )
})
