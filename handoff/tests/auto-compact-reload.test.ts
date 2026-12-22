// what the mod remembers of a model whose auto-compact window it cannot
// correct lasts as long as the Claude Code process: over a hot reload of the
// mod, which drops its module variables, and over a /clear, which drops the
// session's state. a new process starts with nothing remembered.
import { describe, expect } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { ROOT, SESSION_ID, TRANSCRIPT, acrossReload } from './harness'
import type { Kept, Seen } from './harness'
import { CLEARED_ID } from './clear-shared'
import { BY_ENV, DEFAULT_400, ENV_400, FULL, NOT_HELD, UNSAVED, lines, opened, resize, soon, turn } from './auto-compact-shared'
import type { Size } from './auto-compact-shared'

// a session where /autocompact answers and changes nothing, past its start's
// check. after a reload, the same session, whose start the mod sees again.
async function overridden($: Engine, on: On, kept: Kept, size: Size): Promise<Seen> {
  const seen = await opened($, on, size, { kept })
  seen.autocompact = 'overridden'
  await soon($, seen)
  return seen
}

// the operator's /clear, with the engine's drop of the session's state.
async function clears($: Engine, seen: Seen, kept: Kept) {
  await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
  kept.state.clear()
  await $.classic.SessionStart({
    source: 'clear', session_id: CLEARED_ID, transcript_path: `${TRANSCRIPT}.cleared`, cwd: ROOT,
  } as Parameters<Engine['classic']['SessionStart']>[0])
  await soon($, seen)
}

describe('the auto-compact window over a reload of the mod', () => {
  acrossReload(
    'a correction that did not hold is not tried again, and its line is not said again',
    {},
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, DEFAULT_400)
      expect(seen.ran).toEqual([FULL])
      expect(lines(seen)).toEqual([NOT_HELD])
      return seen
    },
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, DEFAULT_400)
      await turn($)
      await soon($, seen)
      expect(seen.ran).toEqual([])
      expect(lines(seen)).toEqual([])
    },
  )

  acrossReload(
    'a correction that did not hold, before the size got smaller: the line still comes, once, and no second command',
    {},
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, UNSAVED)
      expect(seen.ran).toEqual([FULL])
      expect(lines(seen)).toEqual([])
      return seen
    },
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, UNSAVED)
      expect(lines(seen)).toEqual([])
      resize(seen, DEFAULT_400)
      for (let i = 0; i < 2; i++) {
        await turn($)
        await soon($, seen)
      }
      expect(seen.ran).toEqual([])
      expect(lines(seen)).toEqual([NOT_HELD])
    },
  )

  acrossReload(
    'a /clear and then a reload: still not tried again, and the line is not said again',
    {},
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, DEFAULT_400)
      await clears($, seen, kept)
      expect(seen.ran).toEqual([FULL])
      expect(lines(seen)).toEqual([NOT_HELD])
      return seen
    },
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, DEFAULT_400)
      expect(seen.ran).toEqual([])
      expect(lines(seen)).toEqual([])
    },
  )

  acrossReload(
    "the environment variable's line is not said again",
    {},
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, ENV_400)
      expect(lines(seen)).toEqual([BY_ENV])
      return seen
    },
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, ENV_400)
      await turn($)
      await soon($, seen)
      expect(lines(seen)).toEqual([])
    },
  )

  // the partner of the tests above: a new process has the project's files
  // and the plugin's store, and none of the session's state.
  acrossReload(
    'a new Claude Code process tries once more, and says once more that it did not hold',
    {},
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, DEFAULT_400)
      expect(seen.ran).toEqual([FULL])
      return seen
    },
    async ($, on, kept) => {
      kept.state.clear()
      const seen = await overridden($, on, kept, DEFAULT_400)
      expect(seen.ran).toEqual([FULL])
      expect(lines(seen)).toEqual([NOT_HELD])
    },
  )

  acrossReload(
    "a new Claude Code process says the environment variable's line once more",
    {},
    async ($, on, kept) => {
      const seen = await overridden($, on, kept, ENV_400)
      expect(lines(seen)).toEqual([BY_ENV])
      return seen
    },
    async ($, on, kept) => {
      kept.state.clear()
      const seen = await overridden($, on, kept, ENV_400)
      expect(lines(seen)).toEqual([BY_ENV])
    },
  )
})
