// helpers that the clear test files share.
import type { Engine, Plugin } from 'claude-code/testing'
import type { On } from 'claude-code'
import { ROOT, SESSION_ID, TRANSCRIPT, session, arm, begin, end, flush, turnEnd } from './harness'
import type { Options, Seen } from './harness'


export const CLEARED_ID = 'session-2'

export const CLEARED = 'You are on the other side of a handoff: this session was just cleared.'

export const GOAL_A = 'a.txt and b.txt exist in this folder'

export const GOAL_B = 'the report is written to report.md'


// the engine's session id: after a /clear, the conversation goes on under a
// new one. a test plugin's scope is its own, so the ids are written here.
export const NEW_ID_AT_CLEAR: Plugin = {
  name: 'new-id-at-clear',
  tier: 'prepend',
  register(on) {
    let id = 'session-1'
    on('session.id', () => ({ value: id }))
    on('session.end', async (_$, e, next) => {
      const result = await next(e)
      if (e.reason === 'clear') id = 'session-2'
      return result
    })
  },
}


// a session whose transcript exists and holds no goal record, unless the
// options give it other rows.
export function start($: Engine, on: On, options: Options = {}) {
  return session($, on, { ...options, files: { [TRANSCRIPT]: '', ...options.files } })
}


// the engine runs the /clear the mod requested: the session ends, and the
// conversation goes on under a new id from its SessionStart "clear", whose
// result the test reads.
export async function engineClears($: Engine) {
  await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
  const started = await $.classic.SessionStart({
    source: 'clear',
    session_id: CLEARED_ID,
    transcript_path: `${TRANSCRIPT}.cleared`,
    cwd: ROOT,
  } as Parameters<Engine['classic']['SessionStart']>[0])
  await flush($)
  return started
}


// a turn that arms a clear and ends, with the Stop input the engine raises.
export async function armedClear($: Engine, extra: Record<string, unknown> = {}, stop: Parameters<typeof turnEnd>[1] = {}) {
  const turnId = await begin($)
  const armed = await arm($, { shape: 'clear', ...extra })
  await turnEnd($, stop)
  await end($, turnId)
  return armed
}


export function fallbacks(seen: Seen): string[] {
  return seen.logs.filter(line => line.startsWith('compacting instead of clearing: '))
}
