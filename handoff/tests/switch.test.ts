import { describe, expect, test } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import type { Seen, Options } from './harness'
import {
  OWN, HINT, HEADER, TELL, ROOT, FOLDER, SETTING, SESSION_ID, LAST, FOLDER_IGNORE, SHARED_IGNORE, settingText, session, arm,
  begin, end, attempt, HOLD, OPERATOR, command, typed, prompt, switchLine, settle, retries, drain
} from './harness'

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
    expect((await command($, '')).text).toBe('Auto-handoff is OFF: Claude hands off only when you type /handoff.')
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test('only the operator can flip it: other origins are refused', async ($, on) => {
    await session($, on)
    for (const origin of [{ kind: 'plugin', name: 'other' }, { kind: 'scheduled-trigger' }, { kind: 'sdk' }] as PromptOrigin[]) {
      expect((await command($, 'off', origin)).text).toContain('Refused')
    }
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam.')
    expect((await command($, 'off', { kind: 'bridge' })).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
  })

  test('a slack ping from the owner counts as the operator', async ($, on) => {
    await session($, on)
    expect((await command($, 'off', { kind: 'slack-ping' } as PromptOrigin)).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
  })

  test('an unknown argument shows usage and changes nothing', async ($, on) => {
    await session($, on)
    expect((await command($, 'maybe')).text).toContain('Usage: /auto-handoff on|off|status')
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam.')
  })

  test('status shows a pending handoff', async ($, on) => {
    await session($, on)
    await begin($)
    await arm($)
    expect((await command($, 'status')).text).toBe(
      'Auto-handoff is ON: Claude may hand off on its own at a clean seam. A handoff is armed (Claude started it); it runs when this turn ends.',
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
    seen.files.set(SETTING, settingText(false))
    await end($, turnId)
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes("cancelled Claude's own handoff"))).toBe(true)
  })
})

describe('what the switch says', () => {
  test('each state is spelled out, so off never reads as the plugin being off', async ($, on) => {
    await session($, on)
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam.')
    expect((await command($, 'off')).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
    expect((await command($, 'status')).text).toBe('Auto-handoff is OFF: Claude hands off only when you type /handoff.')
    expect((await command($, 'on')).text).toBe(
      'Auto-handoff is now ON for this project: Claude may hand off on its own at a clean seam.',
    )
  })
})

// the status line's dot reads the switch from a file the mod writes,
// and shows only for a session whose mod wrote its context file.
describe('the switch file for the status line', () => {
  const SWITCH = `${FOLDER}/switch.json`
  const BACKUP = `setting:${ROOT}`
  const READING = `${FOLDER}/context-${SESSION_ID}.json`

  function shown(seen: Seen): unknown {
    const text = seen.files.get(SWITCH)
    return text === undefined ? undefined : JSON.parse(text)
  }

  test('a project with no setting is on, and the file says so at the first read', async ($, on) => {
    const seen = await session($, on)
    await switchLine($)
    expect(seen.files.get(SWITCH)).toBe(settingText(true))
  })

  test('the setting file decides it, and a flip in another session shows at the next read', async ($, on) => {
    const seen = await session($, on, { off: true })
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
    seen.files.set(SETTING, settingText(true))
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: true })
  })

  test('with no setting file, the backup of the last flip decides it', async ($, on) => {
    const seen = await session($, on, { store: { [BACKUP]: { enabled: false } } })
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: false })
  })

  test('a setting file that does not read is on, and so is the file', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: 'not a setting' }, store: { [BACKUP]: { enabled: false } } })
    await switchLine($)
    expect(shown(seen)).toEqual({ enabled: true })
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
    const seen = await session($, on, { readOnly: true, off: true })
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    await switchLine($)
    expect(seen.logs.filter(text => text.startsWith('could not write the switch for the status line'))).toHaveLength(1)
  })

  test('after /clear a failed write is logged again', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    await switchLine($)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await switchLine($)
    expect(seen.logs.filter(text => text.startsWith('could not write the switch for the status line'))).toHaveLength(2)
  })

  test('a session with no person at the prompt writes neither file', async ($, on) => {
    const seen = await session($, on, { isInteractive: false })
    await switchLine($)
    await command($, 'off')
    expect(seen.files.has(SWITCH)).toBe(false)
    expect(seen.files.has(READING)).toBe(false)
  })
})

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

describe('the project setting', () => {
  test('a project with no setting is on', async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam.')
    expect(seen.files.has(SETTING)).toBe(false)
  })

  test("a flip is saved in the mod's own folder, which ignores itself in git", async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'off')).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
    expect(seen.files.get(SETTING)).toBe(settingText(false))
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
  })

  test("the folder's own ignore file is left alone", async ($, on) => {
    const seen = await session($, on, { files: { [FOLDER_IGNORE]: 'kept as is\n' } })
    await command($, 'off')
    expect(seen.files.get(FOLDER_IGNORE)).toBe('kept as is\n')
  })

  test("the shared state folder's ignore file is never written", async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    await command($, 'off')
    expect(seen.files.has(LAST)).toBe(true)
    expect(seen.files.has(SETTING)).toBe(true)
    expect(seen.files.has(SHARED_IGNORE)).toBe(false)
  })

  test('a damaged setting counts as on, and the transcript says so once a session', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: 'not a setting' } })
    expect((await command($, 'status')).text).toContain('could not be read; it counts as on')
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    expect(seen.logs.filter(line => line.includes('could not be read'))).toHaveLength(1)
  })

  test('a setting that cannot be saved is reported, and nothing changes', async ($, on) => {
    await session($, on, { readOnly: true })
    expect((await command($, 'off')).text).toContain('Could not save the setting')
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam.')
  })
})

describe('the project root and the backup of the setting', () => {
  // claude code's own worktrees live inside the main checkout.
  const WORKTREE = `${ROOT}/.claude/worktrees/feature`
  const SUBFOLDER = `${ROOT}/packages/app`
  const BACKUP = `setting:${ROOT}`
  const DAMAGED = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam. The setting in .claude/state/auto-handoff/setting.json could not be read; it counts as on.'

  function filesUnder(seen: Seen, folder: string): string[] {
    return [...seen.files.keys()].filter(path => path.startsWith(`${folder}/`))
  }

  test("a session in a worktree reads and writes the main checkout's setting", async ($, on) => {
    const seen = await session($, on, { worktree: WORKTREE, off: true })
    expect((await command($, 'status')).text).toBe('Auto-handoff is OFF: Claude hands off only when you type /handoff.')
    await command($, 'on')
    expect(seen.files.get(SETTING)).toBe(settingText(true))
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
    expect(filesUnder(seen, WORKTREE)).toEqual([])
  })

  test('a session in a subfolder keeps the setting and its safety copy at the repository root', async ($, on) => {
    const seen = await session($, on, { worktree: SUBFOLDER })
    await command($, 'on')
    await begin($)
    await arm($)
    expect(seen.files.get(SETTING)).toBe(settingText(true))
    expect(seen.files.has(LAST)).toBe(true)
    expect(filesUnder(seen, SUBFOLDER)).toEqual([])
  })

  test("with no repository, the session's own folder is the project", async ($, on) => {
    const seen = await session($, on, { isNoRepo: true, worktree: '/projects/notes' })
    await command($, 'off')
    expect(seen.files.get('/projects/notes/.claude/state/auto-handoff/setting.json')).toBe(settingText(false))
    expect(seen.store.get('setting:/projects/notes')).toEqual({ enabled: false })
    expect((await command($, 'status')).text).toBe('Auto-handoff is OFF: Claude hands off only when you type /handoff.')
  })

  test("each flip is also kept in the plugin's store, under the repository root", async ($, on) => {
    const seen = await session($, on)
    await command($, 'off')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: false })
    await command($, 'on')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
  })

  test("an off survives the setting file's deletion, and status says the backup decides", async ($, on) => {
    const seen = await session($, on)
    await command($, 'off')
    // a cleanup command deletes the mod's folder, which git ignores.
    for (const path of filesUnder(seen, FOLDER)) seen.files.delete(path)
    expect((await command($, 'status')).text).toBe(
      'Auto-handoff is OFF: Claude hands off only when you type /handoff. The setting file .claude/state/auto-handoff/setting.json is missing; the backup of the last flip decides.',
    )
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test('a stored flip for another project does not apply', async ($, on) => {
    // one store serves every project; the session's folder then names
    // another one, as a session there would.
    const options: Options = { isNoRepo: true, worktree: '/projects/notes' }
    const seen = await session($, on, options)
    await command($, 'off')
    expect(seen.store.get('setting:/projects/notes')).toEqual({ enabled: false })
    options.worktree = '/projects/sketches'
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam.')
  })

  test('a setting file that does not read counts as on, whatever the backup says', async ($, on) => {
    await session($, on, { files: { [SETTING]: 'not a setting' }, store: { [BACKUP]: { enabled: false } } })
    expect((await command($, 'status')).text).toBe(DAMAGED)
  })

  test('a failed write says the setting may not have changed, and where to look', async ($, on) => {
    await session($, on, { readOnly: true })
    // the reason between the two is the kit's own error text.
    expect((await command($, 'off')).text).toMatch(
      /^Could not save the setting in \.claude\/state\/auto-handoff\/setting\.json: .+\. It may not have changed; \/auto-handoff status shows the state\.$/,
    )
  })

  test('a setting with a value of the wrong kind counts as damaged, so on', async ($, on) => {
    const seen = await session($, on)
    for (const text of [
      '{"enabled": "no"}',
      '{"flippedAt": 5}',
      'null',
      '[]',
      'false',
    ]) {
      seen.files.set(SETTING, `${text}\n`)
      expect((await command($, 'status')).text).toBe(DAMAGED)
    }
  })
})

describe("the setting under the plugin's old name", () => {
  // where the plugin kept the setting when its name was self-handoff.
  const OLD = `${ROOT}/.claude/state/self-handoff/setting.json`
  const BACKUP = `setting:${ROOT}`
  const OFF = 'Auto-handoff is OFF: Claude hands off only when you type /handoff.'
  const ON = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam.'

  function carried(seen: Seen): string[] {
    return seen.logs.filter(line => line.includes('carried over'))
  }

  test('an old off carries over once: saved under the new name, backed up, and logged', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: settingText(false) } })
    expect((await command($, 'status')).text).toBe(OFF)
    expect(seen.files.get(SETTING)).toBe(settingText(false))
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: false })
    expect(carried(seen)).toEqual([
      'the auto-handoff setting carried over from .claude/state/self-handoff/setting.json to .claude/state/auto-handoff/setting.json: off.',
    ])
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    expect(carried(seen)).toHaveLength(1)
  })

  test('an old on carries over too', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: settingText(true) } })
    expect((await command($, 'status')).text).toBe(ON)
    expect(seen.files.get(SETTING)).toBe(settingText(true))
    expect(carried(seen)).toEqual([
      'the auto-handoff setting carried over from .claude/state/self-handoff/setting.json to .claude/state/auto-handoff/setting.json: on.',
    ])
  })

  test('a flip under the new name wins, and the old setting is never read', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: settingText(false) } })
    await command($, 'on')
    expect((await command($, 'status')).text).toBe(ON)
    expect(seen.files.get(OLD)).toBe(settingText(false))
    expect(carried(seen)).toEqual([])
  })

  test('with no file under the new name, its backup wins over the old setting', async ($, on) => {
    const seen = await session($, on, {
      files: { [OLD]: settingText(false) },
      store: { [BACKUP]: { enabled: true } },
    })
    expect((await command($, 'status')).text).toBe(
      `${ON} The setting file .claude/state/auto-handoff/setting.json is missing; the backup of the last flip decides.`,
    )
    expect(seen.files.has(SETTING)).toBe(false)
    expect(carried(seen)).toEqual([])
  })

  test('an old setting that does not read carries nothing over, and the project is on', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: 'not a setting' } })
    expect((await command($, 'status')).text).toBe(ON)
    expect(seen.files.has(SETTING)).toBe(false)
    expect(seen.store.has(BACKUP)).toBe(false)
    expect(seen.logs).toEqual([])
  })

  test('an old file that reads, but not as a setting, carries nothing over either', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: '{"enabled":"yes"}\n' } })
    expect((await command($, 'status')).text).toBe(ON)
    expect(seen.files.has(SETTING)).toBe(false)
    expect(seen.store.has(BACKUP)).toBe(false)
    expect(seen.logs).toEqual([])
  })

  test('an old setting that cannot be saved under the new name still counts, and the transcript says so once', async ($, on) => {
    const seen = await session($, on, { readOnly: true, files: { [OLD]: settingText(false) } })
    expect((await command($, 'status')).text).toBe(OFF)
    expect((await command($, 'status')).text).toBe(OFF)
    expect(seen.files.has(SETTING)).toBe(false)
    const failed = seen.logs.filter(line => line.startsWith('could not carry the auto-handoff setting over'))
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatch(
      /^could not carry the auto-handoff setting over from \.claude\/state\/self-handoff\/setting\.json: .+\. It counts for now\.$/,
    )
    expect(carried(seen)).toEqual([])
  })

  test("the session's end lets a new session say again that the carry-over failed", async ($, on) => {
    const seen = await session($, on, { readOnly: true, files: { [OLD]: settingText(false) } })
    await command($, 'status')
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await command($, 'status')
    expect(seen.logs.filter(line => line.startsWith('could not carry the auto-handoff setting over'))).toHaveLength(2)
  })
})
