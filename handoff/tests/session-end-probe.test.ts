import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { Kept, Seen } from './harness'
import {
  HOLD, IN_FLIGHT, LONG_LIMIT, OPERATOR, SESSION_ID, arm, begin, end, flush, handoffTurnText, offElsewhere, refusals,
  refuse, session, typed,
} from './harness'
import { CHECK_LATE, SETTLES_FIRST, cancels, plain, pumpUntil, settleAll } from './session-end-shared'
import type { Path } from './session-end-shared'

// the overtaken check's own state operations, held by another plugin's hook:
// the pending probe (a write of null with the version from before the
// consume, which the consume moved on) and the binding check (a write of null
// with the binding's version). a session end or an arm of this copy that
// comes while one waits must still drop the old cancellation.

const PENDING = 'auto-handoff/pending/'
const newKept = (): Kept => ({ state: new Map(), files: new Map(), store: new Map(), now: null })
const version = (kept: Kept, key: string): number => kept.state.get(key)?.version ?? 0
const plugins = (path: Path) => [path === 'timer' ? IN_FLIGHT : SETTLES_FIRST, CHECK_LATE]

// claude's handoff, found off: from the hold timer after a crossing the
// engine refused, or from a turn end the engine went on without, set up to
// cross (crossNow).
async function cancelStarts($: Engine, seen: Seen, path: Path) {
  if (path === 'timer') await refuse($)
  const turnId = await begin($)
  expect((await arm($)).deny).toBeUndefined()
  if (path === 'timer') {
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
  }
  offElsewhere(seen)
  if (path === 'turn end') await plain($, 'turn-end-early')
  return turnId
}
async function crossNow($: Engine, seen: Seen, path: Path, turnId: string) {
  if (path === 'timer') await seen.clock.advance(HOLD)
  else await end($, turnId)
}
// the session end, held as it reads what it owes: after its binding write,
// before its reset of the pending handoff.
function holdOwed(on: Parameters<typeof session>[1]) {
  const held = { armed: false, waiting: false, release: undefined as (() => void) | undefined }
  on('state.get', { plugin: 'auto-handoff' }, async (_$, e, next) => {
    if (held.armed && e.key === 'owed') {
      held.armed = false
      held.waiting = true
      await new Promise<void>(resolve => { held.release = resolve })
    }
    return next(e)
  })
  return held
}

for (const path of ['turn end', 'timer'] as Path[]) {
  test(`${path}: a session end that begins while the pending probe waits drops the cancellation`, {
    plugins: plugins(path), timeoutMs: LONG_LIMIT,
  }, async ($, on) => {
    const kept = newKept()
    let isHolding = false, probeWait = false
    let releaseProbe: (() => void) | undefined
    on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => {
      if (isHolding && e.key === 'pending' && e.value === null && e.ifVersion !== undefined && e.ifVersion !== version(kept, PENDING)) {
        isHolding = false
        probeWait = true
        await new Promise<void>(resolve => { releaseProbe = resolve })
      }
      return next(e)
    })
    const owed = holdOwed(on)
    const seen = await session($, on, { kept })
    const turnId = await cancelStarts($, seen, path)
    isHolding = true
    await crossNow($, seen, path, turnId)
    expect(await pumpUntil($, () => probeWait)).toBe(true)
    const sent = seen.submits.length
    owed.armed = true
    const ending = $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(await pumpUntil($, () => owed.waiting)).toBe(true)
    releaseProbe?.()
    for (let i = 0; i < 20; i++) await plain($, 'check-pump')
    const inWindow = cancels(seen, sent)
    owed.release?.()
    await ending
    await settleAll($, seen)
    const logs = seen.logs.filter(line => line.includes('cancel'))
    expect({ inWindow, total: cancels(seen, sent), logs }).toEqual({ inWindow: 0, total: 0, logs })
  })
}

// the probe answers moved (a write that moved only the pending handoff, as a
// late hold-over does, stands in), and the binding check lands; its answer
// is held while the session end begins.
for (const path of ['turn end', 'timer'] as Path[]) {
  test(`${path}: a session end that begins while the binding check waits drops the cancellation`, {
    plugins: plugins(path), timeoutMs: LONG_LIMIT,
  }, async ($, on) => {
    const kept = newKept()
    let isProbing = false, isHolding = false, checkWait = false
    let releaseCheck: (() => void) | undefined
    on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => {
      if (isProbing && e.key === 'pending' && e.value === null && e.ifVersion !== undefined && e.ifVersion !== version(kept, PENDING)) {
        isProbing = false
        isHolding = true
        kept.state.set(PENDING, { value: kept.state.get(PENDING)?.value, version: version(kept, PENDING) + 1 })
        return next(e)
      }
      if (isHolding && e.key === 'cancelBinding' && e.ifVersion !== undefined) {
        isHolding = false
        const answer = await next(e)
        checkWait = true
        await new Promise<void>(resolve => { releaseCheck = resolve })
        return answer
      }
      return next(e)
    })
    const owed = holdOwed(on)
    const seen = await session($, on, { kept })
    const turnId = await cancelStarts($, seen, path)
    isProbing = true
    await crossNow($, seen, path, turnId)
    expect(await pumpUntil($, () => checkWait)).toBe(true)
    const sent = seen.submits.length
    owed.armed = true
    const ending = $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(await pumpUntil($, () => owed.waiting)).toBe(true)
    releaseCheck?.()
    for (let i = 0; i < 20; i++) await plain($, 'check-pump')
    const inWindow = cancels(seen, sent)
    owed.release?.()
    await ending
    await settleAll($, seen)
    const logs = seen.logs.filter(line => line.includes('cancel'))
    expect({ inWindow, total: cancels(seen, sent), logs }).toEqual({ inWindow: 0, total: 0, logs })
  })
}

// with the binding's operations refused, this copy's arm count stands in for
// the binding: an operator's handoff armed and crossed while the probe waits
// is counted, and the old cancellation is not sent after it; so too when the
// probe, once it has waited, is refused, and the count alone decides.
for (const probe of ['answers', 'is refused'] as const) for (const path of ['turn end', 'timer'] as Path[]) {
  test(`${path}: a newer handoff armed while the pending probe waits, then ${probe}, with the binding refused, drops the cancellation`, {
    plugins: plugins(path), timeoutMs: LONG_LIMIT,
  }, async ($, on) => {
    const kept = newKept()
    let isHolding = false, probeWait = false
    let releaseProbe: (() => void) | undefined
    on('state.get', { plugin: 'auto-handoff' }, (_$, e, next) => {
      if (e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
      return next(e)
    })
    on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => {
      if (e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
      if (isHolding && e.key === 'pending' && e.value === null && e.ifVersion !== undefined && e.ifVersion !== version(kept, PENDING)) {
        isHolding = false
        probeWait = true
        await new Promise<void>(resolve => { releaseProbe = resolve })
        if (probe === 'is refused') return { deny: 'pending unavailable' } as never
      }
      return next(e)
    })
    const seen = await session($, on, { kept })
    const turnId = await cancelStarts($, seen, path)
    isHolding = true
    await crossNow($, seen, path, turnId)
    expect(await pumpUntil($, () => probeWait)).toBe(true)
    const sent = seen.submits.length
    await typed($, OPERATOR, 'compact')
    const newer = await begin($, handoffTurnText('compact'))
    expect((await arm($)).deny).toBeUndefined()
    await end($, newer)
    await flush($)
    expect(seen.compacts.length).toBe(1)
    releaseProbe?.()
    for (let i = 0; i < 20; i++) await plain($, 'check-pump')
    await settleAll($, seen)
    const logs = seen.logs.filter(line => line.includes('cancel'))
    expect({ total: cancels(seen, sent), logs }).toEqual({ total: 0, logs })
  })
}
