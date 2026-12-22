// helpers that the auto-compact window's test files share. Claude Code
// compacts on its own when the context nears that window, which can be
// smaller than the model's: the mod sets it to the model's full window, with
// Claude Code's own /autocompact, and counts against the smaller one while it
// cannot.
import type { Engine } from 'claude-code/testing'
import type { On, PromptOrigin } from 'claude-code'
import { OPERATOR, PRESENTATION, SESSION_ID, TRANSCRIPT, begin, end, flush, session } from './harness'
import type { Options, Seen } from './harness'
import { engineClears } from './clear-shared'

// the command that sets the full window of a 1M model.
export const FULL = 'autocompact 1000000'
// the lines the operator sees, word for word, on a 1M model whose window for
// auto-compact was 400K.
export const HELD =
  "set Claude Code's auto-compact window to 1000K tokens, this model's full window: with a smaller one, Claude Code " +
  "can compact on its own before auto-handoff's ceiling. The size is saved in your user settings. To keep a smaller one, " +
  'turn auto-handoff off here (/auto-handoff off), then set it with /autocompact.'
export const NOT_HELD =
  'the auto-compact window is 400K tokens, and /autocompact 1000000 did not take effect in this session. Claude Code ' +
  'compacts on its own before that size, so the gauge and the ceiling count against it. The mod does not try again for ' +
  'this model in this session.'
export const BY_ENV =
  'CLAUDE_CODE_AUTO_COMPACT_WINDOW sets the auto-compact window to 400K tokens, and a plugin cannot change it in a ' +
  'running session. Claude Code compacts on its own before that size, so the gauge and the ceiling count against it. ' +
  'Unset it, or set it to 1000000, for auto-handoff to use the full window.'

// what Claude Code reports of the size at which it compacts, and the
// model's window.
export type Size = Partial<Seen['autoCompact']> & { window?: number }
// a 1M model at 400K: by a size that a person saved, by Claude Code's own
// default after a first reply, and by the environment variable.
export const SAVED_400: Size = { raw: 400_000, source: 'settings' }
export const DEFAULT_400: Size = { raw: 400_000, source: 'experiment' }
export const ENV_400: Size = { raw: 400_000, source: 'env' }
// a 1M model with no saved size, before the first reply.
export const UNSAVED: Size = { raw: 1_000_000, source: 'model-default' }
// the session's model at its start, and another one.
export const OPUS = 'claude-opus-5-6'
export const SONNET = 'claude-sonnet-5-6'

export function resize(seen: Seen, { window, ...size }: Size) {
  if (window !== undefined) seen.usage = { ...seen.usage, window }
  Object.assign(seen.autoCompact, size)
}

// a session that starts with this size. the clock has not moved yet.
export async function opened($: Engine, on: On, size: Size, options: Options = {}): Promise<Seen> {
  const seen = await session($, on, options)
  resize(seen, size)
  return seen
}

// the time passes within which a moment's check is done, and what it started
// runs to its end.
export async function soon($: Engine, seen: Seen) {
  await seen.clock.advance(2_000)
  await flush($)
}

// a session that starts with nothing to correct, past its start's check.
export async function settled($: Engine, on: On, options: Options = {}): Promise<Seen> {
  const seen = await session($, on, options)
  await soon($, seen)
  return seen
}

// a main turn that starts and ends.
export async function turn($: Engine, reason?: Parameters<typeof end>[2]) {
  await end($, await begin($, 'some work'), reason)
}

// a /model command, whoever runs it. `size`: what the model it moves to has.
export function model($: Engine, seen: Seen, size: Size = {}, { args = 'opus', origin = OPERATOR }: { args?: string; origin?: PromptOrigin } = {}) {
  seen.inModel = async () => resize(seen, size)
  return $.command.run({ command: 'model', args, origin, presentation: PRESENTATION })
}

// the conversation goes on from another one (resume), or from a copy of
// itself (fork).
function starts($: Engine, source: 'resume' | 'fork') {
  return $.classic.SessionStart({ source, session_id: SESSION_ID, transcript_path: TRANSCRIPT } as Parameters<Engine['classic']['SessionStart']>[0])
}

// each moment, after the session's start, at which the mod looks at the size
// again and that needs no change of its setting.
export const MOMENTS: [string, ($: Engine, seen: Seen) => Promise<unknown>][] = [
  ['the start after a /clear', $ => engineClears($)],
  ['a resume', $ => starts($, 'resume')],
  ['a fork', $ => starts($, 'fork')],
  ['a /model command', ($, seen) => model($, seen)],
  ["a main turn's end", $ => turn($)],
]

// the session's start and each of those moments, one after the other, each
// with its time.
export async function everyMoment($: Engine, seen: Seen) {
  await soon($, seen)
  for (const [, comes] of MOMENTS) {
    await comes($, seen)
    await soon($, seen)
  }
}

// the /autocompact commands the mod ran, in order; the refused ones are in
// seen.refusedRuns.
export function corrections(seen: Seen): string[] {
  return seen.ran.filter(line => line.startsWith('autocompact'))
}

// the lines the operator saw about the size, in order.
export function lines(seen: Seen): string[] {
  return seen.logs.filter(line => /auto-compact window|autocompact|AUTO_COMPACT/i.test(line))
}
