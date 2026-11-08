// the project setting: the plugin's store decides, the setting file in the
// mod's folder only mirrors it for status lines, the operator's default
// applies where a project has no setting, and the setting under the
// plugin's old name is not read.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { Seen, Options } from './harness'
import { ROOT, DATA, FOLDER, SETTING, LAST, SESSION_ID, REPO_DOWN, REPO_FOLLOWS_ROOT, settingText, session, arm, begin, end, command, switchLine, AUTO_TARGET, IDLE_ON, IDLE_UNDER_OFF, NOT_OPERATOR } from './harness'
import { handOff } from './calibrate-shared'

// a repository lookup that names another root while /projects/demo/MOVED is
// there.
const REPO_MOVED: Plugin = {
  name: 'repo-moved',
  tier: 'prepend',
  register(on) {
    on('session.repo', async ($, e, next) =>
      (await $.fs.exists('/projects/demo/MOVED')) ? { value: { root: '/projects/other', remote: null, internal: false, name: null } } : next(e),
    )
  },
}

// a repository lookup that spells the root with é as one code point, for a
// session in the same folder spelled with e and a combining accent: the file
// system on macOS opens the two spellings alike. a hook runs on its own, so
// it spells the root itself.
const COMPOSED = '/projects/café'
const DECOMPOSED = '/projects/cafe\u{301}'
const REPO_COMPOSED: Plugin = {
  name: 'repo-composed',
  tier: 'prepend',
  register(on) {
    on('session.repo', () => ({ value: { root: '/projects/café', remote: null, internal: false, name: null } }))
  },
}

// an in-session /resume, as the engine raises it: no session.start, the
// classic SessionStart hooks with the session it returns to.
function resume($: Engine, cwd: string) {
  return $.classic.SessionStart({ source: 'resume', session_id: SESSION_ID, transcript_path: '', cwd } as Parameters<Engine['classic']['SessionStart']>[0])
}

// a store that cannot read the backup of the project's setting. a test
// plugin's hooks run apart from this file, so it spells its key out.
const NO_BACKUP_READS: Plugin = {
  name: 'no-backup-reads',
  tier: 'prepend',
  register(on) {
    on('store.get', async (_$, e, next) => (e.key === 'setting:/projects/demo' ? { deny: 'store unreadable' } : next(e)))
  },
}

// a store that cannot read the project's setting, nor the operator's
// default: a real store that fails, fails for every key at once.
const NO_STORE_READS: Plugin = {
  name: 'no-store-reads',
  tier: 'prepend',
  register(on) {
    on('store.get', async (_$, e, next) => (e.key === 'setting:/projects/demo' || e.key === 'default-setting' ? { deny: 'store unreadable' } : next(e)))
  },
}

// a store that cannot keep the project's setting, or the operator's default.
const NO_BACKUP_WRITES: Plugin = {
  name: 'no-backup-writes',
  tier: 'prepend',
  register(on) {
    on('store.set', async (_$, e, next) => (e.key === 'setting:/projects/demo' || e.key === 'default-setting' ? { deny: 'store read-only' } : next(e)))
  },
}

// the answer to a change the plugin's store could not keep.
const NOT_SAVED = /^Could not save the setting in the plugin's store: .+\. It has not changed; \/auto-handoff status shows the state\.$/
// what an answer adds when the setting file could not be written; the
// reason in the brackets is the test engine's own error text.
const UNWRITTEN = / The setting file for status lines could not be written \(.+\); the plugin's store holds the setting\.$/
const ON_STATUS = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET
const OFF_STATUS = 'Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF + ' ' + AUTO_TARGET

function shown(seen: Seen): unknown {
  const text = seen.files.get(SETTING)
  return text === undefined ? undefined : JSON.parse(text)
}

describe('the project setting', () => {
  test('a project with no setting is on, and its setting file says so', async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(seen.store.has(`setting:${ROOT}`)).toBe(false)
    expect(seen.files.get(SETTING)).toBe(settingText(true))
  })

  test("a flip is saved in the plugin's store, and shown in the setting file at once", async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'off')).text).toBe('Auto-handoff is now OFF for this project: Claude hands off only when you type /handoff.')
    expect(seen.store.get(`setting:${ROOT}`)).toEqual({ enabled: false })
    expect(seen.files.get(SETTING)).toBe(settingText(false))
  })

  // the plugin's store holds the setting, and is written first: a folder
  // that cannot be written loses only the setting file.
  test("a setting the mod's folder cannot hold is kept in the plugin's store, and the answer says so", async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    const flipped = await command($, 'off')
    expect(flipped.text).toMatch(/^Auto-handoff is now OFF for this project: /)
    expect(flipped.text).toMatch(UNWRITTEN)
    expect((await command($, 'status')).text).toMatch(/^Auto-handoff is OFF/)
    expect(seen.store.get('setting:/projects/demo')).toEqual({ enabled: false })
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    expect(seen.files.has(SETTING)).toBe(false)
  })

  // a value of the wrong kind in the store, from an older version or a hand
  // edit of the store file, is no setting: the plugin's default decides.
  test('a stored setting whose switch is not true or false counts as none: the project is on', async ($, on) => {
    const seen = await session($, on)
    for (const enabled of [0, null, '', 'no']) {
      seen.store.set(`setting:${ROOT}`, { enabled })
      expect((await command($, 'status')).text).toBe(ON_STATUS)
      expect(shown(seen)).toEqual({ enabled: true })
    }
  })

  test("a setting the plugin's store cannot keep is reported, and nothing changes", { plugins: [NO_BACKUP_WRITES] }, async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'off')).text).toMatch(NOT_SAVED)
    expect((await command($, 'idle off')).text).toMatch(NOT_SAVED)
    expect((await command($, 'context-target 300K')).text).toMatch(NOT_SAVED)
    expect((await command($, 'default off')).text).toMatch(
      /^Could not save the default in the plugin's store: .+\. It has not changed; \/auto-handoff default shows it\.$/,
    )
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(seen.files.get(SETTING)).toBe(settingText(true))
  })
})

describe('the project root and the backup of the setting', () => {
  // claude code's own worktrees live inside the main checkout.
  const WORKTREE = `${ROOT}/.claude/worktrees/feature`
  const SUBFOLDER = `${ROOT}/packages/app`
  const BACKUP = `setting:${ROOT}`

  function filesUnder(seen: Seen, folder: string): string[] {
    return [...seen.files.keys()].filter(path => path.startsWith(`${folder}/`))
  }

  test("a session in a worktree reads and writes the main checkout's setting", async ($, on) => {
    const seen = await session($, on, { worktree: WORKTREE, off: true })
    expect((await command($, 'status')).text).toBe(OFF_STATUS)
    await command($, 'on')
    expect(seen.files.get(SETTING)).toBe(settingText(true))
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
    expect(filesUnder(seen, WORKTREE)).toEqual([])
  })

  test('a session in a subfolder keeps the setting and its safety copy as the repository root\'s', async ($, on) => {
    const seen = await session($, on, { worktree: SUBFOLDER })
    await command($, 'on')
    await begin($)
    await arm($)
    expect(seen.files.get(SETTING)).toBe(settingText(true))
    expect(seen.files.has(LAST)).toBe(true)
    expect(filesUnder(seen, SUBFOLDER)).toEqual([])
  })

  // the project root is read at the session's start and kept: a lookup
  // that fails later (git busy, a lock) does not move the setting to the
  // session's own folder, which here has none, so reads as on.
  test("a repository lookup that fails later keeps the session's project", { plugins: [REPO_DOWN] }, async ($, on) => {
    const seen = await session($, on, { worktree: WORKTREE, off: true })
    seen.files.set(`${ROOT}/REPO_DOWN`, '')
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
  })

  // a resume reads the root again; a lookup that fails there keeps the one
  // the session had.
  test("a repository lookup that fails at a resume keeps the session's project", { plugins: [REPO_DOWN] }, async ($, on) => {
    const seen = await session($, on, { worktree: WORKTREE, off: true })
    seen.files.set(`${ROOT}/REPO_DOWN`, '')
    await resume($, WORKTREE)
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
  })

  test('the project root is read once for the session, and again at a resume', { plugins: [REPO_MOVED] }, async ($, on) => {
    const seen = await session($, on, { off: true, files: { '/projects/other/README.md': 'x\n' } })
    seen.files.set(`${ROOT}/MOVED`, '')
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    await resume($, ROOT)
    expect(await switchLine($)).toContain('Auto-handoff is ON')
  })

  // a /cd moves the session's folder, with no clear or resume: the root is
  // read again, so the operator's flip lands on the project it was typed in.
  test("the project root is read again when the session's folder moves: a flip there flips that project", { plugins: [REPO_FOLLOWS_ROOT] }, async ($, on) => {
    const options: Options = { files: { '/projects/other/README.md': 'x\n' } }
    const seen = await session($, on, options)
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    options.worktree = '/projects/other'
    await command($, 'off')
    expect(seen.store.get('setting:/projects/other')).toEqual({ enabled: false })
    expect(seen.store.has(BACKUP)).toBe(false)
    expect(seen.files.get(`${DATA}/projects/other/setting.json`)).toBe(settingText(false))
  })

  // a lookup that fails after the move: the session's new folder serves
  // that call, and nothing is kept, so the next call asks again.
  test("a repository lookup that fails after the session's folder moves: the new folder serves, and the next call asks again", { plugins: [REPO_DOWN] }, async ($, on) => {
    const options: Options = { worktree: WORKTREE, off: true }
    const seen = await session($, on, options)
    seen.files.set(`${ROOT}/REPO_DOWN`, '')
    options.worktree = '/projects/notes'
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    seen.files.delete(`${ROOT}/REPO_DOWN`)
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
  })

  // a root that is neither the session's folder nor a folder above it (a
  // working copy's git metadata can name one) is said once a session: the
  // setting and the files go with it.
  test("a project root outside the session's folder is named in the transcript once a session", { plugins: [REPO_MOVED] }, async ($, on) => {
    const seen = await session($, on, { files: { [`${ROOT}/MOVED`]: '', '/projects/other/README.md': 'x\n' } })
    await switchLine($)
    await command($, 'status')
    await resume($, ROOT)
    await switchLine($)
    expect(seen.logs.filter(line => line.includes('/projects/other') && !line.includes('auto-handoff/projects/other'))).toEqual([
      "auto-handoff keeps this project's setting and files as those of /projects/other, the repository root Claude Code names for the session, which is not the session's folder /projects/demo or a folder above it.",
    ])
  })

  test("a project root at or above the session's folder is not named", async ($, on) => {
    const seen = await session($, on, { worktree: WORKTREE })
    await switchLine($)
    await command($, 'status')
    expect(seen.logs.filter(line => line.startsWith("auto-handoff keeps this project's setting"))).toEqual([])
  })

  // the root and the session's folder differ only in how é is spelled: they
  // are one folder, so the root is not named (the fold's decomposed form).
  test("a project root that spells the session's folder in another Unicode form is not named", { plugins: [REPO_COMPOSED] }, async ($, on) => {
    const seen = await session($, on, { worktree: DECOMPOSED, files: { [`${COMPOSED}/README.md`]: 'x\n' } })
    await switchLine($)
    await command($, 'status')
    expect(seen.logs.filter(line => line.startsWith("auto-handoff keeps this project's setting"))).toEqual([])
  })

  test("with no repository, the session's own folder is the project", async ($, on) => {
    const seen = await session($, on, { isNoRepo: true, worktree: '/projects/notes' })
    await command($, 'off')
    expect(seen.files.get(`${DATA}/projects/notes/setting.json`)).toBe(settingText(false))
    expect(seen.store.get('setting:/projects/notes')).toEqual({ enabled: false })
    expect((await command($, 'status')).text).toBe(OFF_STATUS)
  })

  test("each flip is also kept in the plugin's store, under the repository root", async ($, on) => {
    const seen = await session($, on)
    await command($, 'off')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: false })
    await command($, 'on')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
  })

  test("an off survives the setting file's deletion, and the file is written again", async ($, on) => {
    const seen = await session($, on)
    await command($, 'off')
    // a cleanup command deletes the mod's folder.
    for (const path of filesUnder(seen, FOLDER)) seen.files.delete(path)
    expect((await command($, 'status')).text).toBe(OFF_STATUS)
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    expect(shown(seen)).toEqual({ enabled: false })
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
    expect((await command($, 'status')).text).toBe(ON_STATUS)
  })

  // the default path: a project that never flipped has no backup, so every
  // read asks the store for it.
  test('a backup that cannot be read counts as none: the project is on, and a handoff still crosses', { plugins: [NO_BACKUP_READS] }, async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    await handOff($, seen)
    expect(seen.compacts).toHaveLength(1)
    expect(seen.submits).toHaveLength(1)
  })

  // with no backup, the operator's default is read next; a store that
  // cannot read it either counts as having none.
  test("a store that cannot read the backup nor the operator's default counts as no setting: the project is on", { plugins: [NO_STORE_READS] }, async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    await handOff($, seen)
    expect(seen.compacts).toHaveLength(1)
  })

  // a file that does not read decides nothing: the backup decides, and the
  // next flip keeps the backup's target and idle handoff.
  test('a setting file that does not read leaves the decision to the backup', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: 'not a setting' }, store: { [BACKUP]: { enabled: false, target: 300_000, idle: false } } })
    const status = (await command($, 'status')).text ?? ''
    expect(status).toMatch(/^Auto-handoff is OFF/)
    expect(status).not.toContain('setting')
    await command($, 'on')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 300_000, idle: false })
    expect(shown(seen)).toEqual({ enabled: true, target: 300_000, idle: false })
  })

  test('a setting file that cannot be written: each answer says so, and that the store holds the setting', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    expect((await command($, 'off')).text).toMatch(/^Auto-handoff is now OFF for this project: Claude hands off only when you type \/handoff\./)
    expect((await command($, 'on')).text).toMatch(UNWRITTEN)
    expect((await command($, 'idle on')).text).toMatch(UNWRITTEN)
    expect((await command($, 'context-target 300K')).text).toMatch(UNWRITTEN)
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 300_000 })
  })

  // a folder that can be read but not written, holding a setting file that
  // says off: the file decides nothing, so the store's on holds.
  test('a setting file that says off and cannot be written over does not keep the switch off', async ($, on) => {
    const seen = await session($, on, { off: true, readOnly: true })
    const flipped = await command($, 'on')
    expect(flipped.text).toMatch(/^Auto-handoff is now ON for this project: Claude may hand off on its own at a clean seam\./)
    expect(flipped.context?.join(' ')).toContain('The operator turned auto-handoff ON for this project.')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
    expect((await command($, 'status')).text).toMatch(/^Auto-handoff is ON/)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    expect(seen.files.get(SETTING)).toBe(settingText(false))
  })

  test('a setting file that says idle off and cannot be written over does not keep the idle handoff off', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: '{"enabled":true,"idle":false}\n' }, readOnly: true })
    expect((await command($, 'idle on')).text).toMatch(/^Idle handoff is now ON for this project: /)
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
    expect((await command($, 'idle')).text).toMatch(/^Idle handoff is ON/)
  })

  // a setting file that another tool or a hand edit wrote: the operator's
  // last flip, in the plugin's store, decides, and the file is written back.
  test('a setting file that disagrees with the last flip does not turn the switch on', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: settingText(true) }, store: { [BACKUP]: { enabled: false } } })
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    expect((await command($, 'status')).text).toBe(OFF_STATUS)
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    expect(shown(seen)).toEqual({ enabled: false })
    expect(seen.logs.filter(line => line.includes('differs from'))).toEqual([])
  })

  test('a target or idle choice in the file is not taken into the backup, nor does it decide', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: '{"enabled":true,"target":100000,"idle":false}\n' }, store: { [BACKUP]: { enabled: false } } })
    expect((await command($, 'idle')).text).toMatch(/^Idle handoff is ON, but auto-handoff is OFF/)
    await command($, 'on')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
    expect(await switchLine($)).toContain('Around 400K tokens of context')
  })

  test("a file with no idle off does not turn the operator's idle off back on", async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: '{"enabled":true}\n' }, store: { [BACKUP]: { enabled: true, idle: false } } })
    expect((await command($, 'idle')).text).toMatch(/^Idle handoff is OFF/)
    await command($, 'off')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: false, idle: false })
    seen.files.set(SETTING, '{"enabled":true,"idle":true}\n')
    expect((await command($, 'idle')).text).toMatch(/^Idle handoff is OFF/)
  })

  // the switch a target or idle change saves is the store's: neither the
  // file's on nor its off is saved.
  test('a target or idle change keeps the switch the store holds, whatever the file says', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: settingText(true) }, store: { [BACKUP]: { enabled: false } } })
    await command($, 'idle off')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: false, idle: false })
    seen.store.set(BACKUP, { enabled: true })
    seen.files.set(SETTING, settingText(false))
    await command($, 'context-target 300K')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 300_000 })
    expect((await command($, 'status')).text).toMatch(/^Auto-handoff is ON/)
  })

  test("a file that agrees with the plugin's default is not named", async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: settingText(true) } })
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(seen.logs.filter(line => line.includes('differs from'))).toEqual([])
  })

  test('a target or idle change keeps the switch the last flip set, beside a file that does not read', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: 'not a setting' }, store: { [BACKUP]: { enabled: false } } })
    await command($, 'idle off')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: false, idle: false })
  })

  // claude can write the file with a shell command; the operator-only
  // switch holds anyway.
  test("a setting file written after the operator's off does not let claude hand off", async ($, on) => {
    const seen = await session($, on)
    await command($, 'off')
    const turnId = await begin($)
    seen.files.set(SETTING, settingText(true))
    expect((await arm($)).deny).toContain('Auto-handoff is off')
    await end($, turnId)
    expect(seen.compacts).toEqual([])
  })

  test("a folder that cannot be written does not stop the operator's target or idle handoff either", async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    const target = await command($, 'context-target 300K')
    expect(target.text).toMatch(/^Auto-handoff's context target for this project is now 300K tokens, /)
    expect(target.text).toMatch(UNWRITTEN)
    const idled = await command($, 'idle off')
    expect(idled.text).toMatch(/^Idle handoff is now OFF for this project: /)
    expect(idled.text).toMatch(UNWRITTEN)
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 300_000, idle: false })
    expect((await command($, 'idle')).text).toMatch(/^Idle handoff is OFF/)
    expect(await switchLine($)).toContain('Around 300K tokens of context')
  })

  test('a setting file of the wrong kind decides nothing, and is written again', async ($, on) => {
    const seen = await session($, on)
    for (const text of [
      '{"enabled": "no"}',
      '{"flippedAt": 5}',
      'null',
      '[]',
      'false',
    ]) {
      seen.files.set(SETTING, `${text}\n`)
      expect((await command($, 'status')).text).toBe(ON_STATUS)
      expect(shown(seen)).toEqual({ enabled: true })
    }
  })
})

describe("the setting under the plugin's old name", () => {
  // where the plugin kept the setting when its name was self-handoff, before
  // its first release. a repository can commit a file there too, so it is
  // never read: it would write the repository's values into the store.
  const OLD = `${ROOT}/.claude/state/self-handoff/setting.json`
  const BACKUP = `setting:${ROOT}`

  test('a setting under the old name is not adopted', async ($, on) => {
    const seen = await session($, on, { files: { [OLD]: '{"enabled":true,"target":100000,"idle":false}\n' } })
    await command($, 'status')
    expect(seen.store.has(BACKUP)).toBe(false)
    expect(shown(seen)).toEqual({ enabled: true })
    expect(await switchLine($)).toContain('Around 400K tokens of context')
  })
})

describe("the operator's default for a project with no setting", () => {
  const DEFAULT_OFF = 'The default is now OFF: in a project with no setting of its own, Claude hands off only when you type /handoff.'
  const DEFAULT_ON = 'The default is now ON: in a project with no setting of its own, Claude may hand off on its own at a clean seam.'
  const SHOWN_ON = 'The default is ON: in a project with no setting of its own, Claude may hand off on its own at a clean seam.'
  const BY_DEFAULT = ' This project has no setting of its own; your default (/auto-handoff default on|off) decides.'
  const ON = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON
  const OFF_BY_DEFAULT = 'Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF + BY_DEFAULT + ' ' + AUTO_TARGET

  test("the operator's own default applies where a project has no setting", async ($, on) => {
    const options: Options = { isNoRepo: true, worktree: '/projects/notes' }
    const seen = await session($, on, options)
    expect((await command($, 'default off')).text).toBe(DEFAULT_OFF)
    expect(seen.store.get('default-setting')).toEqual({ enabled: false })
    options.worktree = '/projects/sketches'
    expect((await command($, 'status')).text).toBe(OFF_BY_DEFAULT)
    for (const origin of NOT_OPERATOR) {
      expect((await command($, 'default on', origin)).text).toContain('Refused')
    }
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    expect(seen.files.get(`${DATA}/projects/sketches/setting.json`)).toBe(settingText(false))
    await begin($)
    expect((await arm($)).deny).toContain('Auto-handoff is off')
  })

  test('a default word other than on or off gets the usage, and the default stays', async ($, on) => {
    const seen = await session($, on, { isNoRepo: true, worktree: '/projects/notes' })
    expect((await command($, 'default maybe')).text).toMatch(/^Usage: /)
    expect(seen.store.get('default-setting')).toBeUndefined()
  })

  test("a project's own flip keeps deciding, whatever the default", async ($, on) => {
    await session($, on)
    await command($, 'on')
    expect((await command($, 'default off')).text).toBe(DEFAULT_OFF)
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
  })

  test('anyone may see the default, and the operator turns it back on', async ($, on) => {
    await session($, on)
    for (const origin of NOT_OPERATOR) {
      expect((await command($, 'default', origin)).text).toBe(SHOWN_ON)
    }
    expect((await command($, 'default maybe')).text).toContain('Usage: /auto-handoff on|off|status')
    await command($, 'default off')
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    expect((await command($, 'default on')).text).toBe(DEFAULT_ON)
    expect((await command($, 'status')).text).toBe(ON + BY_DEFAULT + ' ' + AUTO_TARGET)
  })

  // a setting file beside the default, where the project has no setting in
  // the store: the default decides, status says so, and the file follows.
  test('a setting file where the default decides: status says the default decides, and the file follows it', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: '{"enabled":true,"target":100000}\n' } })
    await command($, 'default off')
    expect((await command($, 'status')).text).toBe(OFF_BY_DEFAULT)
    expect(shown(seen)).toEqual({ enabled: false })
    expect(seen.logs.filter(line => line.includes('differs from'))).toEqual([])
  })

  test('a setting file that does not read leaves the decision to the default', async ($, on) => {
    const seen = await session($, on, { files: { [SETTING]: 'not a setting' } })
    await command($, 'default off')
    expect((await command($, 'status')).text).toBe(OFF_BY_DEFAULT)
    expect(shown(seen)).toEqual({ enabled: false })
  })
})
