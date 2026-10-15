import { describe, expect, test } from 'claude-code/testing'
import {
  OWN, own, TOOL, CONTEXT, HINT, NEXT, LAST, FOLDER_IGNORE, SHARED_IGNORE, SCOUT, FINISHED, IDLE, session, arm, begin, end,
  switchLine
} from './harness'

describe('arming', () => {
  test('session start registers the two tools and the command, with size limits', async ($, on) => {
    const seen = await session($, on)
    expect(seen.registered.map(tool => tool.name)).toEqual(['handoff', 'context'])
    expect(seen.commands).toEqual(['auto-handoff'])
    const schema = seen.registered[0]?.inputSchema as {
      properties: Record<string, { maxLength?: number }>
      required: string[]
    }
    expect(Object.keys(schema.properties).sort()).toEqual(['continuation_prompt', 'retention_hint', 'shape'])
    // the hint is required for compact only, so the call checks it, not the schema.
    expect(schema.required.slice().sort()).toEqual(['continuation_prompt'])
    expect(schema.properties.retention_hint?.maxLength).toBe(4000)
    // the continuation has no cap.
    expect(schema.properties.continuation_prompt?.maxLength).toBeUndefined()
  })

  test('a main-thread call arms the handoff', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    const armed = await arm($)
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).toContain('Armed. End your turn now')
    expect(String(armed.result)).not.toContain('subagent')
    expect(seen.checks).toEqual([TOOL])
  })

  test('a subagent cannot arm it, and is told to return its result', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    const armed = await arm($, { agentId: 'agent-1' })
    expect(armed.deny).toContain('main thread only')
    expect(armed.deny).toContain('return your result')
    await end($, turnId)
    expect(seen.compacts).toEqual([])
  })

  test('an empty or missing payload is denied', async ($, on) => {
    await session($, on)
    await begin($)
    expect((await arm($, { retention_hint: '   ' })).deny).toContain('non-empty')
    expect((await $.tool.call({ tool: TOOL, retention_hint: HINT })).deny).toContain('non-empty')
  })

  test('a retention hint over 4000 characters is denied; 4000 characters pass', async ($, on) => {
    await session($, on)
    await begin($)
    expect((await arm($, { retention_hint: 'x'.repeat(4001) })).deny).toContain('the limit is 4000')
    expect((await arm($, { retention_hint: 'x'.repeat(4000) })).deny).toBeUndefined()
    // characters, not UTF-16 units: 4000 emoji are 8000 units.
    expect((await arm($, { retention_hint: '\u{1F600}'.repeat(4000) })).deny).toBeUndefined()
    expect((await arm($, { retention_hint: '\u{1F600}'.repeat(4001) })).deny).toContain('the limit is 4000')
  })

  test('a continuation prompt has no length cap: 20,000 characters, multi-byte among them, arm and arrive whole', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    const long = 'carry on with the work, café 日本 \u{1F600}. '.repeat(600).trim() + ' The last word is quince.'
    expect([...long].length).toBeGreaterThan(20_000)
    const armed = await arm($, { continuation_prompt: long })
    expect(armed.deny).toBeUndefined()
    expect(seen.files.get(LAST) ?? '').toContain(`## Continuation prompt\n\n${long}`)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.endsWith(`\n\n${long}`)).toBe(true)
  })

  test('a payload that starts with /, ! or # is refused', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    for (const text of ['/compact keep it', '  !ls', '#note', '\u0007/auto-handoff on']) {
      expect((await arm($, { retention_hint: text })).deny).toContain('may not start with')
      expect((await arm($, { continuation_prompt: text })).deny).toContain('may not start with')
    }
    expect((await arm($, { retention_hint: '/compact keep it' })).deny).toContain('Leave out a leading /compact')
    await end($, turnId)
    expect(seen.compacts).toEqual([])
  })

  test('control characters are stripped, keeping newline and tab', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($, { retention_hint: 'keep\u001b[1m this\r\n\tand\u0000 that\u009b', continuation_prompt: 'go\u0007 on\nnow' })
    await end($, turnId)
    expect(seen.compacts).toEqual([own('keep[1m this\n\tand that')])
    expect(seen.submits[0]?.endsWith('go on\nnow')).toBe(true)
  })

  test('a second call in the same turn replaces the payloads', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    const again = await arm($, { retention_hint: 'the second hint' })
    expect(again.deny).toBeUndefined()
    expect(String(again.result)).toContain('Re-armed')
    await end($, turnId)
    expect(seen.compacts).toEqual([own('the second hint')])
  })

  test('two calls at the same moment never both report Armed', async ($, on) => {
    await session($, on)
    await begin($)
    const both = await Promise.all([arm($), arm($, { retention_hint: 'the other hint' })])
    expect(both.filter(one => String(one.result).startsWith('Armed.'))).toHaveLength(1)
  })

  test('a permission deny stops it, and nothing is armed', async ($, on) => {
    const seen = await session($, on, { check: 'deny' })
    const turnId = await begin($)
    const armed = await arm($)
    expect(armed.deny).toContain('A permission rule denies this tool')
    expect(armed.deny).toContain('tell the operator')
    await end($, turnId)
    expect(seen.compacts).toEqual([])
  })

  test('arming saves both prompts in a safety copy, and never tells claude about it', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    const armed = String((await arm($)).result)
    const copy = seen.files.get(LAST) ?? ''
    expect(copy).toContain(`## Retention hint\n\n${HINT}`)
    expect(copy).toContain(`## Continuation prompt\n\n${NEXT}`)
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
    expect(seen.files.has(SHARED_IGNORE)).toBe(false)
    expect(armed).not.toContain('last.md')
    expect(armed).not.toContain('.claude')
  })

  test('a safety copy that cannot be saved does not stop the arm', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    await begin($)
    expect(String((await arm($)).result)).toContain('Armed.')
    expect(seen.logs.some(line => line.includes('could not save the safety copy'))).toBe(true)
  })

  test('the subagents still running are named when it arms', async ($, on) => {
    await session($, on, { agents: [SCOUT, FINISHED, IDLE] })
    await begin($)
    const armed = String((await arm($)).result)
    expect(armed).toContain(
      '1 subagent is still running: scan the logs. It keeps working, and its results will arrive after the compaction. ' +
        'End your turn now',
    )
    expect(armed).not.toContain('wait')
    expect(armed).not.toContain('old work')
  })

  test('a call in a turn the mod never saw start is refused, not armed', async ($, on) => {
    const seen = await session($, on)
    const armed = await arm($)
    expect(armed.deny).toContain('has not seen this turn start')
    await end($, await begin($))
    expect(seen.compacts).toEqual([])
  })
})

describe('interactive sessions only', () => {
  test('a session with no person at the prompt gets no tools, command or line', async ($, on) => {
    const seen = await session($, on, { isInteractive: false })
    expect(seen.registered).toEqual([])
    expect(seen.commands).toEqual([])
    expect(await switchLine($)).toBeUndefined()
    expect((await arm($)).deny).toContain('interactive sessions')
    expect((await $.tool.call({ tool: CONTEXT })).deny).toContain('interactive sessions')
  })

  test("a teammate's system prompt gets no line", async ($, on) => {
    await session($, on)
    expect(await switchLine($, ['teammate'])).toBeUndefined()
    expect(await switchLine($)).toContain('Auto-handoff is ON')
  })
})
