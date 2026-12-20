import { expect, test } from 'claude-code/testing'
import { IN_FLIGHT, LONG_LIMIT, SESSION_ID, session } from './harness'
import { CHECK_LATE, SETTLES_FIRST, STORE_LATE, cancelWaits, cancels, plain, pumpUntil, settleAll } from './session-end-shared'
import type { Path, Window } from './session-end-shared'

for (const window of ['rules', 'setting'] as Window[]) for (const path of ['turn end', 'timer'] as Path[]) {
  test(`${path}: a cancellation whose ${window} read answers inside the session end is not sent`, {
    plugins: [path === 'timer' ? IN_FLIGHT : SETTLES_FIRST, CHECK_LATE, STORE_LATE], timeoutMs: LONG_LIMIT,
  }, async ($, on) => {
    let holdOwed = false, owedWait = false
    let releaseOwed: (() => void) | undefined
    on('state.get', { plugin: 'auto-handoff' }, async (_$, e, next) => {
      if (holdOwed && e.key === 'owed') {
        holdOwed = false
        owedWait = true
        await new Promise<void>(resolve => { releaseOwed = resolve })
      }
      return next(e)
    })
    const seen = await session($, on)
    await cancelWaits($, seen, path, window)
    const sent = seen.submits.length
    holdOwed = true
    const ending = $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(await pumpUntil($, () => owedWait)).toBe(true)
    await plain($, window === 'rules' ? 'check-answer' : 'store-answer')
    for (let i = 0; i < 20; i++) await plain($, 'check-pump')
    const inWindow = cancels(seen, sent)
    releaseOwed?.()
    await ending
    await settleAll($, seen)
    const logs = seen.logs.filter(line => line.includes('cancel'))
    expect({ inWindow, total: cancels(seen, sent), logs }).toEqual({ inWindow: 0, total: 0, logs })
  })
}

for (const window of ['rules', 'setting'] as Window[]) for (const path of ['turn end', 'timer'] as Path[]) {
  test(`${path}: a cancellation whose ${window} read answers inside the session end with the binding refused is not sent`, {
    plugins: [path === 'timer' ? IN_FLIGHT : SETTLES_FIRST, CHECK_LATE, STORE_LATE], timeoutMs: LONG_LIMIT,
  }, async ($, on) => {
    on('state.get', { plugin: 'auto-handoff' }, (_$, e, next) => {
      if (e.key === 'cancelBinding') return { deny: 'the binding is refused in the test' } as never
      return next(e)
    })
    on('state.set', { plugin: 'auto-handoff' }, (_$, e, next) => {
      if (e.key === 'cancelBinding') return { deny: 'the binding is refused in the test' } as never
      return next(e)
    })
    let holdOwed = false, owedWait = false
    let releaseOwed: (() => void) | undefined
    on('state.get', { plugin: 'auto-handoff' }, async (_$, e, next) => {
      if (holdOwed && e.key === 'owed') {
        holdOwed = false
        owedWait = true
        await new Promise<void>(resolve => { releaseOwed = resolve })
      }
      return next(e)
    })
    const seen = await session($, on)
    await cancelWaits($, seen, path, window)
    const sent = seen.submits.length
    holdOwed = true
    const ending = $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(await pumpUntil($, () => owedWait)).toBe(true)
    await plain($, window === 'rules' ? 'check-answer' : 'store-answer')
    for (let i = 0; i < 20; i++) await plain($, 'check-pump')
    const inWindow = cancels(seen, sent)
    releaseOwed?.()
    await ending
    await settleAll($, seen)
    const logs = seen.logs.filter(line => line.includes('cancel'))
    expect({ inWindow, total: cancels(seen, sent), logs }).toEqual({ inWindow: 0, total: 0, logs })
  })
}


