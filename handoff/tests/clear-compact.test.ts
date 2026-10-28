// the clear shape: each case where the mod compacts instead of clearing.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { OWN, NOT_FOR_YOU, TOOL, NEXT, HEADER, TRANSCRIPT, SCOUT, OPERATOR, IN_FLIGHT, session, arm, begin, end, flush, prompt, refuse, settle, turnEnd, goalRow, typed } from './harness'
import type { Seen } from './harness'
import { GOAL_A, GOAL_B, start, armedClear, fallbacks } from './clear-shared'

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
      when: 'a subagent is at work',
      why: '1 subagent is still running: scan the logs. A clear can end its work',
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
      when: 'a row names the goal_status type after the latest goal record',
      why: "the transcript's latest goal record has a shape the mod does not know",
      run: async ($, seen) => {
        seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), '{"type":"system","goal":{"type":"goal_status","met":true}}'].join('\n'))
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
      expect(seen.submits[0]?.endsWith(`What follows is the continuation prompt you wrote for yourself before the compaction:\n\n${NEXT}`)).toBe(true)
    })
  }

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

  test('background shell commands, monitors and scheduled tasks do not stop a clear', async ($, on) => {
    const seen = await start($, on)
    await armedClear($, {}, { tasks: ['shell', 'monitor'], crons: 2 })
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
