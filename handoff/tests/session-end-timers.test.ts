import { expect, test } from 'claude-code/testing'
import { HOLD, IN_FLIGHT, LONG_LIMIT, SESSION_ID, arm, begin, end, flush, refusals, refuse, session } from './harness'
import { CHECK_LATE, plain, pumpUntil, settleAll } from './session-end-shared'

test('the hold timer, due while the session end is under way, does not cross the held handoff', {
  plugins: [IN_FLIGHT, CHECK_LATE], timeoutMs: LONG_LIMIT,
}, async ($, on) => {
  let holdFirst = false, firstWait = false, firstKey = ''
  let release: (() => void) | undefined
  const gate = async (key: string) => {
    if (!holdFirst) return
    holdFirst = false
    firstWait = true
    firstKey = key
    await new Promise<void>(resolve => { release = resolve })
  }
  on('state.get', { plugin: 'auto-handoff' }, async (_$, e, next) => { await gate(`get ${e.key}`); return next(e) })
  on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => { await gate(`set ${e.key}`); return next(e) })
  const seen = await session($, on)
  await refuse($)
  const turnId = await begin($)
  expect((await arm($)).deny).toBeUndefined()
  await end($, turnId)
  await flush($)
  expect(refusals(seen)).toBe(1)
  // the handoff is held over, its hold timer armed; auto-handoff is on.
  const compacts = seen.compacts.length
  const submits = seen.submits.length
  holdFirst = true
  const ending = $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
  expect(await pumpUntil($, () => firstWait)).toBe(true)
  await seen.clock.advance(HOLD)
  for (let i = 0; i < 20; i++) await plain($, 'check-pump')
  const during = { compacts: seen.compacts.length - compacts, submits: seen.submits.slice(submits) }
  release?.()
  await ending
  await settleAll($, seen)
  const after = { compacts: seen.compacts.length - compacts, submits: seen.submits.slice(submits) }
  const logs = seen.logs.slice(-8)
  expect({ firstKey, during, after, logs }).toEqual({ firstKey, during: { compacts: 0, submits: [] }, after: { compacts: 0, submits: [] }, logs })
})
