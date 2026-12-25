// a hot reload of the mod (a link install loads an edit or a pull into a
// running session about 30 seconds after it): the module starts over, its
// timers are gone, and the session's state stays. what a timer of the old
// instance would have sent still goes from the new one.
import { describe, expect } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import {
  OWN, HEADER, HOLD, NEXT, OPERATOR, PRESENTATION, SELF, IN_FLIGHT, ROOT, REPO_DOWN, offElsewhere, session, arm, attempt, begin, end, flush,
  prompt, refuse, refusals, retries, settle, drain, acrossReload, switchLine, beside, handoffCommand, handoffPrompt, handoffTurnText,
} from './harness'
import type { Seen } from './harness'
import { CLEARED, start, armedClear, engineClears, fallbacks } from './clear-shared'
import { PEER, CONTINUATION, TYPED } from './queued-input-shared'

// the log line of a refused continuation that waits 30 seconds to go again.
const WAITS = 'the continuation was refused: blocked in the test; sending it again in 30 seconds (2 of 10).'
const CANCELLED = 'Your handoff was cancelled'
const LATE_CLEAR = 'the /clear the mod asked for came after it compacted instead, so it does not run: it would take that conversation away.'
// claude code's own worktrees live inside the main checkout.
const WORKTREE = `${ROOT}/.claude/worktrees/feature`
// the handoff an owed record keeps, to send its continuation with.
const KEPT_HANDOFF = { retentionHint: 'keep the plan', continuationPrompt: NEXT, shape: 'compact', by: 'claude', turnId: 'turn-1', copy: null }
// another plugin's $.command.run, as the engine names its origin.
const SENDER = { kind: 'plugin', name: 'other-sender' } as const
// what the reload says of a continuation on its way, in a record of the
// older shape that keeps no handoff to send it with.
const RELOADED_OWED = 'the plugin reloaded while the continuation was on its way; the next input carries it.'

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
      // the resend went, so its wait is not kept: a reload finds none of it
      // to arm again.
      expect(kept.state.get('auto-handoff/resend/')?.value ?? null).toBe(null)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      // the copy entered; its turn starts after the reload, as live a copy's
      // turn follows its entry, and that turn's start ends the record. the
      // reload gave the record back (whether the copy entered went with the
      // old module), so it must not be sent again once its turn has started.
      await end($, await begin($, CONTINUATION))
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
      offElsewhere(seen)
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
      expect(beside(seen, TYPED)).toContain(NEXT)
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

  // the project root is kept in a module variable for the session, and a
  // reload drops it: the first call that needs it reads it again, and keeps
  // it. a file tool's call is live before the session start after the
  // reload, and a Write through a link in the project that leads nowhere
  // needs the root; a repository lookup that fails at the session start
  // then leaves that root in place.
  acrossReload(
    'a reload drops the pinned project root: the first call after it that needs the root reads it again, and keeps it',
    { plugins: [REPO_DOWN] },
    async ($, on, kept) => {
      const seen = await session($, on, { kept, worktree: WORKTREE, off: true })
      expect(await switchLine($)).toContain('Auto-handoff is OFF')
      return seen
    },
    async ($, on, kept) => {
      await session($, on, {
        kept,
        worktree: WORKTREE,
        links: { [`${ROOT}/docs/notes.json`]: '/elsewhere/gone.json' },
        beforeStart: async () => {
          const written = await $.tool.call({ tool: 'Write', file_path: `${ROOT}/docs/notes.json`, content: 'x\n' })
          expect(written.deny).toBeDefined()
          kept.files.set(`${ROOT}/REPO_DOWN`, '')
        },
      })
      expect(await switchLine($)).toContain('Auto-handoff is OFF')
    },
  )

  // a continuation the old module left held by its own copy, with no input on
  // its way kept for it: a resent copy waits beneath the mod (a slow hook),
  // holding the record, when the module goes. the reload makes it owed again,
  // and the handoff the record keeps (written when the handoff crossed) sends
  // it a hold's wait later.
  acrossReload(
    "a continuation its own copy held when the module went, with no input kept on its way, goes a hold's wait after the reload",
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      const turnId = await begin($)
      await arm($)
      seen.refuse = 2
      await end($, turnId)
      await settle($, () => seen.drops.length === 2)
      seen.gates.set(CONTINUATION, new Promise<void>(() => {}))
      await seen.clock.advance(30_000)
      await flush($)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      // the resend is kept, with the count of failures so far, so a second
      // reload within the wait arms it again: by then the record is owed, so
      // that reload gives nothing back to send.
      const wait = kept.state.get('auto-handoff/resend/')?.value as { text?: string; count?: number; due?: number; held?: unknown } | null | undefined
      expect(wait?.text).toBe(CONTINUATION)
      expect(wait?.count).toBe(2)
      expect(wait?.due).toBe((kept.now ?? 0) + HOLD)
      expect(wait?.held).toBeDefined()
      seen.gates.delete(CONTINUATION)
      await seen.clock.advance(HOLD - 1)
      await flush($)
      expect(seen.submits).toEqual([])
      await seen.clock.advance(1)
      await drain(seen)
      expect(seen.submits).toEqual([CONTINUATION])
      expect(seen.logs).not.toContain(RELOADED_OWED)
    },
  )

  // the same for a prompt's claim, in a record as the old module left it.
  acrossReload(
    "a continuation a prompt's claim held when the module went, with no input kept on its way, goes a hold's wait after the reload",
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      kept.state.set('auto-handoff/owed/', {
        value: { text: CONTINUATION, isCompacted: true, isGiven: true, isClaimed: true, copy: null, held: KEPT_HANDOFF },
        version: 3,
      })
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await seen.clock.advance(HOLD - 1)
      await flush($)
      expect(seen.submits).toEqual([])
      await seen.clock.advance(1)
      await drain(seen)
      expect(seen.submits).toEqual([CONTINUATION])
      expect(seen.logs).not.toContain(RELOADED_OWED)
    },
  )

  // another plugin's /handoff can enter before the new module's start, and takes
  // the continuation beside it. its hook is the new module's, held here at the
  // grant's mark while the start runs, so it settles its claim itself.
  for (const isEntering of [true, false]) {
    acrossReload(
      `a continuation still owed that a /handoff takes before the start, on its way as the start comes: ${isEntering ? 'it reaches claude once' : 'dropped, the next input carries it'}`,
      {},
      async ($, on, kept) => {
        const seen = await session($, on, { kept })
        kept.state.set('auto-handoff/owed/', { value: { text: CONTINUATION, isCompacted: true, isGiven: false, copy: null, held: KEPT_HANDOFF }, version: 3 })
        return seen
      },
      async ($, on, kept) => {
        let release = () => {}
        const gate = new Promise<void>(resolve => (release = resolve))
        let reached = () => {}
        const isHeld = new Promise<void>(resolve => (reached = resolve))
        on('session.surfaces', () => ({ value: ['terminal'] }))
        on('state.set', { plugin: 'auto-handoff', key: 'grant' }, async (_$, e, next) => {
          if ((e.value as { isEntering?: boolean } | null)?.isEntering === true) {
            reached()
            await gate
          }
          return next(e)
        })
        const text = isEntering ? '/handoff compact' : '/handoff compact DROP'
        let handoff: Promise<unknown> = Promise.resolve()
        const seen = await session($, on, {
          kept,
          beforeStart: async () => {
            await handoffCommand($, SENDER, 'compact')
            handoff = handoffPrompt($, SENDER, 'compact', 'handoff', { text })
            await Promise.race([isHeld, handoff])
          },
        })
        expect(seen.entered).toEqual([])
        release()
        await handoff
        if (isEntering) await end($, await begin($, handoffTurnText('compact')))
        await seen.clock.advance(HOLD)
        await drain(seen)
        await prompt($, OPERATOR, TYPED)
        expect(seen.submits).not.toContain(CONTINUATION)
        expect(seen.entered.filter(each => each.context.join().includes(NEXT)).map(each => each.text)).toEqual([isEntering ? text : TYPED])
      },
    )
  }

  // the same in a record of the older shape, which keeps no handoff: nothing
  // can send it, so it is shown, with one line, and the next input carries it.
  acrossReload(
    'a continuation its own copy held when the module went, in a record that keeps no handoff, is shown with one line after the reload, and the next input carries it',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      kept.state.set('auto-handoff/owed/', {
        value: { text: CONTINUATION, isCompacted: true, isGiven: true, isSent: true, copy: null },
        version: 3,
      })
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await seen.clock.advance(HOLD)
      await drain(seen)
      expect(seen.submits).toEqual([])
      expect(seen.logs.filter(line => line === RELOADED_OWED)).toHaveLength(1)
      expect(seen.logs.some(line => line.includes(NEXT))).toBe(true)
      await prompt($, OPERATOR, TYPED)
      expect(beside(seen, TYPED)).toContain(NEXT)
    },
  )
})
