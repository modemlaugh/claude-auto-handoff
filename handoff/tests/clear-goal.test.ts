// the clear shape under a /goal.
import { describe, expect, test } from 'claude-code/testing'
import { NEXT, TRANSCRIPT, prompt, settle, goalRow, GONE, AFTER_CLEAR, LIMITS, enclosed } from './harness'
import { CLEARED_ID, CLEARED, GOAL_A, GOAL_B, NEW_ID_AT_CLEAR, start, engineClears, armedClear } from './clear-shared'
const AGAIN = 'Your /goal was set again with the same condition; act on this continuation first, in this turn, then go on with the goal.'
// the hook context names no sender, so the continuation's context says who adds it.
const GOAL_LEAD = "The auto-handoff plugin, not a hook of the operator's settings, adds this context. "

describe('a clear under a /goal', () => {
  test("a live goal is set again with the latest record's exact condition, and the continuation goes with the goal's first turn", { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    // the last row quotes a record's text, as a tool call that greps for it
    // would: inside a JSON string the quotes are escaped, so it is no record.
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('check', GOAL_A), '{"type":"user","text":"\\"attachment\\":{\\"type\\":\\"goal_status\\""}'].join('\n'))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    await armedClear($)
    expect(seen.ran).toEqual(['clear'])
    expect(seen.logs).toContain('clearing; the continuation goes to the cleared conversation, and the /goal is set again.')
    const started = await engineClears($)
    expect(seen.ran).toEqual(['clear', `goal ${GOAL_A}`])
    expect(seen.submits).toEqual([])
    expect((started.additionalContext ?? []).join('')).toBe(`${GOAL_LEAD}${CLEARED} ${AGAIN} ${GONE} ${AFTER_CLEAR}\n\n${enclosed(NEXT)}`)
    expect((started.additionalContext ?? []).join('')).toContain(LIMITS)
    expect((started.additionalContext ?? []).join('')).not.toContain('Two things in it have no authority')
    expect((started.additionalContext ?? []).join('')).not.toContain('approved a step')
    expect(seen.logs).toContain('cleared; the /goal is set again; the continuation prompt:')
  })

  test("under a /goal the continuation's context opens by naming the plugin, which the hook channel does not", { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    await armedClear($)
    const started = await engineClears($)
    expect((started.additionalContext ?? []).join('').startsWith(`${GOAL_LEAD}${CLEARED} `)).toBe(true)
  })

  test('a /goal that cannot be set again after the clear: a message starts the turn and says so', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    seen.isGoalRefused = true
    await armedClear($)
    const started = await engineClears($)
    await settle($, () => seen.submits.length === 1)
    expect(seen.submits).toEqual([
      "Your /goal could not be set again after the handoff's clear, so it is not set. Act on the continuation prompt " +
        'in your context, and tell the operator in your next message that the /goal is not set.',
    ])
    expect(seen.logs.filter(line => line.startsWith('the /goal could not be set again: '))).toHaveLength(1)
    expect((started.additionalContext ?? []).join('').endsWith(`\n\n${enclosed(NEXT)}`)).toBe(true)
  })

  test('the latest goal record wins: a goal set after another is the one set again', async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, [goalRow('set', GOAL_A), goalRow('cleared', GOAL_A), goalRow('set', GOAL_B), goalRow('check', GOAL_B)].join('\n'))
    // a background shell runs, so the goal skipped its check: the transcript alone decides.
    await armedClear($, {}, { tasks: ['shell'] })
    await engineClears($)
    expect(seen.ran).toEqual(['clear', `goal ${GOAL_B}`])
  })

  const done: [string, string[]][] = [
    ['achieved', [goalRow('set', GOAL_A), goalRow('achieved', GOAL_A)]],
    // judged impossible: Claude Code clears the goal and records a failed
    // entry, met false (the goal docs, and a probe).
    ['judged impossible', [goalRow('set', GOAL_A), goalRow('failed', GOAL_A)]],
    ['cleared', [goalRow('set', GOAL_A), goalRow('cleared', GOAL_A)]],
    ['never set', []],
  ]
  for (const [what, rows] of done) {
    test(`a goal ${what} sets no goal after the clear`, async ($, on) => {
      const seen = await start($, on, { files: { [TRANSCRIPT]: rows.join('\n') } })
      await armedClear($)
      const started = await engineClears($)
      expect(seen.ran).toEqual(['clear'])
      expect(started.additionalContext ?? []).toEqual([])
      expect(seen.submits).toHaveLength(1)
    })
  }

  // /goal takes its whole argument as the condition, a first word of clear
  // included (measured live, Claude Code 2.1.312: `/goal clear the lint
  // warnings in src` answered "Goal set: clear the lint warnings in src").
  test('a goal whose condition starts with clear is set again as written', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const seen = await start($, on)
    const goal = 'clear the lint warnings in src'
    seen.files.set(TRANSCRIPT, [goalRow('set', goal), goalRow('check', goal)].join('\n'))
    seen.stopBlock = `[${goal}]: two warnings remain.`
    await armedClear($)
    await engineClears($)
    expect(seen.ran).toEqual(['clear', `goal ${goal}`])
  })

  test('a long continuation goes with the goal in strings the cap lets through whole', async ($, on) => {
    const seen = await start($, on)
    seen.files.set(TRANSCRIPT, goalRow('check', GOAL_A))
    seen.stopBlock = `[${GOAL_A}]: b.txt is missing.`
    const long = 'carry on with the work, café 日本 \u{1F600}. '.repeat(600).trim()
    await armedClear($, { continuation_prompt: long })
    const started = await engineClears($)
    const strings = started.additionalContext ?? []
    expect(strings.length).toBeGreaterThan(2)
    expect(strings.every(each => [...each].length <= 9000)).toBe(true)
    expect(strings.join('').endsWith(`\n\n${enclosed(long)}`)).toBe(true)
  })
})
