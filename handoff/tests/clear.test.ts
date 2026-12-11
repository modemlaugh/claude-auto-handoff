// the clear shape: claude, or the operator, picks clear or compact; a
// clear-shaped handoff requests /clear at its turn end and the cleared
// conversation gets the continuation, or compacts instead when it cannot
// clear cleanly, and says why.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import { OWN, TOOL, HINT, NEXT, HEADER, FOLDER, OPERATOR, PRESENTATION, ROOT, SESSION_ID, LAST, HOLD, session, arm, begin, end, flush, prompt, refuse, settle, switchLine, turnEnd, drain, ESC_BEFORE_COMPACTION, subagentBegins, GONE, AFTER_CLEAR, LIMITS, enclosed, beside, retries } from './harness'
import { CLEARED_ID, CLEARED, NEW_ID_AT_CLEAR, start, engineClears, armedClear, fallbacks } from './clear-shared'
const MARK = `${FOLDER}/cleared-for-handoff.json`
const LATE_CLEAR = 'the /clear the mod asked for came after it compacted instead, so it does not run: it would take that conversation away.'
const SECOND = 'continue with module gamma'

// plugins above the mod that answer one hook of an in-session /resume
// themselves, so the mod's own never runs for it: the session's end, or the
// SessionStart "resume".
const RESUME_END_UNSEEN: Plugin = {
  name: 'resume-end-unseen',
  tier: 'prepend',
  register(on) {
    on('session.end', async (_$, e, next) => (e.reason === 'resume' ? { sessionId: e.sessionId } : next(e)))
  },
}
const RESUME_START_UNSEEN: Plugin = {
  name: 'resume-start-unseen',
  tier: 'prepend',
  register(on) {
    on('classic.SessionStart', async (_$, e, next) => (e.source === 'resume' ? {} : next(e)))
  },
}

describe('a clear crossing', () => {
  test('a clear-shaped arm requests /clear at its turn end without awaiting it, and compacts nothing', async ($, on) => {
    const seen = await start($, on)
    // the engine runs the /clear only once the session is idle: a turn end
    // that awaited it would never end.
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const later = (async () => {
      for (let i = 0; i < 50; i++) await flush($)
      return 'the turn end is still waiting'
    })()
    expect(await Promise.race([end($, turnId).then(() => 'ended'), later])).toBe('ended')
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toEqual([])
    expect(seen.logs).toContain('clearing; the continuation goes to the cleared conversation.')
    // the engine runs the /clear once the session is idle, here within the
    // wait: the session ends for it, and the cleared conversation gets the
    // continuation.
    await seen.finishClear()
    expect(seen.ends).toEqual(['clear'])
    expect(fallbacks(seen)).toEqual([])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
  })

  test("a subagent's turn that starts after the turn end's Stop leaves what the Stop said, so the clear runs", async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await subagentBegins($)
    await end($, turnId)
    expect(seen.ran).toEqual(['clear'])
    expect(fallbacks(seen)).toEqual([])
  })

  test('an Esc in the arming turn of a clear hands back with /clear in the prompt box, and clears nothing', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    // a clear with no hint: the hand-back has none to show.
    expect((await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })).deny).toBeUndefined()
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([])
    expect(seen.fills).toEqual(['/clear'])
    expect(seen.logs).toContain('continuation prompt:')
    expect(seen.logs).not.toContain('retention hint:')
  })

  // once the mod compacts a clear instead, a hand-back offers that compaction,
  // with the hint if the arm gave one, never the clear the mod refused.
  for (const each of [
    { with: 'with a hint', args: { retention_hint: HINT }, fill: `/compact ${HINT}`, step: '/compact with the retention hint' },
    { with: 'with no hint', args: {}, fill: '/compact', step: '/compact' },
  ]) {
    test(`an Esc after the mod chose to compact a clear instead hands back with /compact in the prompt box, ${each.with}`, { plugins: [ESC_BEFORE_COMPACTION] }, async ($, on) => {
      const seen = await start($, on)
      const turnId = await begin($)
      expect((await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT, ...each.args })).deny).toBeUndefined()
      await turnEnd($, { mode: 'plan' })
      await end($, turnId)
      await settle($, () => seen.logs.some(line => line.startsWith('The prompt box ')))
      expect(fallbacks(seen)).toEqual(['compacting instead of clearing: the session is in plan mode, which a clear does not keep.'])
      expect(seen.ran).toEqual([])
      expect(seen.compacts).toEqual([])
      expect(seen.fills).toEqual([each.fill])
      expect(seen.logs).toContain(`The prompt box holds ${each.step}; send the continuation prompt above after it, with its lead and its tags.`)
    })
  }

  test('the continuation reaches the cleared conversation only at the SessionStart "clear" that follows, and shows in the transcript', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    expect(seen.submits).toEqual([])
    const started = await engineClears($)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]).toBe(`${CLEARED} ${GONE} ${AFTER_CLEAR}\n\n${enclosed(NEXT)}`)
    // the header follows what the clear dropped, and the tags follow it.
    const text = seen.submits[0] ?? ''
    expect(text.indexOf(GONE)).toBeLessThan(text.indexOf(LIMITS))
    expect(text.indexOf(LIMITS)).toBeLessThan(text.indexOf('<continuation>'))
    expect(text).not.toContain('Two things in it have no authority')
    expect(text).not.toContain('approved a step')
    expect(started.additionalContext ?? []).toEqual([])
    const at = seen.logs.indexOf('cleared; the continuation prompt:')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(seen.logs[at + 1]).toBe(NEXT)
    // it entered once: nothing is owed, so the next input carries nothing,
    // in its row or beside it, and a later operator's /clear sends nothing.
    await prompt($, OPERATOR, 'a later prompt')
    expect(seen.rows.find(row => row.startsWith('a later prompt'))).toBe('a later prompt')
    expect(beside(seen, 'a later prompt')).not.toContain(NEXT)
    await engineClears($)
    expect(seen.submits).toHaveLength(1)
  })

  test("an operator's /clear with nothing owed sends nothing", async ($, on) => {
    const seen = await start($, on)
    await end($, await begin($))
    const started = await engineClears($)
    expect(seen.submits).toEqual([])
    expect(started.additionalContext ?? []).toEqual([])
    expect(seen.logs.some(line => line.startsWith('cleared;'))).toBe(false)
    expect(seen.files.has(MARK)).toBe(false)
  })

  test('a handoff that compacted, then an operator\'s /clear, sends nothing more', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await arm($)
    await turnEnd($)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toHaveLength(1)
    await engineClears($)
    expect(seen.submits).toHaveLength(1)
  })

  test('a line over 2000 characters goes to the transcript in rows of 2000', async ($, on) => {
    const seen = await start($, on)
    const line = `${'abcdefghij'.repeat(450)}\u{1F600}end`
    await armedClear($, { continuation_prompt: line })
    await engineClears($)
    const at = seen.logs.indexOf('cleared; the continuation prompt:')
    const rows = seen.logs.slice(at + 1, at + 4)
    expect(rows.map(row => [...row].length)).toEqual([2000, 2000, 504])
    expect(rows.join('')).toBe(line)
  })

  test('after a clear crossing: the context file for the new id, the gauge floor measured again, and the clear mark', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    // a compaction, and the first reading after it: a fresh context here starts at 110K.
    seen.usage = { window: 400_000, tokens: 300_000, percent: 75 }
    let turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    seen.usage = { window: 400_000, tokens: 110_000, percent: 27 }
    await end($, await begin($))
    expect(await switchLine($)).not.toContain('A fresh context here starts around')

    seen.usage = { window: 400_000, tokens: 250_000, percent: 62 }
    turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await end($, turnId)
    expect(typeof (JSON.parse(seen.files.get(MARK) ?? '{}') as { at?: unknown }).at).toBe('number')
    await engineClears($)
    expect(JSON.parse(seen.files.get(`${FOLDER}/context-${CLEARED_ID}.json`) ?? 'null')).toMatchObject({ sessionId: CLEARED_ID, tokens: null })
    // the line takes up the floor measured before the clear, as after a compaction,
    expect(await switchLine($)).toContain('A fresh context here starts around 110K tokens.')
    // and the first reading after the clear measures a new one, which the next crossing shows.
    seen.usage = { window: 400_000, tokens: 60_000, percent: 15 }
    await end($, await begin($))
    seen.usage = { window: 400_000, tokens: 300_000, percent: 75 }
    turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(await switchLine($)).toContain('A fresh context here starts around 60K tokens.')
  })

  test('a /clear that has not ended the session 30 seconds after the request compacts instead, and says why', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    await armedClear($)
    await seen.clock.advance(29_000)
    await flush($)
    expect(seen.compacts).toEqual([])
    await seen.clock.advance(1_000)
    await settle($, () => seen.submits.length === 1)
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: no clear followed the request.'])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: no clear followed the request. `)).toBe(true)
  })

  // the engine queues the mod's /clear and runs it once the session is idle.
  // past the wait the mod has compacted instead and sent the continuation
  // there; the late /clear would take that conversation away, and the
  // cleared one would get nothing. the mod's own command hook stops it.
  test('the /clear the mod asked for, run only after it compacted instead, does not run, and the log says so', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    await armedClear($)
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length === 1)
    expect(seen.compacts).toEqual([OWN])
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
    expect(seen.logs).toContain(LATE_CLEAR)
  })

  test("after the mod compacted instead, an operator's /clear, or another plugin's, still runs", async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    await armedClear($)
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length === 1)
    // the engine runs these at once; the mod's own late /clear stays queued.
    seen.clear = 'runs'
    for (const origin of [OPERATOR, { kind: 'plugin' as const, name: 'another' }]) {
      const ran = await $.command.run({ command: 'clear', args: '', origin, presentation: PRESENTATION })
      expect(ran.text).toBe('')
    }
    // the harness records a plugin's commands that reach the engine (ran),
    // and the operator's (othersRan).
    expect(seen.ran).toEqual(['clear', 'clear'])
    expect(seen.othersRan).toEqual(['clear'])
    expect(seen.logs).not.toContain(LATE_CLEAR)
  })

  test('a clear that ends the session in time is not taken for a refused one', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    await engineClears($)
    await seen.clock.advance(60_000)
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    expect(seen.compacts).toEqual([])
    expect(seen.submits).toHaveLength(1)
  })

  test('a continuation that never enters after a clear: claude is told to tell the operator and wait, not to go on from a summary', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    seen.refuse = 10
    await engineClears($)
    await drain(seen)
    await flush($)
    expect(seen.drops).toHaveLength(10)
    expect(seen.submits).toEqual([
      'Your continuation prompt could not be delivered after the clear (10 failures in a row). ' +
        'The operator has it in the transcript. Tell the operator in your next message, and wait for the operator.',
    ])
  })

  test('a refused /clear compacts instead, and says why', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'refused'
    await armedClear($)
    await settle($, () => seen.submits.length === 1)
    expect(fallbacks(seen)).toHaveLength(1)
    expect(fallbacks(seen)[0]).toMatch(/^compacting instead of clearing: the \/clear was refused: /)
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: the /clear was refused: `)).toBe(true)
  })

  // the compaction instead runs from the /clear's refusal or its wait's
  // timer, after the turn end: with no turn running or on its way, and the
  // turn end over, the retry is sent at once, not held a few seconds as at a
  // turn end. the engine beneath refuses the /clear once that end is over.
  test('a refused /clear whose compaction instead fails sends its retry at once when nothing runs', async ($, on) => {
    let refuseLate = () => {}
    on('command.run', { command: 'clear' }, async (_$, e, next) => {
      if (e.origin.kind !== 'plugin') return next(e)
      await new Promise<void>(resolve => (refuseLate = resolve))
      throw new Error('the clear was refused in the test')
    })
    const seen = await start($, on, { compact: 'reject' })
    await armedClear($)
    await seen.clock.advance(HOLD)
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    refuseLate()
    await settle($, () => retries(seen).length > 0)
    expect(fallbacks(seen)).toHaveLength(1)
    expect(seen.compacts).toEqual([OWN])
    expect(retries(seen)).toHaveLength(1)
    expect(retries(seen)[0]).toContain('compaction failed')
  })

  // refused as its turn end returns, as the engine beneath refuses it at
  // once: that turn end is under way, and input the engine dequeued there may
  // start a turn, so the retry waits a few seconds, and goes when none did.
  test('a /clear refused as its turn end returns, whose compaction instead fails, sends its retry a few seconds later when no turn started', async ($, on) => {
    const seen = await start($, on, { compact: 'reject' })
    seen.clear = 'refused'
    await armedClear($)
    await settle($, () => seen.logs.some(line => line.startsWith('handoff failed: compaction failed: ')))
    await flush($)
    expect(fallbacks(seen)).toHaveLength(1)
    expect(retries(seen)).toEqual([])
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    expect(retries(seen)).toHaveLength(1)
    expect(retries(seen)[0]).toContain('compaction failed')
  })

  test('a /clear that never comes, whose compaction instead is skipped, sends its retry at once when nothing runs', async ($, on) => {
    const seen = await start($, on, { compact: 'skip' })
    seen.clear = 'hangs'
    await armedClear($)
    await seen.clock.advance(30_000)
    await settle($, () => retries(seen).length > 0)
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: no clear followed the request.'])
    expect(seen.compacts).toEqual([OWN])
    expect(retries(seen)).toHaveLength(1)
    expect(retries(seen)[0]).toContain('compaction was skipped')
  })
  // the first crossing's /clear is refused only after its wait ran out and a
  // second clear crossing waits: the late refusal is the first crossing's,
  // and leaves the second alone.
  test("a late refusal of an earlier crossing's /clear leaves the crossing that waits now", { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    // the engine beneath holds the first /clear the mod requests, and refuses it when the test says.
    let refuseLate = () => {}
    let isHeld = false
    on('command.run', { command: 'clear' }, async (_$, e, next) => {
      if (e.origin.kind !== 'plugin' || isHeld) return next(e)
      isHeld = true
      await new Promise<void>(resolve => (refuseLate = resolve))
      throw new Error('the clear was refused late in the test')
    })
    const seen = await start($, on)
    await armedClear($)
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length === 1)
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: no clear followed the request.'])
    await armedClear($, { continuation_prompt: SECOND })
    expect(seen.ran).toEqual(['clear'])
    refuseLate()
    await flush($)
    expect(fallbacks(seen)).toHaveLength(1)
    expect(seen.compacts).toEqual([OWN])
    await engineClears($)
    expect(seen.submits).toHaveLength(2)
    expect(seen.submits[1]?.endsWith(`\n\n${enclosed(SECOND)}`)).toBe(true)
  })

  // an in-session /resume while a clear crossing waits drops the crossing, at
  // the session's end or at the SessionStart "resume", whichever reaches the
  // mod: an operator's own /clear after it owes nothing.
  for (const each of [
    { when: 'only its session end reaches the mod', unseen: RESUME_START_UNSEEN },
    { when: 'only its SessionStart reaches the mod', unseen: RESUME_END_UNSEEN },
  ]) {
    test(`a clear crossing that waits is dropped at a resume, when ${each.when}`, { plugins: [NEW_ID_AT_CLEAR, each.unseen] }, async ($, on) => {
      const seen = await start($, on)
      seen.clear = 'hangs'
      await armedClear($)
      await $.session.end({ reason: 'resume', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
      await $.classic.SessionStart({ source: 'resume', session_id: 'session-resumed' } as Parameters<Engine['classic']['SessionStart']>[0])
      await engineClears($)
      expect(seen.submits).toEqual([])
      expect(seen.logs.some(line => line.startsWith('cleared;'))).toBe(false)
      seen.finishClear()
      await flush($)
    })
  }
})

// the clear mark is read by a SessionStart hook of the operator's own, and
// every worktree of a repository shares it: it names the session that clears
// and where that session runs, and a clear that does not happen leaves one
// with no time of a clear.
describe('the clear mark', () => {
  const WORKTREE = `${ROOT}/.claude/worktrees/side`
  type Mark = Record<string, unknown>
  const read = (seen: { files: Map<string, string> }): Mark => JSON.parse(seen.files.get(MARK) ?? '{}') as Mark

  test('a clear crossing writes the time, the session that clears, and its worktree', async ($, on) => {
    const seen = await start($, on, { worktree: WORKTREE })
    seen.clear = 'hangs'
    await armedClear($)
    const mark = read(seen)
    expect(Object.keys(mark).sort()).toEqual(['at', 'root', 'sessionId'])
    expect(typeof mark.at).toBe('number')
    expect(mark.sessionId).toBe(SESSION_ID)
    expect(mark.root).toBe(WORKTREE)
    // the clear runs within the wait: the cleared conversation gets the
    // continuation, and the mark keeps the time of the clear.
    await seen.finishClear()
    expect(seen.ends).toEqual(['clear'])
    expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
    expect(Object.keys(read(seen)).sort()).toEqual(['at', 'root', 'sessionId'])
  })

  test('a refused /clear leaves a mark with no time of a clear', async ($, on) => {
    const seen = await start($, on, { worktree: WORKTREE })
    seen.clear = 'refused'
    await armedClear($)
    await settle($, () => seen.submits.length === 1)
    const mark = read(seen)
    expect(Object.keys(mark).sort()).toEqual(['refusedAt', 'root', 'sessionId'])
    expect(typeof mark.refusedAt).toBe('number')
    expect(mark.sessionId).toBe(SESSION_ID)
    expect(mark.root).toBe(WORKTREE)
  })

  test('no clear within the wait leaves a mark with no time of a clear', async ($, on) => {
    const seen = await start($, on, { worktree: WORKTREE })
    seen.clear = 'hangs'
    await armedClear($)
    const at = read(seen).at as number
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length === 1)
    const mark = read(seen)
    expect(Object.keys(mark).sort()).toEqual(['refusedAt', 'root', 'sessionId'])
    expect(mark.refusedAt).toBe(at + 30_000)
    expect(mark.sessionId).toBe(SESSION_ID)
    expect(mark.root).toBe(WORKTREE)
  })

  // every worktree shares the file: by the time this session's clear has not
  // come, another session may have written its own mark, or a hook read this
  // one and removed it. either is left as it is.
  test("a clear that does not come leaves another session's mark as it is", async ($, on) => {
    const seen = await start($, on, { worktree: WORKTREE })
    seen.clear = 'hangs'
    await armedClear($)
    const other = `${JSON.stringify({ at: 1_000, sessionId: 'session-other', root: `${ROOT}/.claude/worktrees/other` })}\n`
    seen.files.set(MARK, other)
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length === 1)
    expect(seen.files.get(MARK)).toBe(other)
  })

  test('a clear that does not come writes no mark where a hook removed it', async ($, on) => {
    const seen = await start($, on, { worktree: WORKTREE })
    seen.clear = 'hangs'
    await armedClear($)
    seen.files.delete(MARK)
    await seen.clock.advance(30_000)
    await settle($, () => seen.submits.length === 1)
    expect(seen.files.has(MARK)).toBe(false)
  })
})

describe('a hand-back after a clear', () => {
  test('names the safety copy saved at the arm, under the id the session had then', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    expect(seen.files.has(LAST)).toBe(true)
    seen.refuse = 10
    await engineClears($)
    await drain(seen)
    await flush($)
    expect(seen.drops).toHaveLength(10)
    expect(seen.logs).toContain(`Both prompts are also in ${LAST}.`)
    expect(seen.logs.some(line => line.includes(`last-${CLEARED_ID}.md`))).toBe(false)
  })

  test('a session end before the continuation reaches claude names the same copy', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    // refused once, the continuation waits for its resend: still owed.
    seen.refuse = 1
    await engineClears($)
    expect(seen.drops).toHaveLength(1)
    const before = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: CLEARED_ID, resume: { id: CLEARED_ID } })
    const after = seen.logs.slice(before)
    // the plugin sent this one: the line says only that it did not arrive.
    expect(after).toContain('the session ended (prompt_input_exit) before the continuation prompt reached Claude.')
    expect(after).toContain(NEXT)
    expect(after).toContain(`Both prompts are also in ${LAST}.`)
  })
})
