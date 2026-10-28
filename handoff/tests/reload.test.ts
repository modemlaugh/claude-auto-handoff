// a hot reload of the mod (a link install loads an edit or a pull into a
// running session about 30 seconds after it): the module starts over, its
// timers are gone, and the session's state stays. what a timer of the old
// instance would have sent still goes from the new one.
import { describe, expect } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import {
  OWN, HEADER, NEXT, OPERATOR, PRESENTATION, SELF, SETTING, IN_FLIGHT, settingText, session, arm, attempt, begin, end, flush,
  prompt, refuse, refusals, retries, settle, drain, acrossReload,
} from './harness'
import type { Seen } from './harness'
import { CLEARED, start, armedClear, engineClears, fallbacks } from './clear-shared'
import { PEER, CONTINUATION, TYPED } from './queued-input-shared'

// the log line of a refused continuation that waits 30 seconds to go again.
const WAITS = 'the continuation was refused: blocked in the test; sending it again in 30 seconds (2 of 10).'
const CANCELLED = 'Your handoff was cancelled'
const LATE_CLEAR = 'the /clear the mod asked for came after it compacted instead, so it does not run: it would take that conversation away.'

describe('a reload of the mod', () => {
  acrossReload(
    'a continuation refused twice, waiting to go again, still goes',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      const turnId = await begin($)
      await arm($)
      seen.refuse = 2
      await end($, turnId)
      await settle($, () => seen.drops.length >= 2)
      expect(seen.logs).toContain(WAITS)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await seen.clock.advance(30_000)
      await settle($, () => seen.submits.length > 0)
      expect(seen.submits).toEqual([CONTINUATION])
      await drain(seen)
      expect(seen.submits).toEqual([CONTINUATION])
    },
  )

  acrossReload(
    'a resend that already went is not sent again',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      const turnId = await begin($)
      await arm($)
      seen.refuse = 2
      await end($, turnId)
      await settle($, () => seen.drops.length >= 2)
      await seen.clock.advance(30_000)
      await settle($, () => seen.submits.length > 0)
      expect(seen.submits).toEqual([CONTINUATION])
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await drain(seen)
      expect(seen.submits).toEqual([])
    },
  )

  acrossReload(
    'a retry waiting for its time still goes',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept, compact: 'skip' })
      await attempt($, seen)
      await attempt($, seen)
      expect(retries(seen)).toHaveLength(1)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept, compact: 'skip' })
      await seen.clock.advance(30_000)
      await settle($, () => retries(seen).length > 0)
      expect(retries(seen)).toHaveLength(1)
    },
  )

  acrossReload(
    'a handoff held over for a turn that never started still crosses on its own',
    { plugins: [IN_FLIGHT] },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await refuse($)
      const turnId = await begin($)
      await arm($)
      await end($, turnId)
      await flush($)
      expect(refusals(seen)).toBe(1)
      expect(seen.compacts).toEqual([])
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await seen.clock.advance(5_000)
      await settle($, () => seen.submits.length > 0)
      expect(seen.compacts).toEqual([OWN])
      expect(seen.submits).toEqual([CONTINUATION])
    },
  )

  acrossReload(
    'a message for claude waiting for a turn that never started still goes',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      const turnId = await begin($)
      await arm($)
      const winner = await begin($, PEER)
      seen.files.set(SETTING, settingText(false))
      await end($, turnId)
      await flush($)
      await end($, winner)
      await flush($)
      expect(seen.submits).toEqual([])
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await seen.clock.advance(5_000)
      await settle($, () => seen.submits.length > 0)
      expect(seen.submits).toHaveLength(1)
      expect(seen.submits[0]).toContain(CANCELLED)
    },
  )

  // the module variable that holds a clear crossing outlives the clear,
  // where the session's state resets; a reload is the other way round.
  acrossReload(
    'a clear crossing waiting for its /clear still gives the cleared conversation the continuation',
    {},
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      await armedClear($)
      expect(seen.ran).toEqual(['clear'])
      return seen
    },
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      // the engine runs the queued /clear once the session is idle.
      expect((await $.command.run({ command: 'clear', args: '', origin: SELF, presentation: PRESENTATION })).text).toBe('')
      await engineClears($)
      expect(fallbacks(seen)).toEqual([])
      expect(seen.submits).toHaveLength(1)
      expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
    },
  )

  // the session start after the reload awaits several calls before it puts
  // the crossing back: the engine may dequeue the queued /clear meanwhile.
  acrossReload(
    'a clear crossing whose /clear comes before the session start after the reload is through still gives the cleared conversation the continuation',
    {},
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      await armedClear($)
      expect(seen.ran).toEqual(['clear'])
      return seen
    },
    async ($, on, kept) => {
      let answer: string | undefined
      // the clear runs to its end, the cleared conversation's start
      // included, before the session start after the reload goes on.
      const atRegister = async () => {
        if (answer !== undefined) return
        answer = (await $.command.run({ command: 'clear', args: '', origin: SELF, presentation: PRESENTATION })).text ?? ''
        if (answer === '') await engineClears($)
      }
      const seen = await start($, on, { kept, atRegister })
      expect(answer).toBe('')
      expect(seen.logs).not.toContain(LATE_CLEAR)
      expect(fallbacks(seen)).toEqual([])
      expect(seen.submits).toHaveLength(1)
      expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
      await seen.clock.advance(30_000)
      await flush($)
      expect(seen.compacts).toEqual([])
    },
  )

  // a reload just before the wait's end: the /clear comes once the wait is
  // over, before the session start puts the crossing back. let through, it
  // would race the fallback's timer, due at once.
  acrossReload(
    'a clear crossing whose /clear comes after its wait ended, before the session start after the reload, compacts instead',
    {},
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      await armedClear($)
      return seen
    },
    async ($, on, kept) => {
      kept.now = (kept.now ?? 0) + 31_000
      let answer: string | undefined
      const atRegister = async () => {
        if (answer !== undefined) return
        answer = (await $.command.run({ command: 'clear', args: '', origin: SELF, presentation: PRESENTATION })).text ?? ''
      }
      const seen = await start($, on, { kept, atRegister })
      expect(answer?.startsWith('auto-handoff: ')).toBe(true)
      expect(seen.logs).toContain('the /clear the mod asked for came after its wait ended, so it does not run: the mod compacts instead.')
      // the fallback's timer, armed with no time left, comes due.
      await seen.clock.advance(0)
      await settle($, () => seen.submits.length > 0)
      expect(seen.ends).toEqual([])
      expect(fallbacks(seen)).toEqual(['compacting instead of clearing: no clear followed the request.'])
      expect(seen.compacts).toEqual([OWN])
      expect(seen.submits).toHaveLength(1)
      expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    },
  )

  acrossReload(
    'a clear crossing whose /clear never comes still compacts instead when the wait ends',
    {},
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      await armedClear($)
      await seen.clock.advance(10_000)
      return seen
    },
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      await seen.clock.advance(19_000)
      await flush($)
      expect(seen.compacts).toEqual([])
      await seen.clock.advance(1_000)
      await settle($, () => seen.submits.length > 0)
      expect(fallbacks(seen)).toEqual(['compacting instead of clearing: no clear followed the request.'])
      expect(seen.compacts).toEqual([OWN])
      expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    },
  )

  acrossReload(
    'a clear crossing that compacted instead stays settled: its late /clear does not run',
    {},
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      await armedClear($)
      await seen.clock.advance(30_000)
      await settle($, () => seen.submits.length > 0)
      expect(fallbacks(seen)).toEqual(['compacting instead of clearing: no clear followed the request.'])
      return seen
    },
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      const ran = await $.command.run({ command: 'clear', args: '', origin: SELF, presentation: PRESENTATION })
      expect(ran.text).toBe(`auto-handoff: ${LATE_CLEAR}`)
      expect(seen.ends).toEqual([])
      expect(seen.submits).toEqual([])
    },
  )

  // a prompt dequeued as the crossing's compaction ended, still in the slow
  // hooks beneath the mod as the reload comes: the old instance would have
  // sent the continuation had it not entered.
  function onItsWay($: Engine, seen: Seen, text: string) {
    seen.gates.set(text, new Promise<void>(() => {}))
    seen.afterCompact = async () => raiseHeld($, text)
  }

  // the operator's prompt, which the slow hooks beneath hold for good. its
  // dispatch outlives the test: past a hook's budget (10 seconds) the kit
  // runs on beneath the held hook, where the test engine has no
  // implementation, and the prompt rejects. a test that raises one ends long
  // before that (in about a second, on a busy 4-core VM), so what the prompt
  // comes to then is not the test's: that rejection is let go, and any other
  // still fails the file.
  function raiseHeld($: Engine, text: string) {
    void prompt($, OPERATOR, text).catch((error: unknown) => {
      if (!String(error).includes('no implementation for prompt.submit')) throw error
    })
  }

  acrossReload(
    'a continuation left to a prompt on its way goes on its own when that prompt never entered',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      onItsWay($, seen, TYPED)
      const turnId = await begin($)
      await arm($)
      await end($, turnId)
      await flush($)
      expect(seen.logs.some(line => line.endsWith('the input that came in first carries the continuation.'))).toBe(true)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await seen.clock.advance(5_000)
      await settle($, () => seen.submits.length > 0)
      expect(seen.submits).toEqual([CONTINUATION])
      await drain(seen)
      expect(seen.submits).toEqual([CONTINUATION])
    },
  )

  acrossReload(
    'a refused continuation left to a prompt on its way goes on its own when that prompt never entered',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      // the hook beneath that refuses the continuation answers late.
      let release = () => {}
      seen.gates.set(CONTINUATION, new Promise<void>(resolve => (release = resolve)))
      seen.refuse = 1
      const turnId = await begin($)
      await arm($)
      await end($, turnId)
      await flush($)
      seen.gates.set(TYPED, new Promise<void>(() => {}))
      raiseHeld($, TYPED)
      await flush($)
      release()
      await flush($)
      expect(seen.drops).toEqual([CONTINUATION])
      expect(seen.logs).toContain('the input on its way carries the continuation.')
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await seen.clock.advance(5_000)
      await settle($, () => seen.submits.length > 0)
      expect(seen.submits).toEqual([CONTINUATION])
    },
  )

  acrossReload(
    'a continuation left to a prompt on its way is not sent again when that prompt carried it',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      onItsWay($, seen, TYPED)
      const turnId = await begin($)
      await arm($)
      await end($, turnId)
      await flush($)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      // the prompt's row is stored once it is through the hooks beneath.
      await prompt($, OPERATOR, TYPED)
      expect(seen.rows.find(row => row.startsWith(TYPED))).toContain(NEXT)
      await drain(seen)
      expect(seen.submits).toEqual([])
    },
  )

  acrossReload(
    'a crossing that is through sends nothing more',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      const turnId = await begin($)
      await arm($)
      await end($, turnId)
      await flush($)
      expect(seen.submits).toEqual([CONTINUATION])
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await drain(seen)
      expect(seen.submits).toEqual([])
      expect(seen.compacts).toEqual([])
    },
  )
})
