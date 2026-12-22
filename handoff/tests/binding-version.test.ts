import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { Seen } from './harness'
import { HOLD, IN_FLIGHT, LONG_LIMIT, OPERATOR, PRESENTATION, SESSION_ID, arm, begin, drain, end, flush, offElsewhere, refusals, refuse, session, typed, handoffTurnText } from './harness'

const CHECK_LATE: Plugin = {
  name: 'check-late',
  tier: 'prepend',
  register(on) {
    let isArmed = false
    let answer: (() => void) | null = null
    on('command.run', { command: 'check-late' }, () => {
      isArmed = true
      return { text: '' }
    })
    // a round trip that reads no rule, while a query may be armed.
    on('command.run', { command: 'check-pump' }, () => ({ text: '' }))
    on('command.run', { command: 'check-answer' }, () => {
      answer?.()
      answer = null
      return { text: '' }
    })
    on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, async ($, e, next) => {
      if (!isArmed) return next(e)
      isArmed = false
      await $.ui.log('check-late: a query waits')
      await new Promise<void>(resolve => {
        answer = resolve
      })
      return next(e)
    })
  },
}
// above the mod, at the next main turn end once /turn-end-early arms it: it
// settles at once, as at Esc, and the engine goes on while the mod's hook
// beneath it still runs.
const SETTLES_FIRST: Plugin = {
  name: 'settles-first',
  tier: 'prepend',
  register(on) {
    let isArmed = false
    on('command.run', { command: 'turn-end-early' }, () => {
      isArmed = true
      return { text: '' }
    })
    on('turn.complete', (_$, e, next) => {
      if (!isArmed || e.agentId !== undefined) return next(e)
      isArmed = false
      void next(e).catch(() => undefined)
      return { text: e.answer }
    })
  },
}
// the plugin store's answer for the project's setting, late: once
// /store-late <n> arms it, the nth read of the setting after that waits
// until /store-answer; every other read answers at once.
const STORE_WAITS = 'store-late: a read waits'
const STORE_LATE: Plugin = {
  name: 'store-late',
  tier: 'prepend',
  register(on) {
    let left = 0
    let answer: (() => void) | null = null
    on('command.run', { command: 'store-late' }, (_$, e) => {
      left = Number(e.args)
      return { text: '' }
    })
    on('command.run', { command: 'store-answer' }, () => {
      answer?.()
      answer = null
      return { text: '' }
    })
    on('store.get', async ($, e, next) => {
      if (left <= 0 || !e.key.startsWith('setting:')) return next(e)
      left -= 1
      if (left > 0) return next(e)
      await $.ui.log('store-late: a read waits')
      await new Promise<void>(resolve => {
        answer = resolve
      })
      return next(e)
    })
  },
}
// a plugin above the mod that reports the key of each state write the mod
// makes, in order. a test's plugin runs in a scope of its own, so it reports
// through the log.
const WRITES: Plugin = {
  name: 'writes',
  tier: 'prepend',
  register(on) {
    on('state.set', { plugin: 'auto-handoff' }, async ($, e, next) => {
      await $.ui.log(`state.set ${e.key}`)
      return next(e)
    })
  },
}
function plain($: Engine, word: string, args = '') {
  return $.command.run({ command: word, args, origin: OPERATOR, presentation: PRESENTATION })
}
const WAITS = 'check-late: a query waits'
// round trips that read no rule, until the late query is waiting: the
// mod's hooks reach it on their own time, and a status would make the
// query itself.
async function untilWaiting($: Engine, seen: Seen) {
  for (let i = 0; i < 200 && !seen.logs.includes(WAITS); i++) await plain($, 'check-pump')
  if (!seen.logs.includes(WAITS)) throw new Error('the late query never came')
}
// the same, until the setting's late read is waiting.
async function untilReadWaits($: Engine, seen: Seen) {
  for (let i = 0; i < 200 && !seen.logs.includes(STORE_WAITS); i++) await plain($, 'check-pump')
  if (!seen.logs.includes(STORE_WAITS)) throw new Error('the late read never came')
}
async function operatorHandsOff($: Engine, seen: Seen) {
  await typed($, OPERATOR, 'compact')
  const turnId = await begin($, handoffTurnText('compact'))
  expect((await arm($)).deny).toBeUndefined()
  await end($, turnId)
  await flush($)
  expect(seen.compacts.length).toBe(1)
}
type Path = 'timer' | 'turn end'
type Window = 'rules' | 'setting'
// claude's handoff, taken to cancel on `path`, with the read of `window`
// waiting: from the hold timer after a crossing the engine refused, or from a
// turn end the engine went on without.
async function cancelWaits($: Engine, seen: Seen, path: Path, window: Window = 'rules') {
  if (path === 'timer') await refuse($)
  const turnId = await begin($)
  expect((await arm($)).deny).toBeUndefined()
  if (path === 'timer') {
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
  }
  offElsewhere(seen)
  // the check of the auto-compact window that follows the turn end reads the
  // setting too: it is past before the late read is armed.
  if (path === 'timer') await seen.clock.advance(2_000)
  if (path === 'turn end') await plain($, 'turn-end-early')
  await plain($, window === 'rules' ? 'check-late' : 'store-late', window === 'rules' ? '' : '1')
  if (path === 'timer') await seen.clock.advance(HOLD)
  else await end($, turnId)
  if (window === 'rules') await untilWaiting($, seen)
  else await untilReadWaits($, seen)
}
// the read answers, and every message that follows goes: the cancellations sent.
async function cancellations($: Engine, seen: Seen, window: Window = 'rules'): Promise<number> {
  await plain($, window === 'rules' ? 'check-answer' : 'store-answer')
  await flush($)
  await seen.clock.advance(HOLD)
  await drain(seen)
  await flush($)
  return seen.submits.filter(text => text.startsWith('Your handoff was cancelled')).length
}
const PATHS: Path[] = ['timer', 'turn end']
const plugins = (path: Path) => [path === 'timer' ? IN_FLIGHT : SETTLES_FIRST, CHECK_LATE, STORE_LATE]

test('an arm moves the binding before it publishes its handoff', { plugins: [WRITES] }, async ($, on) => {
  const seen = await session($, on)
  await begin($)
  const before = seen.logs.length
  expect((await arm($)).deny).toBeUndefined()
  const keys = seen.logs.slice(before).filter(line => line.startsWith('state.set ')).map(line => line.split(' ')[1])
  expect(keys.filter(key => key === 'cancelBinding' || key === 'pending')).toEqual(['cancelBinding', 'pending'])
})

// another plugin's hook refuses the binding's writes, or its reads, while the
// pending handoff's version still answers: the count stands in for the binding.
describe('a refused binding operation, with the pending handoff answering', () => {
  for (const path of PATHS) {
    for (const refused of ['writes', 'reads'] as const) {
      for (const newer of [false, true]) {
        test(`${path}: with the binding's ${refused} refused, the cancellation is ${newer ? "not sent after a newer handoff of the operator's" : 'sent'}`, {
          plugins: plugins(path), timeoutMs: LONG_LIMIT,
        }, async ($, on) => {
          if (refused === 'writes') {
            on('state.set', { plugin: 'auto-handoff' }, (_$, e, next) => {
              if (e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
              return next(e)
            })
          } else {
            on('state.get', { plugin: 'auto-handoff' }, (_$, e, next) => {
              if (e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
              return next(e)
            })
          }
          const seen = await session($, on)
          await cancelWaits($, seen, path)
          if (newer) await operatorHandsOff($, seen)
          expect(await cancellations($, seen)).toBe(newer ? 0 : 1)
        })
      }
    }
  }
})

// with the pending handoff's probe refused too, the count alone decides, as
// it did before the binding.
describe('a refused probe of the pending handoff', () => {
  for (const path of PATHS) {
    for (const window of ['rules', 'setting'] as const) {
      for (const newer of [false, true]) {
        test(`${path}, during the ${window} read: the count alone decides: the cancellation is ${newer ? "not sent after a newer handoff of the operator's" : 'sent'}`, {
          plugins: plugins(path), timeoutMs: LONG_LIMIT,
        }, async ($, on) => {
          const kept = { state: new Map(), files: new Map(), store: new Map(), now: null }
          on('state.set', { plugin: 'auto-handoff' }, (_$, e, next) => {
            if (e.key === 'cancelBinding' || (e.key === 'pending' && e.ifVersion !== undefined &&
              e.ifVersion !== (kept.state.get('auto-handoff/pending/')?.version ?? 0))) {
              return { deny: 'binding unavailable' } as never
            }
            return next(e)
          })
          const seen = await session($, on, { kept })
          await cancelWaits($, seen, path, window)
          if (newer) await operatorHandsOff($, seen)
          expect(await cancellations($, seen, window)).toBe(newer ? 0 : 1)
        })
      }
    }
  }
})

test('a session that ends while the rules are read, with the binding refused, is not sent the old cancellation', {
  plugins: plugins('timer'), timeoutMs: LONG_LIMIT,
}, async ($, on) => {
  on('state.set', { plugin: 'auto-handoff' }, (_$, e, next) => {
    if (e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
    return next(e)
  })
  const seen = await session($, on)
  await cancelWaits($, seen, 'timer')
  await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
  expect(await cancellations($, seen)).toBe(0)
  expect(seen.logs.some(line => line.startsWith('the message that the handoff was cancelled is not sent'))).toBe(true)
})

// the hold timer takes the held-over handoff to cancel while the arm's reply,
// held by another plugin's hook after the handoff landed, has not come back:
// the arm's count comes after the consume read it, and nothing has written
// the pending handoff since the consume.
test('from the hold timer: an arm reply held after publication must not invalidate its own cancellation', {
  plugins: [IN_FLIGHT, CHECK_LATE], timeoutMs: LONG_LIMIT,
}, async ($, on) => {
  let isHeld = false, isOnce = true, armed = false
  let releaseReply: (() => void) | undefined
  on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => {
    const result = await next(e)
    if (isOnce && e.key === 'pending' && e.value !== null) {
      isOnce = false
      isHeld = true
      await new Promise<void>(resolve => { releaseReply = resolve })
    }
    return result
  })
  const seen = await session($, on)
  await refuse($)
  const turnId = await begin($)
  const arming = arm($).then(result => { armed = true; return result })
  for (let i = 0; i < 200 && !(isHeld || armed); i++) await plain($, 'check-pump')
  expect({ isHeld, armed }).toEqual({ isHeld: true, armed: false })
  await end($, turnId)
  await flush($)
  expect(refusals(seen)).toBe(1)
  offElsewhere(seen)
  await plain($, 'check-late')
  await seen.clock.advance(HOLD)
  await untilWaiting($, seen)
  releaseReply?.()
  expect((await arming).deny).toBeUndefined()
  expect(await cancellations($, seen)).toBe(1)
})

// a re-arm that read the handoff before the turn end consumed it moves the
// binding, then its compare-and-set is refused: it is no newer handoff, and
// the cancellation of the handoff consumed is sent.
test('a re-arm refused by the consume does not drop the cancellation', { plugins: [CHECK_LATE], timeoutMs: LONG_LIMIT }, async ($, on) => {
  let bindingWait = false, armed = false, rulesWait = false, delayRules = false, isHolding = false
  let releaseBinding: (() => void) | undefined, releaseRules: (() => void) | undefined
  on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => {
    if (isHolding && e.key === 'cancelBinding' && e.ifVersion === undefined) {
      isHolding = false
      bindingWait = true
      await new Promise<void>(resolve => { releaseBinding = resolve })
    }
    return next(e)
  })
  on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, async (_$, e, next) => {
    if (delayRules) {
      delayRules = false
      rulesWait = true
      await new Promise<void>(resolve => { releaseRules = resolve })
    }
    return next(e)
  })
  const seen = await session($, on)
  const id = await begin($)
  expect((await arm($)).deny).toBeUndefined()
  isHolding = true
  const rearming = arm($).then(result => { armed = true; return result })
  for (let i = 0; i < 200 && !(bindingWait || armed); i++) await plain($, 'check-pump')
  expect({ bindingWait, armed }).toEqual({ bindingWait: true, armed: false })
  offElsewhere(seen)
  delayRules = true
  const ending = end($, id)
  for (let i = 0; i < 200 && !rulesWait; i++) await plain($, 'check-pump')
  expect(rulesWait).toBe(true)
  releaseBinding?.()
  expect((await rearming).deny).toBe('Another handoff call landed at the same moment. Call it again.')
  releaseRules?.()
  await ending
  expect(await cancellations($, seen)).toBe(1)
})

// A fresh module's session end writes the session binding and resets the
// pending handoff, without moving the old copy's module variables. This
// models that shared-state effect, as the reload stand-ins for an arm do.
describe('a cancellation waiting across a reload, at the session end', () => {
  for (const path of PATHS) {
    test(`${path}: a fresh copy's session end during the rules read`, {
      plugins: plugins(path), timeoutMs: LONG_LIMIT,
    }, async ($, on) => {
      const kept = { state: new Map(), files: new Map(), store: new Map(), now: null }
      const seen = await session($, on, { kept })
      await cancelWaits($, seen, path)
      const binding = kept.state.get('auto-handoff/cancelBinding/')?.version ?? 0
      kept.state.set('auto-handoff/cancelBinding/', { value: null, version: binding + 1 })
      const handoff = kept.state.get('auto-handoff/pending/')?.version ?? 0
      kept.state.set('auto-handoff/pending/', { value: null, version: handoff + 1 })
      expect(await cancellations($, seen)).toBe(0)
      expect(seen.logs.some(line => line.startsWith('the message that the handoff was cancelled is not sent'))).toBe(true)
    })
  }
})

// An earlier timer crossing can finish its in-flight refusal after a later
// arm was consumed. holdOver republishes that earlier handoff unconditionally.
// This is bookkeeping for the earlier arm, not a successful newer tool arm.
for (const isRefused of [false, true]) {
  test(`an earlier crossing held over late must not supersede a later cancellation${isRefused ? ", with the binding's writes refused" : ''}`, {
    plugins: [SETTLES_FIRST, CHECK_LATE], timeoutMs: LONG_LIMIT,
  }, async ($, on) => {
    const kept = { state: new Map(), files: new Map(), store: new Map(), now: null }
    if (isRefused) {
      on('state.set', { plugin: 'auto-handoff' }, (_$, e, next) => {
        if (e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
        return next(e)
      })
    }
    const seen = await session($, on, { kept })
    const turnId = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    const earlier = { ...kept.state.get('auto-handoff/pending/').value,
      turnId: null, isHeldOver: true, isNoted: false }
    expect((await arm($)).deny).toBeUndefined()
    offElsewhere(seen)
    await plain($, 'turn-end-early')
    await plain($, 'check-late')
    await end($, turnId)
    await untilWaiting($, seen)
    const key = 'auto-handoff/pending/'
    const version = kept.state.get(key).version
    kept.state.set(key, { value: earlier, version: version + 1 })
    await plain($, 'check-answer')
    await flush($)
    await seen.clock.advance(HOLD)
    await drain(seen)
    await flush($)
    expect(seen.submits.filter(text => text.startsWith('Your handoff was cancelled')).length).toBe(1)
  })
}
