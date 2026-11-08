import { describe, expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import type { Seen } from './harness'
import { OWN, TELL, ROOT, FOLDER, SETTING, SESSION_ID, settingText, offElsewhere, session, arm, begin, end, command, typed, prompt, switchLine, AUTO_TARGET, IDLE_ON, IDLE_UNDER_OFF, NOT_OPERATOR } from './harness'

// each write of the setting file goes in the transcript. a test plugin's
// hooks run apart from this file, so it spells its path out.
const SETTING_WRITES: Plugin = {
  name: 'setting-writes',
  tier: 'prepend',
  register(on) {
    on('fs.write', async ($, e, next) => {
      if (e.path === '/home/demo/.claude/auto-handoff/projects/demo/setting.json') await $.ui.log(`setting written: ${e.text.trim()}`)
      return next(e)
    })
  },
}
describe('auto-handoff on and off', () => {
  test('it is on by default: claude may arm, and the prompt line says ON', async ($, on) => {
    await session($, on)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    expect(await switchLine($)).toContain('Auto-handoff is ON')
  })

  test('off blocks a handoff claude starts, and the deny says what to do instead', async ($, on) => {
    const seen = await session($, on)
    const flipped = await command($, 'off')
    expect(flipped.text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
    expect(flipped.context?.[0]).toContain('turned auto-handoff OFF')
    const turnId = await begin($)
    expect((await arm($)).deny).toBe(
      'Auto-handoff is off, and the operator did not type /handoff for this turn, so you cannot hand off. ' +
        `Keep working; once the context reaches 65% of the window, ${TELL}.`,
    )
    await end($, turnId)
    expect(seen.compacts).toEqual([])
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
  })

  test('the setting persists in the project', async ($, on) => {
    await session($, on, { off: true })
    expect((await command($, '')).text).toBe('Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF + ' ' + AUTO_TARGET)
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test('only the operator can flip it: other origins are refused', async ($, on) => {
    await session($, on)
    for (const origin of NOT_OPERATOR) {
      expect((await command($, 'off', origin)).text).toContain('Refused')
    }
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET)
    expect((await command($, 'off', { kind: 'bridge' })).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
  })

  test('a slack ping from the owner counts as the operator', async ($, on) => {
    await session($, on)
    expect((await command($, 'off', { kind: 'slack-ping' } as PromptOrigin)).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
  })

  test('an unknown argument shows usage and changes nothing', async ($, on) => {
    await session($, on)
    expect((await command($, 'maybe')).text).toContain('Usage: /auto-handoff on|off|status')
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET)
  })

  test('status shows a pending handoff', async ($, on) => {
    await session($, on)
    await begin($)
    await arm($)
    expect((await command($, 'status')).text).toBe(
      'Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET + ' A handoff is armed (Claude started it); it runs when this turn ends.',
    )
  })

  test("off cancels a handoff claude armed, but not the operator's", async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    const flipped = await command($, 'off')
    expect(flipped.text).toContain("Claude's pending handoff is cancelled")
    expect(flipped.context?.[0]).toContain('keep working')
    await end($, first)
    expect(seen.compacts).toEqual([])

    await typed($)
    const second = await begin($)
    await arm($)
    expect((await command($, 'off')).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
    await end($, second)
    expect(seen.compacts).toEqual([OWN])
  })

  test("auto-handoff found off at the turn end cancels claude's handoff", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    // another session of the project turns it off; this one's command never runs.
    offElsewhere(seen)
    await end($, turnId)
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes("cancelled Claude's own handoff"))).toBe(true)
  })
})

describe('what the switch says', () => {
  test('each state is spelled out, so off never reads as the plugin being off', async ($, on) => {
    await session($, on)
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET)
    expect((await command($, 'off')).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
    expect((await command($, 'status')).text).toBe('Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF + ' ' + AUTO_TARGET)
    expect((await command($, 'on')).text).toBe(
      'Auto-handoff is now ON for this project: Claude may hand off on its own at a clean seam.',
    )
  })
})

// the status line's dot reads the switch from the setting file the mod
// writes, and shows only for a session whose mod wrote its context file.
describe('the setting file for the status line', () => {
  const BACKUP = `setting:${ROOT}`
  const READING = `${FOLDER}/context-${SESSION_ID}.json`

  function shown(seen: Seen): unknown {
    const text = seen.files.get(SETTING)
    return text === undefined ? undefined : JSON.parse(text)
  }

  test('a project with no setting is on, and the file says so at the first read', async ($, on) => {
    const seen = await session($, on)
    await switchLine($)
    expect(seen.files.get(SETTING)).toBe(settingText(true))
  })

  test('the setting decides it, and a flip in another session shows at the next read', async ($, on) => {
    const seen = await session($, on, { off: true })
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
    // another session's flip, saved in the plugin's store: the file follows.
    seen.store.set(BACKUP, { enabled: true })
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: true })
  })

  test('with no setting file, the backup of the last flip decides it', async ($, on) => {
    const seen = await session($, on, { store: { [BACKUP]: { enabled: false } } })
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
  })

  test('a setting file that does not read leaves the switch to the backup, and is written again', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: 'not a setting' }, store: { [BACKUP]: { enabled: false } } })
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
  })

  // each read of the setting keeps the file right, and writes it only when
  // it says something else, or is gone: the prompt path does no write for
  // a setting that has not changed.
  test('a read writes it only when it would change: a flip elsewhere, or a deleted file, shows at the next read', { plugins: [SETTING_WRITES] }, async ($, on) => {
    const seen = await session($, on)
    const writes = () => seen.logs.filter(line => line.startsWith('setting written: '))
    for (let i = 0; i < 3; i++) await switchLine($)
    await command($, 'status')
    expect(writes()).toEqual(['setting written: {"enabled":true}'])
    // another session flips it, in the store: this one writes the file.
    seen.store.set(BACKUP, { enabled: false })
    await switchLine($)
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
    expect(writes()).toHaveLength(2)
    // a cleanup command deletes the file.
    seen.files.delete(SETTING)
    await switchLine($)
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
    expect(writes()).toHaveLength(3)
    // a file that does not read as the setting's is written over.
    seen.files.set(SETTING, 'not a setting')
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
    expect(writes()).toHaveLength(4)
  })

  test("the operator's flip writes it at once", async ($, on) => {
    const seen = await session($, on)
    await command($, 'off')
    expect(shown(seen)).toEqual({ enabled: false })
    await command($, 'on')
    expect(shown(seen)).toEqual({ enabled: true })
  })

  test('a session in a worktree writes it in the main checkout', async ($, on) => {
    const seen = await session($, on, { worktree: `${ROOT}/.claude/worktrees/feature`, off: true })
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
  })

  test('the session start writes the context file, with no figures yet', async ($, on) => {
    const seen = await session($, on)
    expect(JSON.parse(seen.files.get(READING) ?? 'null')).toMatchObject({ sessionId: SESSION_ID, tokens: null, window: null, percent: null })
  })

  test('a failed write is logged once a session, and the read goes on', async ($, on) => {
    const seen = await session($, on, { readOnly: true, store: { [BACKUP]: { enabled: false } } })
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    await switchLine($)
    expect(seen.logs.filter(text => text.startsWith('could not write the setting file for status lines'))).toHaveLength(1)
  })

  test('after /clear a failed write is logged again', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    await switchLine($)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await switchLine($)
    expect(seen.logs.filter(text => text.startsWith('could not write the setting file for status lines'))).toHaveLength(2)
  })

  test('a session with no person at the prompt writes neither file', async ($, on) => {
    const seen = await session($, on, { isInteractive: false })
    await switchLine($)
    await command($, 'off')
    expect(seen.files.has(SETTING)).toBe(false)
    expect(seen.files.has(READING)).toBe(false)
  })
})
