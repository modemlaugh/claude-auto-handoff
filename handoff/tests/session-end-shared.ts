import { expect } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { Seen } from './harness'
import { HOLD, OPERATOR, PRESENTATION, arm, begin, drain, end, flush, offElsewhere, refusals, refuse } from './harness'

export const CHECK_LATE: Plugin = {
  name: 'check-late',
  tier: 'prepend',
  register(on) {
    let isArmed = false
    let answer: (() => void) | null = null
    on('command.run', { command: 'check-late' }, () => {
      isArmed = true
      return { text: '' }
    })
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
export const SETTLES_FIRST: Plugin = {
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
export const STORE_WAITS = 'store-late: a read waits'
export const STORE_LATE: Plugin = {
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
export function plain($: Engine, word: string, args = '') {
  return $.command.run({ command: word, args, origin: OPERATOR, presentation: PRESENTATION })
}
export const WAITS = 'check-late: a query waits'
export async function untilWaiting($: Engine, seen: Seen) {
  for (let i = 0; i < 200 && !seen.logs.includes(WAITS); i++) await plain($, 'check-pump')
  if (!seen.logs.includes(WAITS)) throw new Error('the late query never came')
}
export async function untilReadWaits($: Engine, seen: Seen) {
  for (let i = 0; i < 200 && !seen.logs.includes(STORE_WAITS); i++) await plain($, 'check-pump')
  if (!seen.logs.includes(STORE_WAITS)) throw new Error('the late read never came')
}
export async function pumpUntil($: Engine, done: () => boolean) {
  for (let i = 0; i < 200 && !done(); i++) await plain($, 'check-pump')
  return done()
}
export type Path = 'timer' | 'turn end'
export type Window = 'rules' | 'setting'
export async function cancelWaits($: Engine, seen: Seen, path: Path, window: Window = 'rules') {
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
export function cancels(seen: Seen, from = 0): number {
  return seen.submits.slice(from).filter(text => text.startsWith('Your handoff was cancelled')).length
}
export async function settleAll($: Engine, seen: Seen) {
  await flush($)
  await seen.clock.advance(HOLD)
  await drain(seen)
  await flush($)
}
