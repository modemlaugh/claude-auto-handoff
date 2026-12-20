import { expect, test } from 'claude-code/testing'
import { arm, begin, end, offElsewhere, session, HOLD, LONG_LIMIT, SESSION_ID, OPERATOR, PRESENTATION } from './harness'

test('a refused binding write must not refuse an otherwise valid arm', async ($, on) => {
  on('state.set', { plugin: 'auto-handoff' }, (_$, e, next) => {
    if (e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
    return next(e)
  })
  await session($, on)
  await begin($)
  const answer = await arm($)
  expect(answer.deny).toBeUndefined()
  expect(String(answer.result)).toContain('Armed.')
})

test('a refused binding write must preserve the cancellation reply', { timeoutMs: LONG_LIMIT }, async ($, on) => {
  let refuse = false
  on('state.set', { plugin: 'auto-handoff' }, (_$, e, next) => {
    if (refuse && e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
    return next(e)
  })
  const seen = await session($, on)
  const id = await begin($)
  expect((await arm($)).deny).toBeUndefined()
  refuse = true
  offElsewhere(seen)
  await end($, id)
  await seen.clock.advance(HOLD)
  expect(seen.submits.filter(s => s.startsWith('Your handoff was cancelled')).length).toBe(1)
})

test('a refused binding write must not prevent session reset', async ($, on) => {
  let refuse = false
  on('state.set', { plugin: 'auto-handoff' }, (_$, e, next) => {
    if (refuse && e.key === 'cancelBinding') return { deny: 'binding unavailable' } as never
    return next(e)
  })
  const kept = { state: new Map(), files: new Map(), store: new Map(), now: null }
  await session($, on, { kept })
  await begin($)
  expect((await arm($)).deny).toBeUndefined()
  refuse = true
  await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
  expect(kept.state.get('auto-handoff/pending/')?.value ?? null).toBeNull()
})

test('an arm reply held after publication must not invalidate its own cancellation', { timeoutMs: LONG_LIMIT }, async ($, on) => {
  let bindingWait = false, armed = false, rulesWait = false, delayRules = false
  let releaseBinding: (() => void) | undefined, releaseRules: (() => void) | undefined
  on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => {
    const result = await next(e)
    if (e.key === 'pending' && e.value !== null) {
      bindingWait = true
      await new Promise<void>(resolve => { releaseBinding = resolve })
    }
    return result
  })
  on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, async (_$, e, next) => {
    if (delayRules) {
      rulesWait = true
      await new Promise<void>(resolve => { releaseRules = resolve })
    }
    return next(e)
  })
  on('command.run', { command: 'probe-pump' }, () => ({ text: '' }))
  const pump = () => $.command.run({ command: 'probe-pump', args: '', origin: OPERATOR, presentation: PRESENTATION })
  const seen = await session($, on)
  const id = await begin($)
  const arming = arm($).then(result => { armed = true; return result })
  for (let i = 0; i < 200 && !(bindingWait || armed); i++) await pump()
  expect(bindingWait || armed).toBe(true)
  offElsewhere(seen)
  delayRules = true
  const ending = end($, id)
  for (let i = 0; i < 200 && !rulesWait; i++) await pump()
  expect(rulesWait).toBe(true)
  releaseBinding?.()
  expect((await arming).deny).toBeUndefined()
  releaseRules?.()
  await ending
  await seen.clock.advance(HOLD)
  expect(seen.submits.filter(s => s.startsWith('Your handoff was cancelled')).length).toBe(1)
})
