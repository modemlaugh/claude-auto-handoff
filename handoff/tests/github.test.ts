// Old settings may still hold github. It has no effect on the prompt or
// commands, and saving a setting leaves it out.
import { describe, expect, test } from 'claude-code/testing'
import { ROOT, SETTING, session, command, switchLine } from './harness'
const BACKUP = `setting:${ROOT}`

function copy(setting: object): string {
  return `${JSON.stringify(setting)}\n`
}

describe('retired GitHub setting', () => {
  for (const enabled of [true, false]) {
    test(`the system prompt has no GitHub posting line with stored github true and enabled ${enabled}`, async ($, on) => {
      const legacy = { enabled, github: true }
      await session($, on, { store: { [BACKUP]: legacy }, files: { [SETTING]: copy(legacy) } })
      const line = await switchLine($)
      expect(line).toContain(enabled ? 'Auto-handoff is ON:' : 'Auto-handoff is OFF for this project:')
      expect(line).not.toContain('GitHub')
    })
  }

  test('old settings load their switch, target and idle choice, ignoring github differences', async ($, on) => {
    const setting = { enabled: false, target: 300_000, idle: false }
    await session($, on, {
      store: { [BACKUP]: { ...setting, github: true } },
      files: { [SETTING]: copy({ ...setting, github: false }) },
    })
    const status = (await command($, 'status')).text
    expect(status).toContain('Auto-handoff is OFF:')
    expect(status).toContain('Idle handoff is OFF:')
    expect(status).toContain('300K tokens, fixed')
    expect(status).not.toContain('could not be read')
    expect(status).not.toContain('differs from')
    expect(status).not.toContain('GitHub')
    expect(await switchLine($)).not.toContain('GitHub')
  })

  const changes = [
    { word: 'on', expected: { enabled: true, target: 300_000, idle: false } },
    { word: 'off', expected: { enabled: false, target: 300_000, idle: false } },
    { word: 'context-target 400K', expected: { enabled: false, target: 400_000, idle: false } },
    { word: 'context-target auto', expected: { enabled: false, idle: false } },
    { word: 'idle on', expected: { enabled: false, target: 300_000 } },
    { word: 'idle off', expected: { enabled: false, target: 300_000, idle: false } },
  ]
  for (const { word, expected } of changes) {
    test(`saving ${word} drops a stale github field from the store and file`, async ($, on) => {
      const legacy = { enabled: false, target: 300_000, idle: false, github: true }
      const seen = await session($, on, { store: { [BACKUP]: legacy }, files: { [SETTING]: copy(legacy) } })
      const result = await command($, word)
      expect(seen.store.get(BACKUP)).toEqual(expected)
      expect(seen.files.get(SETTING)).toBe(copy(expected))
      if (word === 'on' || word === 'off') {
        expect(result.context?.[0]).toContain(expected.enabled ? 'Auto-handoff is ON:' : 'Auto-handoff is OFF for this project:')
      }
      expect(result.text).not.toContain('GitHub')
      expect(result.context?.join('\n') ?? '').not.toContain('GitHub')
      expect(await switchLine($)).not.toContain('GitHub')
    })
  }

  test('github commands get the same usage as any unknown word and change nothing', async ($, on) => {
    const legacy = { enabled: true, github: true }
    const seen = await session($, on, { store: { [BACKUP]: legacy }, files: { [SETTING]: copy(legacy) } })
    const files = new Map(seen.files)
    const unknown = await command($, 'unknown-word on')
    expect(unknown.text).toMatch(/^Usage: \/auto-handoff on\|off\|status, /)
    expect(unknown.text).not.toContain('github')
    for (const word of ['github', 'github on', 'github off', 'github maybe']) {
      expect(await command($, word)).toEqual(unknown)
    }
    expect(seen.store.get(BACKUP)).toEqual(legacy)
    expect(seen.files).toEqual(files)
  })
})
