import { expect, test } from 'claude-code/testing'
import { AUTO_TARGET, HOLD, IDLE_UNDER_OFF, IN_FLIGHT, LONG_LIMIT, TELL, arm, begin, command, end, flush, offElsewhere, refuse, session, settle } from './harness'

for (const value of ['default off', 'default on', 'default']) {
  test(`a rejected rules read preserves ${value}`, async ($, on) => {
    let rejects = false
    on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, async (_$, e, next) => {
      if (!rejects) return next(e)
      throw new Error('rules unavailable')
    })
    const seen = await session($, on)
    await command($, 'default off')
    rejects = true
    const answer = await command($, value)
    const enabled = value === 'default on'
    expect(seen.store.get('default-setting')).toEqual({ enabled })
    const prefix = value === 'default' ? 'The default is OFF' : `The default is now ${enabled ? 'ON' : 'OFF'}`
    const means = enabled ? 'Claude may hand off on its own at a clean seam' : 'Claude hands off only when you type /handoff'
    expect(answer.text).toBe(`${prefix}: in a project with no setting of its own, ${means}.`)
  })
}
for (const value of ['', 'status']) {
  test(`a rejected rules read preserves status ${value || 'bare'}`, async ($, on) => {
    let rejects = false
    on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, async (_$, e, next) => {
      if (!rejects) return next(e)
      throw new Error('rules unavailable')
    })
    await session($, on)
    await command($, 'off')
    const expected = (await command($, value)).text
    expect(expected).toBe(`Auto-handoff is OFF: Claude hands off only when you type /handoff. ${IDLE_UNDER_OFF} ${AUTO_TARGET}`)
    rejects = true
    expect((await command($, value)).text).toBe(expected)
  })
}
for (const timer of [false, true]) {
  test(`a rejected rules read preserves cancellation at ${timer ? 'timer' : 'turn end'}`, { plugins: timer ? [IN_FLIGHT] : [], timeoutMs: LONG_LIMIT }, async ($, on) => {
    let rejects = false
    on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, async (_$, e, next) => {
      if (!rejects) return next(e)
      throw new Error('rules unavailable')
    })
    const seen = await session($, on)
    if (timer) await refuse($)
    const turnId = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    if (timer) { await end($, turnId); await flush($) }
    rejects = true
    offElsewhere(seen)
    if (!timer) await end($, turnId)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.submits.length > 0)
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([`Your handoff was cancelled: auto-handoff is off for this project. Keep working; once the context reaches 65% of the window, ${TELL}.`])
  })
}
