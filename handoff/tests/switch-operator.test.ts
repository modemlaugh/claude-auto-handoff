// the operator's /handoff.
import { describe, expect, test } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import { OWN, HEADER, SETTING, settingText, session, arm, begin, end, attempt, HOLD, OPERATOR, command, typed, prompt, settle, retries, drain, subagentBegins } from './harness'
describe("the operator's /handoff", () => {
  test("off, the operator's typed /handoff lets the handoff through, and it crosses", async ($, on) => {
    const seen = await session($, on, { off: true })
    await typed($)
    const turnId = await begin($)
    expect(String((await arm($)).result)).toContain('Armed. End your turn now')
    expect((await command($, 'status')).text).toContain('the operator asked for it')
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits[0]?.startsWith(HEADER)).toBe(true)
  })

  test("a subagent's turn that starts first does not take the typed /handoff's permission", async ($, on) => {
    const seen = await session($, on, { off: true })
    await typed($)
    await subagentBegins($)
    const turnId = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
  })

  test('off, words that ask for a handoff, or name /handoff in a sentence, do not count', async ($, on) => {
    const seen = await session($, on, { off: true })
    for (const text of ['ok, hand off now', 'handoff please', 'should I run /handoff now?', 'time for a handover']) {
      await prompt($, OPERATOR, text)
      const turnId = await begin($)
      expect((await arm($)).deny).toContain('the operator did not type /handoff')
      await end($, turnId)
    }
    expect(seen.compacts).toEqual([])
  })

  test('the handoff skill run as a command counts, from the operator only', async ($, on) => {
    await session($, on, { off: true })
    await typed($)
    const turnId = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    await end($, turnId)
    for (const origin of [{ kind: 'plugin', name: 'other' }, { kind: 'scheduled-trigger' }, { kind: 'sdk' }] as PromptOrigin[]) {
      await typed($, origin)
      await begin($)
      expect((await arm($)).deny).toContain('Auto-handoff is off')
    }
  })

  test('installed from a marketplace, the skill runs as auto-handoff:handoff: off, it lets the handoff through with its shape, from the operator only', async ($, on) => {
    const seen = await session($, on, { off: true })
    await typed($, OPERATOR, 'compact', 'auto-handoff:handoff')
    const turnId = await begin($)
    const result = await arm($, { shape: 'clear' })
    expect(result.deny).toBeUndefined()
    expect(String(result.result)).toContain('The operator named the shape: compact.')
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    await typed($, { kind: 'plugin', name: 'other' }, '', 'auto-handoff:handoff')
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test('/handoff typed over a running turn arms in the turn it starts, not in the running one', async ($, on) => {
    const seen = await session($, on, { off: true })
    const running = await begin($)
    await typed($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, running)
    expect(seen.compacts).toEqual([])
    const its = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    await end($, its)
    expect(seen.compacts).toEqual([OWN])
  })

  test("/handoff's permission lasts for its own turn only", async ($, on) => {
    await session($, on, { off: true })
    await typed($)
    await end($, await begin($))
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test("/handoff's permission is bound to its own turn", async ($, on) => {
    await session($, on, { off: true })
    await typed($)
    // its turn never reached an end; the next turn is another.
    await begin($)
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test("the continuation's turn does not inherit the permission", async ($, on) => {
    const seen = await session($, on, { off: true })
    await typed($)
    const first = await begin($)
    await arm($)
    await end($, first)
    expect(seen.compacts).toEqual([OWN])
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test("the retry of the operator's failed handoff keeps the permission", async ($, on) => {
    const seen = await session($, on, { off: true, compact: 'skip' })
    await typed($)
    const first = await begin($)
    await arm($)
    await end($, first)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    const retry = await begin($, retries(seen)[0])
    expect((await arm($)).deny).toBeUndefined()
    expect((await command($, 'status')).text).toContain('the operator asked for it')
    seen.compact = 'compacted'
    await end($, retry)
    expect(seen.compacts).toEqual([OWN, OWN])
  })

  test('the permission passes to the retry turn only', async ($, on) => {
    const seen = await session($, on, { off: true, compact: 'skip' })
    await typed($)
    const first = await begin($)
    await arm($)
    await end($, first)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    await end($, await begin($, retries(seen)[0]))
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test("the permission is bound to the retry message's own turn", async ($, on) => {
    const seen = await session($, on, { off: true, compact: 'skip' })
    await typed($)
    const first = await begin($)
    await arm($)
    await end($, first)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    // its turn never reached an end; a later turn with the same text is another.
    await begin($, retries(seen)[0])
    await begin($, retries(seen)[0])
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test("a turn that starts before the retry message does not take the operator's permission", async ($, on) => {
    const seen = await session($, on, { off: true, compact: 'skip' })
    await typed($)
    const first = await begin($)
    await arm($)
    await end($, first)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    const retry = await begin($, retries(seen)[0])
    await arm($)
    await end($, retry)
    // failure 2: its retry message waits 30 seconds. a notification's turn starts first.
    await prompt($, { kind: 'task-notification' }, 'the build finished')
    const other = await begin($, 'the build finished')
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, other)
    await drain(seen, 1)
    await begin($, retries(seen)[1])
    expect((await arm($)).deny).toBeUndefined()
  })

  test('a retry sent after a wait passes the permission to its own turn', async ($, on) => {
    const seen = await session($, on, { off: true, compact: 'skip' })
    await typed($)
    const first = await begin($)
    await arm($)
    await end($, first)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    // failure 1's retry message goes a few seconds after the turn end; failures 2 and 3 come from the timer.
    for (let count = 1; count <= 3; count++) {
      if (count > 1) await drain(seen, 1)
      expect(retries(seen)).toHaveLength(count)
      const retry = await begin($, retries(seen)[count - 1])
      expect((await arm($)).deny).toBeUndefined()
      expect((await command($, 'status')).text).toContain('the operator asked for it')
      await end($, retry)
    }
  })

  test('a retry turn whose text frames the message still takes the permission', async ($, on) => {
    const seen = await session($, on, { off: true, compact: 'skip' })
    await typed($)
    const first = await begin($)
    await arm($)
    await end($, first)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    // should the engine frame a plugin's prompt, the turn's text carries the message inside it.
    await begin($, `The auto-handoff plugin sent a message: ${retries(seen)[0]}`)
    expect((await arm($)).deny).toBeUndefined()
  })

  test('a turn whose text is not the retry message takes neither the permission nor the retry turn', async ($, on) => {
    const seen = await session($, on, { off: true, compact: 'skip' })
    await typed($)
    const first = await begin($)
    await arm($)
    await end($, first)
    await seen.clock.advance(HOLD)
    await settle($, () => retries(seen).length > 0)
    // failure 1's retry message goes a few seconds after the turn end; a notification's turn starts before its own.
    await prompt($, { kind: 'task-notification' }, 'the build finished')
    const other = await begin($, 'the build finished')
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, other)
    expect(seen.logs.some(line => line.includes('the retry turn ended'))).toBe(false)
    await begin($, retries(seen)[0])
    expect((await arm($)).deny).toBeUndefined()
  })

  test("a failed handoff claude started passes nothing", async ($, on) => {
    const seen = await session($, on, { compact: 'skip' })
    await attempt($, seen)
    await settle($, () => retries(seen).length > 0)
    // another session of the project turns auto-handoff off; the retry stands.
    seen.files.set(SETTING, settingText(false))
    await begin($, retries(seen)[0])
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test('a retry message that never entered passes nothing', async ($, on) => {
    const seen = await session($, on, { off: true, compact: 'skip' })
    await typed($)
    const first = await begin($)
    await arm($)
    seen.refuse = 1
    await end($, first)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.fills.length > 0)
    expect(seen.drops).toHaveLength(1)
    // even a turn that carries its text gets nothing: the handoff went back.
    await begin($, seen.drops[0])
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })
})
