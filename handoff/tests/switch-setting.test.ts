// the project setting, its backup, and the setting under the plugin's old name.
import { describe, expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'
import type { Seen, Options } from './harness'
import { ROOT, FOLDER, SETTING, SESSION_ID, LAST, FOLDER_IGNORE, SHARED_IGNORE, settingText, session, arm, begin, end, command, switchLine, AUTO_TARGET, IDLE_ON, IDLE_UNDER_OFF } from './harness'
import { handOff } from './calibrate-shared'

// a store that cannot read the backup of the project's setting. a test
// plugin's hooks run apart from this file, so it spells its key out.
const NO_BACKUP_READS: Plugin = {
  name: 'no-backup-reads',
  tier: 'prepend',
  register(on) {
    on('store.get', async (_$, e, next) => (e.key === 'setting:/projects/demo' ? { deny: 'store unreadable' } : next(e)))
  },
}
describe('the project setting', () => {
  test('a project with no setting is on', async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET)
    expect(seen.files.has(SETTING)).toBe(false)
  })

  test("a flip is saved in the mod's own folder, which ignores itself in git", async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'off')).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
    expect(seen.files.get(SETTING)).toBe(settingText(false))
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
  })

  // a repository can commit the folder's ignore file with other content; the
  // safety copy, which holds both prompts, would then show to git add.
  test("the folder's own ignore file is made to ignore everything, whatever it held", async ($, on) => {
    const seen = await session($, on, { files: { [FOLDER_IGNORE]: '# ignores nothing\n' } })
    await command($, 'off')
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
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
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET)
  })
})

describe('the project root and the backup of the setting', () => {
  // claude code's own worktrees live inside the main checkout.
  const WORKTREE = `${ROOT}/.claude/worktrees/feature`
  const SUBFOLDER = `${ROOT}/packages/app`
  const BACKUP = `setting:${ROOT}`
  const DAMAGED = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' The setting in .claude/state/auto-handoff/setting.json could not be read; it counts as on. ' + AUTO_TARGET

  function filesUnder(seen: Seen, folder: string): string[] {
    return [...seen.files.keys()].filter(path => path.startsWith(`${folder}/`))
  }

  test("a session in a worktree reads and writes the main checkout's setting", async ($, on) => {
    const seen = await session($, on, { worktree: WORKTREE, off: true })
    expect((await command($, 'status')).text).toBe('Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF + ' ' + AUTO_TARGET)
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
    expect((await command($, 'status')).text).toBe('Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF + ' ' + AUTO_TARGET)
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
      'Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF + ' The setting file .claude/state/auto-handoff/setting.json is missing; the backup of the last flip decides. ' + AUTO_TARGET,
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
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET)
  })

  // the default path: a project that never flipped has no file, so every
  // read asks the store for the backup.
  test('a backup that cannot be read counts as none: the project is on, and a handoff still crosses', { plugins: [NO_BACKUP_READS] }, async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'status')).text).toBe('Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET)
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    await handOff($, seen)
    expect(seen.compacts).toHaveLength(1)
    expect(seen.submits).toHaveLength(1)
  })

  test('a setting file that does not read counts as on, whatever the backup says', async ($, on) => {
    await session($, on, { files: { [SETTING]: 'not a setting' }, store: { [BACKUP]: { enabled: false } } })
    expect((await command($, 'status')).text).toBe(DAMAGED)
  })

  test('a failed write says the setting may not have changed, and where to look', async ($, on) => {
    await session($, on, { readOnly: true })
    // the reason between the two is the test engine's own error text.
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
  const OFF = 'Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF + ' ' + AUTO_TARGET
  const ON = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON
  const ON_STATUS = `${ON} ${AUTO_TARGET}`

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
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(seen.files.get(SETTING)).toBe(settingText(true))
    expect(carried(seen)).toEqual([
      'the auto-handoff setting carried over from .claude/state/self-handoff/setting.json to .claude/state/auto-handoff/setting.json: on.',
    ])
  })

  test('a flip under the new name wins, and the old setting is never read', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: settingText(false) } })
    await command($, 'on')
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(seen.files.get(OLD)).toBe(settingText(false))
    expect(carried(seen)).toEqual([])
  })

  test('with no file under the new name, its backup wins over the old setting', async ($, on) => {
    const seen = await session($, on, {
      files: { [OLD]: settingText(false) },
      store: { [BACKUP]: { enabled: true } },
    })
    expect((await command($, 'status')).text).toBe(
      `${ON} The setting file .claude/state/auto-handoff/setting.json is missing; the backup of the last flip decides. ${AUTO_TARGET}`,
    )
    expect(seen.files.has(SETTING)).toBe(false)
    expect(carried(seen)).toEqual([])
  })

  test('an old setting that does not read carries nothing over, and the project is on', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: 'not a setting' } })
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(seen.files.has(SETTING)).toBe(false)
    expect(seen.store.has(BACKUP)).toBe(false)
    expect(seen.logs).toEqual([])
  })

  test('an old file that reads, but not as a setting, carries nothing over either', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: '{"enabled":"yes"}\n' } })
    expect((await command($, 'status')).text).toBe(ON_STATUS)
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
