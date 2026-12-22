import { describe, expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'
import type { PluginState } from 'claude-code'
import { SESSION_ID, session } from './harness'

// every value of the mod's state contract, as the session's end leaves it. a
// value the contract gains fails tsc here until this table names it.
const AT_END: { [K in keyof PluginState['auto-handoff']]: PluginState['auto-handoff'][K] } = {
  pending: null,
  cancelBinding: null,
  grant: null,
  turn: null,
  failures: null,
  retry: null,
  floor: null,
  reminded: null,
  watch: null,
  tripwire: null,
  unread: true,
  readingLogged: null,
  settingLogged: null,
  owed: null,
  message: null,
  idle: null,
  meter: null,
  pinned: null,
  resend: null,
  carrying: null,
  clearWait: null,
  run: null,
  windowNotes: null,
  undelivered: null,
}

// a plugin above the mod that reports each value the mod writes. a test's
// plugin runs in a scope of its own, so it reports through the log.
const WRITES: Plugin = {
  name: 'writes',
  tier: 'prepend',
  register(on) {
    on('state.set', { plugin: 'auto-handoff' }, async ($, e, next) => {
      await $.ui.log(`state.set ${e.key} ${JSON.stringify(e.value)}`)
      return next(e)
    })
  },
}

describe("the session's end", () => {
  test('every value of the state contract is reset', { plugins: [WRITES] }, async ($, on) => {
    const seen = await session($, on)
    const before = seen.logs.length
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    const written = Object.fromEntries(
      seen.logs
        .slice(before)
        .filter(line => line.startsWith('state.set '))
        .map(line => {
          const [, key, ...value] = line.split(' ')
          return [key, JSON.parse(value.join(' '))]
        }),
    )
    expect(written).toEqual(AT_END)
  })
})
