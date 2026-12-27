// the idle handoff on the mod's own timer: Claude Code runs no idle
// compaction near the plan's usage limit, so the mod asks claude itself,
// shortly before the prompt cache expires.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionPromptCache } from 'claude-code'
import type { Options, Seen } from './harness'
import { EARLIER, HOME, OPERATOR, OWN, SESSION_ID, START, acrossReload, arm, begin, command, drain, end, flush, prompt, session, settle } from './harness'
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

  test('a five-minute cache is not waited for', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($, 'the work')
    afterRequest(seen)
    seen.promptCache = { isWarm: true, ttl: '5m', expiresAt: seen.clock.now() + 5 * MINUTE }
    await end($, turnId)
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

  test('while a main turn runs, claude is asked nothing', async ($, on) => {
    const seen = await idle($, on)
    await prompt($, OPERATOR, 'a long task')
    await begin($, 'a long task')
    await pass($, seen, HOUR)
    expect(seen.submits).toEqual([])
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
})
