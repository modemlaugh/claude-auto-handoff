// the clear shape: each case where the mod compacts instead of clearing.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import { OWN, HINT, NOT_FOR_YOU, TOOL, NEXT, HEADER, TRANSCRIPT, FOLDER, SCOUT, OPERATOR, PRESENTATION, IN_FLIGHT, NO_SESSION_START, acrossReload, session, arm, begin, end, flush, prompt, refuse, settle, turnEnd, goalRow, typed, AFTER_COMPACTION, enclosed } from './harness'
import type { Seen } from './harness'
import { CLEARED, GOAL_A, GOAL_B, start, armedClear, engineClears, fallbacks } from './clear-shared'

// the clear's checks at the arming turn's end, after the check for input on
// its way, run the goal-reading process: the first /bin/sh the mod starts
// there. this holds that process until /release-read, so a test can send
// input, or start a turn, while the checks still run, as the engine raises
// them (a prompt from a plugin's own hook on the mod's call would not pass
// the mod's prompt hook in the test engine). a plugin runs in a scope of its
// own, so its texts are spelled out here.
const HOLD_GOAL_READ: Plugin = {
  name: 'hold-goal-read',
  tier: 'prepend',
  register(on) {
    let isDone = false
    const held: (() => void)[] = []
    on('process.run', async ($, e, next) => {
      if (isDone || e.argv[0] !== '/bin/sh') return next(e)
      isDone = true
      await $.ui.log('hold-goal-read: the goal read is held')
      await new Promise<void>(resolve => held.push(resolve))
      return next(e)
    })
    on('command.run', { command: 'release-read' }, () => {
      for (const resolve of held.splice(0)) resolve()
      return { text: '' }
    })
  },
}
const READ_HELD = 'hold-goal-read: the goal read is held'
const releaseRead = ($: Engine) => $.command.run({ command: 'release-read', args: '', origin: OPERATOR, presentation: PRESENTATION })

// the engine goes on from the first main turn end without the hooks beneath
// this one, as when a hook above settles first or the person interrupts
// (the declarations, on a hook's signal): the hooks beneath still run, and
// a turn of input the engine dequeued there can start meanwhile. later turn
// ends pass as usual.
const FIRST_TURN_END_ABANDONED: Plugin = {
  name: 'first-turn-end-abandoned',
  tier: 'prepend',
  register(on) {
    let count = 0
    on('turn.complete', (_$, e, next) => {
      if (e.agentId !== undefined) return next(e)
      count += 1
      if (count > 1) return next(e)
      void next(e).catch(() => undefined)
      return { text: e.answer }
    })
  },
}
const ON_ITS_WAY = 'compacting instead of clearing: input is on its way, and a clear would leave it in the old conversation.'
const TYPED_IN = 'compacting instead of clearing: a prompt came into the arming turn, and a clear would wipe that exchange.'
const GOAL_FIRST = 'compacting instead of clearing: a /goal command ran before the /clear, so the goal to set again after it is not known.'

// the clear's last waits before its /clear: the clock read for its wait's
// due time, the first after the clear mark's file write, and the write of
// its wait to the session's state (the copy a reload of the mod reads).
// each holds its call until the test releases it, as a slow host round trip
// would. a plugin runs in a scope of its own, so its texts are spelled out
// here.
const HOLD_CLOCK_AFTER_MARK: Plugin = {
  name: 'hold-clock-after-mark',
  tier: 'prepend',
  register(on) {
    let isArmed = false
    let isDone = false
    const held: (() => void)[] = []
    on('fs.write', async (_$, e, next) => {
      const result = await next(e)
      if (!isDone && e.path.endsWith('/cleared-for-handoff.json')) isArmed = true
      return result
    })
    on('clock.now', async ($, e, next) => {
      if (!isArmed || isDone) return next(e)
      isDone = true
      await $.ui.log('hold-clock-after-mark: the clock read is held')
      await new Promise<void>(resolve => held.push(resolve))
      return next(e)
    })
    on('command.run', { command: 'release-clock' }, () => {
      for (const resolve of held.splice(0)) resolve()
      return { text: '' }
    })
  },
}
const CLOCK_HELD = 'hold-clock-after-mark: the clock read is held'
const releaseClock = ($: Engine) => $.command.run({ command: 'release-clock', args: '', origin: OPERATOR, presentation: PRESENTATION })

// the first write of a clear's wait (a value, not the null of a wait given
// up), held.
const HOLD_WAIT_WRITE: Plugin = {
  name: 'hold-wait-write',
  tier: 'prepend',
  register(on) {
    let isDone = false
    const held: (() => void)[] = []
    on('state.set', { plugin: 'auto-handoff', key: 'clearWait' }, async ($, e, next) => {
      const value = (e as unknown as { value: unknown }).value
      if (!isDone && value !== null && value !== undefined) {
        isDone = true
        await $.ui.log('hold-wait-write: the write of the wait is held')
        await new Promise<void>(resolve => held.push(resolve))
      }
      return next(e)
    })
    on('command.run', { command: 'release-write' }, () => {
      for (const resolve of held.splice(0)) resolve()
      return { text: '' }
    })
  },
}
const WRITE_HELD = 'hold-wait-write: the write of the wait is held'
const releaseWrite = ($: Engine) => $.command.run({ command: 'release-write', args: '', origin: OPERATOR, presentation: PRESENTATION })

// the continuation of a handoff that compacted reached the conversation: in
// a row the engine stored (the mod's own prompt, or the row of the input
// that came in first), or beside a prompt that entered.
function isCarried(seen: Seen): boolean {
  const text = enclosed(NEXT)
  return (
    seen.rows.some(row => row.includes(text) && !row.startsWith(CLEARED)) ||
    seen.entered.some(one => one.context.some(part => part.includes(text)))
  )
}

// a background review of the Codex plugin, as its review command starts one
// in a background shell.
const CODEX_JOB = 'node "/opt/plugin/scripts/codex-companion.mjs" review --background'

// whether text holds half of a UTF-16 surrogate pair with no other half.
function hasLoneHalf(text: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)
}

// each case where the mod cannot clear cleanly: it compacts with the hint,
// and the transcript says why in one line.
describe('compacting instead of clearing', () => {
  // `why` is the line's reason, or a pattern for it where the test engine's own words end it.
  const cases: { when: string; why: string | RegExp; run: ($: Engine, seen: Seen) => Promise<unknown> }[] = [
    {
      when: 'the turn ended in an error',
      why: 'the turn ended as error',
      run: async $ => {
        const turnId = await begin($)
        await arm($, { shape: 'clear' })
        await end($, turnId, 'error')
      },
    },
    {
      // nothing is on its way: the input came into the turn.
      when: 'a prompt was typed over the arming turn',
      why: 'a prompt came into the arming turn, and a clear would wipe that exchange',
      run: async $ => {
        const turnId = await begin($)
        await arm($, { shape: 'clear' })
        await prompt($, OPERATOR, 'one more thing', turnId)
        await turnEnd($)
        await end($, turnId)
      },
    },
    {
      when: 'another turn started first',
      why: 'input is on its way, and a clear would leave it in the old conversation',
      run: async $ => {
        const turnId = await begin($)
        await arm($, { shape: 'clear' })
        await turnEnd($)
        await begin($, 'a queued prompt')
        await end($, turnId)
      },
    },
    {
      when: 'no Stop input came at the turn end',
      why: 'the mod saw no Stop input at this turn end',
      run: async $ => {
        const turnId = await begin($)
        await arm($, { shape: 'clear' })
        await end($, turnId)
      },
    },
    {
      when: 'the Stop input lacks the background work',
      why: 'the Stop input does not list the background work, so the mod cannot tell what a clear would end',
      run: $ => armedClear($, {}, { tasks: null }),
    },
    {
      when: 'the Stop input lacks the scheduled tasks',
      why: 'the Stop input does not list the background work, so the mod cannot tell what a clear would end',
      run: $ => armedClear($, {}, { crons: null }),
    },
    {
      when: 'a background subagent or a workflow runs',
      why: 'background work a clear can end is running (subagent, workflow)',
      run: $ => armedClear($, {}, { tasks: ['shell', 'subagent', 'monitor', 'workflow'] }),
    },
    {
      // the Codex plugin's own hook stops each job of a session at its end,
      // whatever the reason: a clear would stop this one.
      when: 'a background shell command runs a job of the Codex plugin',
      why: "a background shell command runs a job of the Codex plugin, which stops a session's jobs when the session ends",
      run: $ => armedClear($, {}, { tasks: ['monitor', { type: 'shell', command: CODEX_JOB }] }),
    },
    {
      when: 'a subagent is at work',
      why: '1 subagent (Explore) is still running. A clear can end its work',
      run: async ($, seen) => {
        seen.agents = [SCOUT]
        await armedClear($)
      },
    },
    {
      when: 'the session is in plan mode',
      why: 'the session is in plan mode, which a clear does not keep',
      run: $ => armedClear($, {}, { mode: 'plan' }),
    },
    {
      when: 'the transcript cannot be read',
      why: "the transcript could not be read for the /goal's state (exit 3)",
      run: async ($, seen) => {
        seen.files.delete(TRANSCRIPT)
        await armedClear($)
      },
    },
    {
      when: 'no command can run on the host',
      // the test engine skips a hook that throws, so the call fails with the engine's words, not the test's.
      why: /^compacting instead of clearing: the transcript could not be read for the \/goal's state: \S.*\.$/,
      run: async ($, seen) => {
        seen.isProcessBroken = true
        await armedClear($)
      },
    },
    {
      when: "the latest goal record's shape is unknown",
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        const odd = JSON.parse(goalRow('check', GOAL_A)) as { attachment: Record<string, unknown> }
        odd.attachment.verdict = 'impossible'
        seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), JSON.stringify(odd)].join('\n'))
        await armedClear($)
      },
    },
    {
      // read past its sentinel, the record is a live goal's, and the goal's
      // block at the turn end matches it: the clear would run.
      when: "the latest goal record's sentinel is not true",
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        const odd = JSON.parse(goalRow('set', GOAL_A)) as { attachment: Record<string, unknown> }
        odd.attachment.sentinel = false
        seen.files.set(TRANSCRIPT, JSON.stringify(odd))
        seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
        await armedClear($)
      },
    },
    {
      // an attachment row of another kind that names the type: the format may have moved.
      when: 'an attachment row names the goal_status type after the latest goal record',
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        const moved = '{"type":"attachment","attachment":{"type":"goal_progress","goal":{"type":"goal_status","met":true}}}'
        seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), moved].join('\n'))
        await armedClear($)
      },
    },
    {
      // an attachment row is no nested copy, whatever it holds.
      when: 'an attachment row with no attachment object names the goal_status type after the latest goal record',
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), '{"type":"attachment","data":{"type":"goal_status","met":true}}'].join('\n'))
        await armedClear($)
      },
    },
    {
      // an attachment object at the row's top is no nested copy, whatever the row's type.
      when: 'a row of another type holds a goal_status attachment at its top, after the latest goal record',
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), '{"type":"progress","attachment":{"type":"goal_status","met":true}}'].join('\n'))
        await armedClear($)
      },
    },
    {
      when: 'a row that names the goal_status type does not read as JSON',
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, [goalRow('cleared', GOAL_A), '{"type":"attachment","attachment":{"type":"goal_status"'].join('\n'))
        await armedClear($)
      },
    },
    {
      // the mod reads the last 20 rows that name the type; past them it cannot tell.
      when: 'the last 20 rows that name the goal_status type all hold it nested',
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        const nested = '{"type":"user","toolUseResult":{"attachment":{"type":"goal_status","met":false,"condition":"x"}}}'
        seen.files.set(TRANSCRIPT, [goalRow('cleared', GOAL_A), ...Array.from({ length: 20 }, () => nested)].join('\n'))
        await armedClear($)
      },
    },
    {
      when: 'a live goal did not block a turn end it checked',
      why: 'the /goal did not block this turn end, so it may have been met just now',
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
        await armedClear($)
      },
    },
    {
      when: "a /goal's check names another condition than the latest record",
      why: "the /goal's check at this turn end does not match the transcript's latest goal record",
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, goalRow('set', GOAL_A))
        seen.stopBlock = `[${GOAL_B}]: report.md is missing.`
        await armedClear($)
      },
    },
  ]
  for (const each of cases) {
    test(`when ${each.when}`, async ($, on) => {
      const seen = await start($, on, { files: { [TRANSCRIPT]: '{"type":"user"}' } })
      await each.run($, seen)
      await flush($)
      if (typeof each.why === 'string') expect(fallbacks(seen)).toEqual([`compacting instead of clearing: ${each.why}.`])
      else {
        expect(fallbacks(seen)).toHaveLength(1)
        expect(fallbacks(seen)[0]).toMatch(each.why)
      }
      expect(seen.ran).toEqual([])
      expect(seen.compacts).toEqual([OWN])
      // the continuation's opening line tells claude too: its own
      // prompt still says clear.
      await settle($, () => seen.submits.length === 1)
      const reason = fallbacks(seen)[0]?.slice('compacting instead of clearing: '.length) ?? ''
      expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: ${reason} `)).toBe(true)
      expect(seen.submits[0]?.endsWith(`${AFTER_COMPACTION}\n\n${enclosed(NEXT)}`)).toBe(true)
    })
  }

  // a subagent's type is cut at 40 characters and its name at 80, by
  // character: a character outside the basic plane, two UTF-16 units, that
  // straddles the 40th or the 80th unit is kept whole, so no half of it
  // reaches the transcript line or the header.
  test('when a subagent whose type and name hold a character across the cut is at work, both are cut by character', async ($, on) => {
    const type = `${'t'.repeat(39)}😀tail`
    const name = `${'n'.repeat(79)}😀tail`
    const seen = await start($, on, { files: { [TRANSCRIPT]: '{"type":"user"}' } })
    seen.agents = [{ ...SCOUT, type, name }]
    await armedClear($)
    await flush($)
    await settle($, () => seen.submits.length === 1)
    const cutType = `${'t'.repeat(39)}😀`
    const cutName = `${'n'.repeat(79)}😀`
    expect(fallbacks(seen)).toEqual([`compacting instead of clearing: 1 subagent (${cutType}) is still running. A clear can end its work.`])
    const header = seen.submits[0] ?? ''
    expect(header).toContain(`(${cutType}) is still running`)
    expect(header).toContain(`1 subagent was still running: ${JSON.stringify(cutName)}.`)
    expect(header).not.toContain('tail')
    expect(hasLoneHalf(header)).toBe(false)
    expect(fallbacks(seen).some(hasLoneHalf)).toBe(false)
  })

  // the operator typed as the arming turn ended, and a slow hook beneath the
  // mod still holds the prompt: no turn of it has started yet, so only the
  // count of prompts on their way shows it.
  test('when a prompt was on its way at the turn end', async ($, on) => {
    const seen = await start($, on)
    let open = () => {}
    seen.gates.set('typed', new Promise<void>(resolve => (open = resolve)))
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const typedPrompt = prompt($, OPERATOR, 'typed')
    await flush($)
    await end($, turnId)
    await flush($)
    expect(seen.ran).toEqual([])
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: input is on its way, and a clear would leave it in the old conversation.'])
    open()
    await typedPrompt
  })

  // the same input, when it comes in after the check found none on its way,
  // while the checks still run: it is on its way when the clear would be
  // requested, so the crossing compacts instead, as above. a /clear would
  // run once that input's turn was over, and wipe its exchange.
  test('when input came in while the clear was checked, and is still on its way', { plugins: [HOLD_GOAL_READ] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    let open = () => {}
    seen.gates.set('stop: do not push the branch', new Promise<void>(resolve => (open = resolve)))
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const ending = end($, turnId)
    await flush($)
    expect(seen.logs).toContain(READ_HELD)
    const typedPrompt = prompt($, OPERATOR, 'stop: do not push the branch')
    await flush($)
    await releaseRead($)
    await ending
    await flush($)
    expect(seen.ran).toEqual([])
    expect(fallbacks(seen)).toEqual([ON_ITS_WAY])
    open()
    await typedPrompt
    await flush($)
    expect(seen.entered.some(one => one.text === 'stop: do not push the branch')).toBe(true)
    const won = await begin($, 'stop: do not push the branch')
    await turnEnd($)
    await end($, won)
    await flush($)
    // a /clear still waiting would run now that the session is idle.
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.submits.filter(text => text.startsWith(CLEARED))).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    await settle($, () => isCarried(seen))
  })

  // input that passed every prompt hook while the checks ran: nothing is on
  // its way when the clear is requested, and its turn starts once the
  // turn-end hooks have returned, ahead of the /clear, which the engine runs
  // once the session is idle. that turn's exchange stays: the handoff
  // compacts instead of clearing, and no clear wipes the exchange.
  test("when input passed the prompt hooks while the clear was checked, and its turn starts before the /clear runs", { plugins: [HOLD_GOAL_READ] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const ending = end($, turnId)
    await flush($)
    expect(seen.logs).toContain(READ_HELD)
    await prompt($, OPERATOR, 'one more thing before you go')
    // through the mod's prompt hook and every hook beneath it.
    expect(seen.entered.some(one => one.text === 'one more thing before you go')).toBe(true)
    await releaseRead($)
    await ending
    await flush($)
    const won = await begin($, 'one more thing before you go')
    await turnEnd($)
    await end($, won)
    await flush($)
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.submits.filter(text => text.startsWith(CLEARED))).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    await settle($, () => isCarried(seen))
  })

  // the engine went on from the arming turn's end without the mod's hook (a
  // hook above settled first), and input it dequeued there started its turn
  // while the clear's checks still ran: that turn runs when the clear would
  // be requested, so no clear is requested, and none wipes that turn. the
  // handoff is not lost: it compacts, or, as at any turn end the engine went
  // on from, it goes back to the operator as /compact.
  test("when the engine went on from the arming turn's end, and input started its turn while the clear was checked", { plugins: [FIRST_TURN_END_ABANDONED, HOLD_GOAL_READ] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await end($, turnId)
    await flush($)
    expect(seen.logs).toContain(READ_HELD)
    await prompt($, OPERATOR, 'next task')
    const won = await begin($, 'next task')
    await releaseRead($)
    await flush($)
    expect(seen.ran).toEqual([])
    expect(fallbacks(seen)).toEqual([ON_ITS_WAY])
    await turnEnd($)
    await end($, won)
    await flush($)
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.submits.filter(text => text.startsWith(CLEARED))).toEqual([])
    await settle($, () => seen.compacts.length + seen.fills.length > 0)
    const outcome = seen.compacts.length > 0 ? `compacted: ${seen.compacts.join(' | ')}` : `handed back: ${seen.fills.join(' | ')}`
    expect([`compacted: ${OWN}`, `handed back: /compact ${HINT}`]).toContain(outcome)
  })

  // a prompt typed over the arming turn that comes in while the clear's
  // checks run, after the check for one: delivered into that turn, it starts
  // no turn of its own and is on no way, so only the record of a prompt
  // typed over the turn shows it. the crossing compacts instead, as when the
  // prompt came before the turn end.
  test('when a prompt came into the arming turn while the clear was checked', { plugins: [HOLD_GOAL_READ] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const ending = end($, turnId)
    await flush($)
    expect(seen.logs).toContain(READ_HELD)
    await prompt($, OPERATOR, 'one more thing', turnId)
    expect(seen.entered.some(one => one.text === 'one more thing')).toBe(true)
    await releaseRead($)
    await ending
    await flush($)
    expect(seen.ran).toEqual([])
    expect(fallbacks(seen)).toEqual([
      'compacting instead of clearing: a prompt came into the arming turn, and a clear would wipe that exchange.',
    ])
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: a prompt came into the arming turn`)).toBe(true)
    expect(seen.submits[0]?.endsWith(`${AFTER_COMPACTION}\n\n${enclosed(NEXT)}`)).toBe(true)
  })

  // live, the engine refuses a compaction while a turn runs ("a turn is in
  // flight"): a clear given up at a turn's start, while its /clear waits,
  // crosses at that turn's end, and the /clear, when the engine runs it,
  // does not.
  test("a turn that starts while the /clear waits gives the clear up, and the handoff crosses at that turn's end", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    await end($, turnId)
    await flush($)
    expect(seen.ran).toEqual(['clear'])
    await refuse($)
    const won = await begin($, 'one more thing before you go')
    await flush($)
    const why = 'a turn started before the /clear ran, and a clear would wipe its exchange'
    expect(fallbacks(seen)).toEqual([`compacting instead of clearing: ${why}.`])
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes('started a turn first'))).toBe(true)
    await turnEnd($)
    await end($, won)
    await flush($)
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: ${why}. `)).toBe(true)
  })

  // a clear whose /clear ended the session, but whose SessionStart did not
  // reach the mod: the crossing waits for no /clear any more, so the next
  // turn's start does not give it up.
  test("a turn after the clear's session end, whose start the mod did not see, does not give that clear up", { plugins: [NO_SESSION_START] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    await flush($)
    expect(seen.ran).toEqual(['clear'])
    await engineClears($)
    await begin($, 'a fresh start')
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    expect(seen.compacts).toEqual([])
  })

  // the clear's mark is written before the input is read again: given up
  // there, no clear comes, and the mark says so, as for a refused /clear.
  test('a clear given up for input that came while it was checked leaves a mark with no time of a clear', { plugins: [HOLD_GOAL_READ] }, async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const ending = end($, turnId)
    await flush($)
    expect(seen.logs).toContain(READ_HELD)
    await prompt($, OPERATOR, 'one more thing', turnId)
    await releaseRead($)
    await ending
    await flush($)
    expect(seen.ran).toEqual([])
    const mark = JSON.parse(seen.files.get(`${FOLDER}/cleared-for-handoff.json`) ?? '{}') as Record<string, unknown>
    expect(Object.keys(mark).sort()).toEqual(['refusedAt', 'root', 'sessionId'])
  })

  // the clear's last waits before its /clear are the clock read for its
  // wait's due time and the write of that wait. a turn that starts in
  // either, after the engine went on from the arming turn's end, runs when
  // the /clear would be requested: no /clear is requested, and none wipes
  // that turn, nor the conversation the handoff compacts into.
  for (const [what, hold, release, held] of [
    ['timed', HOLD_CLOCK_AFTER_MARK, releaseClock, CLOCK_HELD],
    ['written', HOLD_WAIT_WRITE, releaseWrite, WRITE_HELD],
  ] as const) {
    test(`when the engine went on from the arming turn's end, and input started its turn as the clear's wait was ${what}`, { plugins: [FIRST_TURN_END_ABANDONED, hold, IN_FLIGHT] }, async ($, on) => {
      const seen = await start($, on)
      seen.clear = 'hangs'
      const turnId = await begin($)
      await arm($, { shape: 'clear' })
      await turnEnd($)
      await end($, turnId)
      await flush($)
      expect(seen.logs).toContain(held)
      await refuse($)
      await prompt($, OPERATOR, 'next task')
      const won = await begin($, 'next task')
      await flush($)
      await release($)
      await flush($)
      expect(seen.ran).toEqual([])
      expect(seen.logs.filter(line => line.startsWith('clearing; '))).toEqual([])
      await turnEnd($)
      await end($, won)
      await flush($)
      // a /clear still waiting would run now that the session is idle.
      await seen.finishClear()
      await flush($)
      expect(seen.ends).toEqual([])
      expect(seen.submits.filter(text => text.startsWith(CLEARED))).toEqual([])
      await settle($, () => seen.compacts.length + seen.fills.length > 0)
      const outcome = seen.compacts.length > 0 ? `compacted: ${seen.compacts.join(' | ')}` : `handed back: ${seen.fills.join(' | ')}`
      expect([`compacted: ${OWN}`, `handed back: /compact ${HINT}`]).toContain(outcome)
    })
  }

  // a prompt delivered into the arming turn as the clear's wait is written
  // starts no turn, so only the record of a prompt typed over that turn
  // shows it: the crossing compacts instead, and no /clear wipes the
  // exchange.
  test("when a prompt came into the arming turn as the clear's wait was written", { plugins: [HOLD_WAIT_WRITE] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($)
    const ending = end($, turnId)
    await flush($)
    expect(seen.logs).toContain(WRITE_HELD)
    await prompt($, OPERATOR, 'one more thing', turnId)
    expect(seen.entered.some(one => one.text === 'one more thing')).toBe(true)
    await releaseWrite($)
    await ending
    await flush($)
    expect(seen.ran).toEqual([])
    expect(fallbacks(seen)).toEqual([TYPED_IN])
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: a prompt came into the arming turn`)).toBe(true)
  })

  // a clear given up once its wait was written takes that wait back: a
  // reload of the mod finds none, so no second compaction follows the one
  // the turn end made.
  acrossReload(
    "a clear given up once its wait was written leaves no wait for a reload of the mod",
    { plugins: [HOLD_WAIT_WRITE] },
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      seen.clear = 'hangs'
      const turnId = await begin($)
      await arm($, { shape: 'clear' })
      await turnEnd($)
      const ending = end($, turnId)
      // with the state the reload keeps, the turn end reaches the write after more than one flush.
      await settle($, () => seen.logs.includes(WRITE_HELD))
      await prompt($, OPERATOR, 'one more thing', turnId)
      await releaseWrite($)
      await ending
      await flush($)
      expect(seen.ran).toEqual([])
      expect(seen.compacts).toEqual([OWN])
      return seen
    },
    async ($, on, kept) => {
      const seen = await start($, on, { kept })
      await seen.clock.advance(30_000)
      await flush($)
      expect(fallbacks(seen)).toEqual([])
      expect(seen.compacts).toEqual([])
    },
  )

  // the goal to set again after a clear is read at the arming turn's end. a
  // /goal command that runs after that read and before the /clear (here
  // the operator's /goal clear, whose record has not reached the
  // transcript) leaves that read stale: no /clear is requested, so none
  // sets the old goal again, and the handoff compacts, which keeps the goal
  // as that command left it.
  test("a /goal command that runs while the clear is checked: the handoff compacts instead, and sets no goal from before it", { plugins: [HOLD_GOAL_READ] }, async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('check', GOAL_A)].join('\n'))
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    // a background shell runs, so the goal skipped its check: the transcript alone decides.
    await turnEnd($, { tasks: ['shell'] })
    const ending = end($, turnId)
    await flush($)
    expect(seen.logs).toContain(READ_HELD)
    await $.command.run({ command: 'goal', args: 'clear', origin: OPERATOR, presentation: PRESENTATION })
    await releaseRead($)
    await ending
    await flush($)
    expect(seen.ran).toEqual([])
    expect(fallbacks(seen)).toEqual([GOAL_FIRST])
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits[0]?.startsWith(`${HEADER} It was armed as a clear, and the mod compacted instead: ${GOAL_FIRST.slice('compacting instead of clearing: '.length, -1)}. `)).toBe(true)
  })

  // the same /goal command once the /clear was requested, before the engine
  // runs it: the clear is given up as a clear that did not come, and the
  // mod's own /clear, when it comes, does not run.
  test('a /goal command that runs while the /clear waits gives the clear up, and no goal from before it is set again', async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('check', GOAL_A)].join('\n'))
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($, { tasks: ['shell'] })
    await end($, turnId)
    await flush($)
    expect(seen.ran).toEqual(['clear'])
    await $.command.run({ command: 'goal', args: 'clear', origin: OPERATOR, presentation: PRESENTATION })
    await flush($)
    expect(fallbacks(seen)).toEqual([GOAL_FIRST])
    await seen.finishClear()
    expect(seen.ends).toEqual([])
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([OWN])
  })

  // a /goal with no words after it, typed while a goal was active, only
  // opened the "Goal active" panel and wrote no goal record, and no key in
  // that panel changed the goal; /goal and three spaces reached the hook with
  // args empty and did the same (measured live, Claude Code 2.1.336, Haiku,
  // Code Mode off). so the goal read at the turn end stays right: the clear
  // goes ahead and sets that goal again, and the operator's command goes on
  // to the engine. a goal that Claude paused itself shows another panel,
  // with no key that changes the goal either: read in 2.1.336's code only.
  const BARE_GOALS: [string, string][] = [
    ['no words', ''],
    ['white space only', '   '],
  ]
  for (const [words, args] of BARE_GOALS) {
    test(`a /goal command with ${words} after it, while the clear is checked, changes no goal: the clear runs`, { plugins: [HOLD_GOAL_READ] }, async ($, on) => {
      const seen = await start($, on)
      seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('check', GOAL_A)].join('\n'))
      seen.clear = 'hangs'
      const turnId = await begin($)
      await arm($, { shape: 'clear' })
      await turnEnd($, { tasks: ['shell'] })
      const ending = end($, turnId)
      await flush($)
      expect(seen.logs).toContain(READ_HELD)
      await $.command.run({ command: 'goal', args, origin: OPERATOR, presentation: PRESENTATION })
      await releaseRead($)
      await ending
      await flush($)
      expect(fallbacks(seen)).toEqual([])
      await seen.finishClear()
      await flush($)
      expect(seen.ends).toEqual(['clear'])
      expect(seen.ran).toEqual(['clear', `goal ${GOAL_A}`])
      expect(seen.compacts).toEqual([])
      expect(seen.othersRan).toEqual(['goal'])
    })

    test(`a /goal command with ${words} after it, while the /clear waits, leaves the clear: it runs`, async ($, on) => {
      const seen = await start($, on)
      seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('check', GOAL_A)].join('\n'))
      seen.clear = 'hangs'
      const turnId = await begin($)
      await arm($, { shape: 'clear' })
      await turnEnd($, { tasks: ['shell'] })
      await end($, turnId)
      await flush($)
      expect(seen.ran).toEqual(['clear'])
      await $.command.run({ command: 'goal', args, origin: OPERATOR, presentation: PRESENTATION })
      await flush($)
      expect(fallbacks(seen)).toEqual([])
      await seen.finishClear()
      await flush($)
      expect(seen.ends).toEqual(['clear'])
      expect(seen.ran).toEqual(['clear', `goal ${GOAL_A}`])
      expect(seen.compacts).toEqual([])
      expect(seen.othersRan).toEqual(['goal'])
    })
  }

  // the same with no goal set: nothing to set again, and the clear runs.
  // measured live, a bare /goal after a goal had ended (Claude Code 2.1.296,
  // "No goal set") or was achieved (2.1.336, Code Mode on) wrote no goal
  // record; with no goal ever set, not measured.
  test('a /goal command with no words after it, with no goal set, while the clear is checked: the clear runs', { plugins: [HOLD_GOAL_READ] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($, { tasks: ['shell'] })
    const ending = end($, turnId)
    await flush($)
    expect(seen.logs).toContain(READ_HELD)
    await $.command.run({ command: 'goal', args: '', origin: OPERATOR, presentation: PRESENTATION })
    await releaseRead($)
    await ending
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    await seen.finishClear()
    await flush($)
    expect(seen.ends).toEqual(['clear'])
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([])
    expect(seen.othersRan).toEqual(['goal'])
  })

  test('a /goal command with no words after it, with no goal set, while the /clear waits: the clear runs', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($, { tasks: ['shell'] })
    await end($, turnId)
    await flush($)
    expect(seen.ran).toEqual(['clear'])
    await $.command.run({ command: 'goal', args: '', origin: OPERATOR, presentation: PRESENTATION })
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    await seen.finishClear()
    await flush($)
    expect(seen.ends).toEqual(['clear'])
    expect(seen.ran).toEqual(['clear'])
    expect(seen.compacts).toEqual([])
    expect(seen.othersRan).toEqual(['goal'])
  })

  // a clear whose /clear ended the session, but whose SessionStart did not
  // reach the mod, waits for no /clear any more: a /goal command then does
  // not give it up, as a turn's start does not.
  test("a /goal command after the clear's session end, whose start the mod did not see, does not give that clear up", { plugins: [NO_SESSION_START] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    await flush($)
    expect(seen.ran).toEqual(['clear'])
    await engineClears($)
    await $.command.run({ command: 'goal', args: GOAL_B, origin: OPERATOR, presentation: PRESENTATION })
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    expect(seen.compacts).toEqual([])
  })

  // a /goal command counts only when it runs after the arming turn's end
  // began: one that ran before, which the goal's read at that end already
  // holds, leaves the clear alone.
  test("a /goal command that ran before the arming turn's end leaves the clear alone: it runs", async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('check', GOAL_A)].join('\n'))
    seen.clear = 'hangs'
    await $.command.run({ command: 'goal', args: GOAL_A, origin: OPERATOR, presentation: PRESENTATION })
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($, { tasks: ['shell'] })
    await end($, turnId)
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    expect(seen.ran).toEqual(['clear'])
    await seen.finishClear()
    await flush($)
    expect(seen.ends).toEqual(['clear'])
    expect(seen.ran).toEqual(['clear', `goal ${GOAL_A}`])
    expect(seen.compacts).toEqual([])
  })

  // a /goal command with words that runs while the arming turn's end is
  // under way, beneath the mod's turn-end hook (atTurnEnd), comes before the
  // goal read at that end, which still finds the old goal. the mod takes
  // its count as that end begins, before its first wait, so the command
  // counts as come since, and the handoff compacts instead; a count taken
  // after that wait would miss it, and the clear would set the old goal
  // again over the one the operator cleared. whether a /goal can run in that
  // window is read in Claude Code 2.1.336's code (the /goal command runs at
  // once, not queued behind the turn), not measured live; measured live on
  // that version: a bare /goal typed while a turn ran reached command.run
  // at once.
  test("a /goal command with words that runs as the arming turn ends, beneath the mod's turn-end hook, counts: the handoff compacts instead", async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('check', GOAL_A)].join('\n'))
    seen.clear = 'hangs'
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await turnEnd($, { tasks: ['shell'] })
    seen.atTurnEnd = () => $.command.run({ command: 'goal', args: 'clear', origin: OPERATOR, presentation: PRESENTATION })
    await end($, turnId)
    await flush($)
    expect(fallbacks(seen)).toEqual([GOAL_FIRST])
    expect(seen.ran).toEqual([])
    await seen.finishClear()
    await flush($)
    expect(seen.ran).toEqual([])
    expect(seen.ends).toEqual([])
    expect(seen.compacts).toEqual([OWN])
  })

  // the Stop input names no turn: one from an earlier turn's end must not
  // stand for this turn end's, which another plugin may have answered above
  // the mod.
  test('when this turn end brought no Stop input, after an earlier one did', async ($, on) => {
    const seen = await start($, on)
    const first = await begin($)
    await turnEnd($)
    await end($, first)
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await end($, turnId)
    await flush($)
    expect(seen.ran).toEqual([])
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: the mod saw no Stop input at this turn end.'])
  })

  // a row can hold a goal record's text as an object inside it, a tool's
  // result for one: such a row is no record. the latest row that is one, at
  // the top of its row, decides.
  test('a goal record nested inside another row is no record: the clear goes ahead', async ($, on) => {
    const seen = await start($, on)
    const nested = [
      '{"type":"user","toolUseResult":{"attachment":{"type":"goal_status","met":false,"sentinel":true,"condition":"x"}}}',
      '{"type":"system","goal":{"type":"goal_status","met":true}}',
    ]
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('cleared', GOAL_A), ...nested].join('\n'))
    await armedClear($)
    await flush($)
    expect(fallbacks(seen)).toEqual([])
    expect(seen.ran).toEqual(['clear'])
  })

  test('a nested record after a live goal record leaves that goal live', async ($, on) => {
    const seen = await start($, on)
    const nested = '{"type":"assistant","message":{"content":[{"type":"tool_use","input":{"attachment":{"type":"goal_status","met":true,"sentinel":true,"condition":"x"}}}]}}'
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), ...Array.from({ length: 19 }, () => nested)].join('\n'))
    await armedClear($)
    await flush($)
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: the /goal did not block this turn end, so it may have been met just now.'])
  })

  test('background shell commands, monitors and scheduled tasks do not stop a clear', async ($, on) => {
    const seen = await start($, on)
    await armedClear($, {}, { tasks: ['shell', 'monitor'], crons: 2 })
    expect(fallbacks(seen)).toEqual([])
    expect(seen.ran).toEqual(['clear'])
  })

  test('a background shell command that runs no job of the Codex plugin does not stop a clear', async ($, on) => {
    const seen = await start($, on)
    await armedClear($, {}, { tasks: [{ type: 'shell', command: 'npm test' }] })
    expect(fallbacks(seen)).toEqual([])
    expect(seen.ran).toEqual(['clear'])
  })

  test("a clear held over for the turn that won compacts at that turn's end: that exchange stays in the next context", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await arm($, { shape: 'clear' })
    await refuse($)
    await turnEnd($)
    const won = await begin($, 'the input that came in first')
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes('started a turn first'))).toBe(true)
    await turnEnd($)
    await end($, won)
    await flush($)
    expect(fallbacks(seen)).toEqual(['compacting instead of clearing: input is on its way, and a clear would leave it in the old conversation.'])
    expect(seen.ran).toEqual([])
    expect(seen.compacts).toEqual([OWN])
    // the reason outlives the hold: the continuation at the end of the turn that won still says it.
    await settle($, () => seen.submits.length === 1)
    expect(
      seen.submits[0]?.startsWith(
        `${HEADER} It was armed as a clear, and the mod compacted instead: input is on its way, and a clear would leave it in the old conversation. `,
      ),
    ).toBe(true)
  })

  test('a clear with no hint that compacts instead compacts without one', async ($, on) => {
    const seen = await start($, on)
    const turnId = await begin($)
    await $.tool.call({ tool: TOOL, shape: 'clear', continuation_prompt: NEXT })
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([NOT_FOR_YOU])
    expect(seen.submits).toHaveLength(1)
  })
})
