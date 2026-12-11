import { describe, expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'
import {
  OWN, own, TOOL, CONTEXT, HINT, NEXT, LAST, FOLDER, RECORD, SCOUT, FINISHED, IDLE, session, arm,
  begin, end, switchLine, command, typed, enclosed, FROM_WHOM
} from './harness'

// a guard plugin above the mod that asks before each call of its handoff
// tool: the engine marks such an ask with the plugin's name. a plugin runs in
// a scope of its own, so the tool's name is spelled out here.
const ASK_GUARD: Plugin = {
  name: 'ask-guard',
  tier: 'prepend',
  register(on) {
    on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, () => ({ decision: 'ask' as const, reason: 'confirm each handoff' }))
  },
}

const DAY = 86_400_000
// another session's safety copy.
const OLD = `${FOLDER}/last-session-0.md`
const OLD_TEXT = '# Handoff prompts, armed at ...\n\n## Continuation prompt\n\nold work\n'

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

  test('the tool and its two prompts say what claude may write into them, for a call made without the skill', async ($, on) => {
    const seen = await session($, on)
    const tool = seen.registered[0]
    const properties = (tool?.inputSchema as { properties: Record<string, { description?: string }> }).properties
    expect(tool?.description).toContain(FROM_WHOM)
    expect(properties.continuation_prompt?.description).toContain(FROM_WHOM)
    expect(properties.retention_hint?.description).toContain(FROM_WHOM)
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
    expect(seen.files.get(LAST) ?? '').toContain(`<continuation>\n${long}\n</continuation>`)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.endsWith(`\n\n${enclosed(long)}`)).toBe(true)
  })

  test('a payload that starts with /, ! or # is refused', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    for (const text of [
      '/compact keep it', '  !ls', '#note', '\u0007/auto-handoff on',
      // invisible characters ahead of the prefix, which the prompt box drops.
      '\u{200B}/auto-handoff on', '\u{2060}#note', '\u{E0020}!ls', '\u{AD}/x', '\u{200E} \u{200B}/compact', '\u{FEFF}\u{202E}/x',
    ]) {
      expect((await arm($, { retention_hint: text })).deny).toContain('may not start with')
      expect((await arm($, { continuation_prompt: text })).deny).toContain('may not start with')
    }
    expect((await arm($, { retention_hint: '/compact keep it' })).deny).toContain('Leave out a leading /compact')
    await end($, turnId)
    expect(seen.compacts).toEqual([])
  })

  test('invisible characters at the start are stripped; inside the text they stay', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    // a family emoji is joined by zero-width joiners, which must stay.
    const family = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}'
    expect((await arm($, { retention_hint: '\u{2060}\u{200B}keep it', continuation_prompt: `\u{200B}carry on ${family}` })).deny).toBeUndefined()
    await end($, turnId)
    expect(seen.compacts).toEqual([own('keep it')])
    expect(seen.submits[0]?.endsWith(`\n\n${enclosed(`carry on ${family}`)}`)).toBe(true)
  })

  test('the hint is counted after the strip: 4000 visible characters behind invisible ones pass', async ($, on) => {
    await session($, on)
    await begin($)
    expect((await arm($, { retention_hint: '\u{200B}\u{200B}' + 'x'.repeat(4000) })).deny).toBeUndefined()
    expect((await arm($, { retention_hint: '\u{200B}\u{200B}\u{200B}' })).deny).toContain('non-empty')
  })

  test('control characters are stripped, keeping newline and tab', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($, { retention_hint: 'keep\u001b[1m this\r\n\tand\u0000 that\u009b', continuation_prompt: 'go\u0007 on\nnow' })
    await end($, turnId)
    expect(seen.compacts).toEqual([own('keep[1m this\n\tand that')])
    expect(seen.submits[0]?.endsWith(enclosed('go on\nnow'))).toBe(true)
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

  test("an ask that a hook makes stops claude's own handoff; the operator's /handoff still arms", { plugins: [ASK_GUARD] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    const own = await arm($)
    expect(own.deny).toContain('asks for confirmation')
    expect(own.deny).toContain('tell the operator in one line that they can type /handoff')
    expect((await command($, 'status')).text).not.toContain('A handoff is armed')
    await end($, turnId)
    expect(seen.compacts).toEqual([])
    await typed($)
    const its = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    await end($, its)
    expect(seen.compacts).toEqual([OWN])
  })

  test("an ask rule stops claude's own handoff and names the rule", async ($, on) => {
    await session($, on, { check: 'ask-rule' })
    await begin($)
    expect((await arm($)).deny).toBe(
      `A permission rule asks for confirmation before this tool runs (${TOOL}), and the tool cannot show that prompt. ` +
        'While it is set, the mod refuses each handoff of your own: do not hand off on your own, start no handoff ' +
        'steps of your own, and tell the operator in one line that they can type /handoff.',
    )
  })

  test("an ask rule leaves the context tool's reading alone", async ($, on) => {
    await session($, on, { check: 'ask-rule' })
    await begin($)
    const read = await $.tool.call({ tool: CONTEXT })
    expect(read.deny).toBeUndefined()
  })

  test('arming saves both prompts in a safety copy, and never tells claude about it', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    const armed = String((await arm($)).result)
    const copy = seen.files.get(LAST) ?? ''
    expect(copy).toContain(`## Retention hint\n\n${HINT}`)
    expect(copy).toContain(`<continuation>\n${NEXT}\n</continuation>`)
    expect(armed).not.toContain('last-')
    expect(armed).not.toContain('auto-handoff/')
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
      '1 subagent is still running: "scan the logs". It keeps working, and its results will arrive after the compaction. ' +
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

// each safety copy holds both prompts in full, in the project's folder of
// the mod's folder, which is private to the operator's account
// (state-folder.test.ts). a session start keeps five nonempty copies, its
// own among them; the engine cannot delete.
describe('the safety copies', () => {
  test("a session start keeps five newest nonempty safety copies, its own among them, whatever their age", async ($, on) => {
    const copy = (name: string) => `${FOLDER}/last-${name}.md`
    // Deliberately unsorted, with a tie at the cutoff. Empty copies sort
    // newer than all of them, but take no place among the five.
    const files = Object.fromEntries(['f', 'd', 'e', 'a', 'c', 'b'].map(name => [copy(name), OLD_TEXT]))
    files[LAST] = 'this session\'s oldest copy'
    files[copy('empty')] = ''
    const seen = await session($, on, {
      now: 100 * DAY,
      files,
      mtimes: {
        [LAST]: 0, [copy('empty')]: 100 * DAY,
        [copy('b')]: 99 * DAY, [copy('d')]: 99 * DAY,
        [copy('a')]: 98 * DAY, [copy('c')]: 97 * DAY,
        [copy('f')]: 97 * DAY, [copy('e')]: 95 * DAY,
      },
    })
    const kept = [LAST, ...['a', 'b', 'c', 'd'].map(copy)]
    expect([...seen.files].filter(([path, text]) => /\/last-.+\.md$/.test(path) && text !== '').map(([path]) => path).sort()).toEqual(kept.sort())
    for (const path of kept) expect(seen.files.get(path)).toBe(files[path])
    for (const name of ['e', 'f', 'empty']) expect(seen.files.get(copy(name))).toBe('')
    // The retained own copy is still replaced at the next arm.
    await begin($)
    await arm($)
    expect(seen.files.get(LAST)).toContain(`<continuation>\n${NEXT}\n</continuation>`)
  })

  test('up to five safety copies stay whole after weeks away, with no own copy to reserve a place for', async ($, on) => {
    const files = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`${FOLDER}/last-old-${i}.md`, OLD_TEXT]))
    const seen = await session($, on, { now: 30 * DAY, files })
    for (const [path, text] of Object.entries(files)) expect(seen.files.get(path)).toBe(text)
  })

  test("a session start empties only excess safety copies: the mod's other files, and a folder named as a copy, stay", async ($, on) => {
    const reading = `${FOLDER}/context-session-0.json`
    const nested = `${FOLDER}/last-notes.md/notes.txt`
    const files = { [RECORD]: '{"at":0}\n', [reading]: '{"sessionId":"session-0"}\n', [nested]: 'notes\n' }
    const copies = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`${FOLDER}/last-new-${i}.md`, OLD_TEXT]))
    const mtimes = Object.fromEntries(Object.keys(copies).map(path => [path, DAY]))
    const seen = await session($, on, { files: { ...files, ...copies }, mtimes })
    for (const [path, text] of Object.entries(files)) expect(seen.files.get(path)).toBe(text)
    expect(seen.logs.filter(line => line.startsWith('could not empty'))).toEqual([])
  })

  test('an excess safety copy that cannot be emptied is named in the transcript once, and the session still starts', async ($, on) => {
    const newer = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`${FOLDER}/last-new-${i}.md`, OLD_TEXT]))
    const mtimes = Object.fromEntries(Object.keys(newer).map(path => [path, DAY]))
    const seen = await session($, on, { readOnly: true, files: { [OLD]: OLD_TEXT, ...newer }, mtimes })
    expect(seen.files.get(OLD)).toBe(OLD_TEXT)
    const said = seen.logs.filter(line => line.startsWith('could not empty'))
    expect(said).toHaveLength(1)
    expect(said[0]).toContain(FOLDER)
    await begin($)
    expect(String((await arm($)).result)).toContain('Armed.')
  })

  test('a session start in a project whose folder could not be made lists nothing, and says nothing of the copies', async ($, on) => {
    const seen = await session($, on, { now: 8 * DAY, readOnly: true })
    expect(seen.logs.filter(line => line.startsWith('could not empty'))).toEqual([])
  })

  test('an empty safety copy is not counted or written again', async ($, on) => {
    const seen = await session($, on, { now: 8 * DAY, readOnly: true, files: { [OLD]: '' } })
    expect(seen.files.get(OLD)).toBe('')
    expect(seen.logs.filter(line => line.startsWith('could not empty'))).toEqual([])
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
