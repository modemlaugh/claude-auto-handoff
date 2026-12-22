// a handoff can be armed while the mod's check of the auto-compact window
// waits for an answer of Claude Code's. whichever answer that is, the check
// must see the handoff, and leave the window alone until the handoff is over.
import { describe, expect, test } from 'claude-code/testing'
import { LONG_LIMIT, OWN, ROOT, SESSION_ID, arm, begin, end, flush, overheard, session } from './harness'
import type { HostCalls } from './harness'
import { CONTINUATION } from './queued-input-shared'
import { FULL, SAVED_400, resize, soon } from './auto-compact-shared'

describe('a handoff armed while the auto-compact window is being checked', () => {
  // one session after another, each with a turn that runs while the check of
  // the session's start comes. in the first, the handoff is armed inside the
  // check's first call to Claude Code, in the second inside its second, and so
  // on, until a session where the check made no further call before its
  // command: nothing was armed there, so the command runs, which shows that
  // the check was at work in all of them. how many calls there are, and which,
  // is the mod's own matter. the sessions share one load of the mod, as the
  // test kit loads it once for a test.
  test('inside any call that the check makes: no command, the handoff crosses as ever, and the next moment corrects', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const calls: HostCalls = {}
    const seen = await session($, overheard(on, calls))
    const armedInside: string[] = []
    for (;;) {
      resize(seen, SAVED_400)
      seen.ran = []
      seen.compacts = []
      const turnId = await begin($, 'some work')
      await flush($)
      seen.order = []
      let made = 0
      let where = ''
      let answer = ''
      calls.inside = async name => {
        // the command itself, and what follows it: too late for the handoff.
        if (name === 'command.run') {
          calls.inside = undefined
          return
        }
        made += 1
        if (made <= armedInside.length) return
        calls.inside = undefined
        where = name
        answer = String((await arm($)).result)
      }
      await seen.clock.advance(2_000)
      calls.inside = undefined
      await flush($)
      if (where === '') {
        expect(seen.ran).toEqual([FULL])
        break
      }
      armedInside.push(where)
      const what = `call ${armedInside.length}, ${where}`
      expect(answer, what).toMatch(/^Armed\./)
      expect(seen.ran, what).toEqual([])
      await end($, turnId)
      await soon($, seen)
      expect(seen.ran, what).toEqual([])
      expect(seen.compacts, what).toEqual([OWN])
      const next = await begin($, seen.submits.at(-1))
      await end($, next)
      await soon($, seen)
      expect(seen.ran, what).toEqual([FULL])
      expect(seen.order, what).toEqual([
        'compaction starts', 'compaction ends', `prompt ${CONTINUATION}`, `turn ${CONTINUATION}`, 'autocompact asked', 'autocompact ends',
      ])
      await $.session.end({ reason: 'other', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
      await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    }
    expect(armedInside.length).toBeGreaterThan(0)
  })
})
