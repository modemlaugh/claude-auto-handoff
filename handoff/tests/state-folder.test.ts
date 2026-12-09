// the plugin's files live in a folder of its own in Claude Code's
// configuration folder (CLAUDE_CONFIG_DIR where it is set, else ~/.claude),
// beneath the project root's full path: <config>/auto-handoff/<root>/. the
// plugin writes nothing in the project, and never reads or writes the
// .claude/state/auto-handoff/ folder a release before this one kept there.
// the setting file in the new folder is a plain mirror of the setting in
// force: never read to decide, written whenever it differs. the harness
// answers every file call from memory and $.env.get from the test's
// environment, so no test reaches a real configuration folder.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Options, Seen } from './harness'
import {
  ROOT, HOME, CONFIG, DATA, STATE, SESSION_ID, TRANSCRIPT, NEXT, AUTO_TARGET, IDLE_ON, SUBAGENT, OPERATOR, EARLIER, REPO_FOLLOWS_ROOT,
  session, arm, begin, end, command, prompt, switchLine, stop, use, settle, removeFolder, typed, turnEnd,
} from './harness'
import { start, armedClear, CLEARED } from './clear-shared'

const MIRROR = `${STATE}/setting.json`
// the ignore file at the top of the plugin's folder, and the text it holds.
const IGNORE = `${DATA}/.gitignore`
const IGNORE_ALL = '*\n'
const READING = `${STATE}/context-${SESSION_ID}.json`
const COPY = `${STATE}/last-${SESSION_ID}.md`
const MARK = `${STATE}/cleared-for-handoff.json`
const RECORD = `${STATE}/goal-path.jsonl`
// a configuration folder CLAUDE_CONFIG_DIR moves elsewhere.
const MOVED = '/config/claude'
const MOVED_DATA = `${MOVED}/auto-handoff`
const MOVED_STATE = `${MOVED_DATA}${ROOT}`
// the folder a release before this one kept in the project.
const OLD = `${ROOT}/.claude/state/auto-handoff`
const BACKUP = `setting:${ROOT}`
const OFF = `${JSON.stringify({ enabled: false })}\n`
const DAY = 86_400_000
const OLD_TEXT = '# Handoff prompts, armed at ...\n\n## Continuation prompt\n\nold work\n'
const ON_STATUS = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON + ' ' + AUTO_TARGET
// a setting the store keeps, a hand edit that differs from it in every
// field, and the status that setting gives.
const STORED = { enabled: true, target: 300_000 }
const PLANTED = { enabled: false, target: 500_000, idle: false }
const STORED_STATUS =
  'Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON +
  ' The context target is 300K tokens, fixed: auto calibration is off until /auto-handoff context-target auto.'

function text(value: unknown): string {
  return `${JSON.stringify(value)}\n`
}

// the operator's prompt starts a turn, and it ends; the session sits idle
// until Claude Code's idle compactor fires (at the last activity plus 0.9 of
// the hour its prompt cache lasts), and it dispatches its compaction: the
// main conversation, trigger auto, no instructions. the result says whether
// a hook held it back (skip).
async function idleCompaction($: Engine, seen: Seen) {
  await prompt($, OPERATOR, 'the work')
  await end($, await begin($, 'the work'))
  await seen.clock.advance(54 * 60_000)
  return $.session.compact({ trigger: 'auto', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
}

// the setting file as it reads, or its text when it does not read as JSON.
function mirror(seen: Seen, path = MIRROR): unknown {
  const held = seen.files.get(path)
  if (held === undefined) return undefined
  try {
    return JSON.parse(held)
  } catch {
    return held
  }
}

// a path with . and .. folded by its spelling, as the file system takes a
// path with no links in it.
function folded(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return `/${parts.join('/')}`
}

function isUnder(path: string, folder: string): boolean {
  const at = folded(path)
  return at === folder || at.startsWith(`${folder}/`)
}

// the files the session wrote: new ones, and ones the test gave whose
// content changed. the transcript `start` gives counts as given.
function written(seen: Seen, given: Record<string, string> = {}): string[] {
  const before: Record<string, string> = { [TRANSCRIPT]: '', ...given }
  return [...seen.files]
    .filter(([path, held]) => before[path] !== held)
    .map(([path]) => path)
    .sort()
}

// the files the test gave that are gone or changed.
function changed(seen: Seen, given: Record<string, string>): string[] {
  return Object.entries(given)
    .filter(([path, held]) => seen.files.get(path) !== held)
    .map(([path]) => path)
}

// each file call the mod makes, each command it runs, and each load around
// them (the store, the environment, the project root) goes in the transcript
// in order. a test plugin's hooks run apart from this file, so the lines are
// read back from the logs.
const CALLS: Plugin = {
  name: 'calls',
  tier: 'prepend',
  register(on) {
    on('store.get', async ($, e, next) => {
      await $.ui.log(`store.get ${e.key}`)
      return next(e)
    })
    on('store.set', async ($, e, next) => {
      await $.ui.log(`store.set ${e.key}`)
      return next(e)
    })
    on('env.get', async ($, e, next) => {
      await $.ui.log(`env.get ${e.name}`)
      return next(e)
    })
    on('session.root', async ($, e, next) => {
      await $.ui.log('session.root')
      return next(e)
    })
    on('session.repo', async ($, e, next) => {
      await $.ui.log('session.repo')
      return next(e)
    })
    on('fs.read', async ($, e, next) => {
      await $.ui.log(`fs.read ${e.path}`)
      return next(e)
    })
    on('fs.exists', async ($, e, next) => {
      await $.ui.log(`fs.exists ${e.path}`)
      return next(e)
    })
    on('fs.list', async ($, e, next) => {
      await $.ui.log(`fs.list ${e.path ?? ''}`)
      return next(e)
    })
    on('fs.stat', async ($, e, next) => {
      await $.ui.log(`fs.stat ${e.path}`)
      return next(e)
    })
    on('fs.write', async ($, e, next) => {
      await $.ui.log(`fs.write ${e.path}`)
      return next(e)
    })
    on('process.run', async ($, e, next) => {
      await $.ui.log(`process.run ${e.argv.join(' ')}`)
      return next(e)
    })
  },
}

// the paths under `folder` that the logged file calls named, in order.
function touched(seen: Seen, folder: string): string[] {
  return seen.logs
    .filter(line => /^fs\.(read|exists|list|stat|write) /.test(line))
    .map(line => line.slice(line.indexOf(' ') + 1))
    .filter(path => isUnder(path, folder))
}

// each $.fs.stat and $.fs.list the mod makes that rejects goes in the
// transcript: the engine reports each, and a check run on every Write that
// rejected for a missing part would fill a failing test's report.
const REJECTS: Plugin = {
  name: 'rejects',
  tier: 'prepend',
  register(on) {
    on('fs.stat', async ($, e, next) => {
      try {
        return await next(e)
      } catch (error) {
        await $.ui.log(`rejected fs.stat ${e.path}`)
        throw error
      }
    })
    on('fs.list', async ($, e, next) => {
      try {
        return await next(e)
      } catch (error) {
        await $.ui.log(`rejected fs.list ${e.path ?? ''}`)
        throw error
      }
    })
  },
}

function rejected(seen: Seen): string[] {
  return seen.logs.filter(line => line.startsWith('rejected fs.'))
}

// a file system whose checks fail for a path with BROKEN in it, so the file
// tools' guard's own work fails there. a test plugin's hooks run apart from
// this file, so it spells its word out.
const BROKEN: Plugin = {
  name: 'broken',
  tier: 'prepend',
  register(on) {
    on('fs.exists', async (_$, e, next) => (e.path.includes('BROKEN') ? { deny: 'file system broken' } : next(e)))
    on('fs.stat', async (_$, e, next) => (e.path.includes('BROKEN') ? { deny: 'file system broken' } : next(e)))
    on('fs.list', async (_$, e, next) => (e.path?.includes('BROKEN') === true ? { deny: 'file system broken' } : next(e)))
  },
}

// the setting file alone cannot be written over, as a file another tool
// made read-only: every other write goes through. a test plugin's hooks run
// apart from this file, so it spells its path out.
const SETTING_LOCKED: Plugin = {
  name: 'setting-locked',
  tier: 'prepend',
  register(on) {
    on('fs.write', async (_$, e, next) =>
      e.path === '/home/demo/.claude/auto-handoff/projects/demo/setting.json' ? { deny: 'read-only file' } : next(e),
    )
  },
}

// the ignore file alone cannot be written, as with a deny on that one path:
// every other write goes through. a test plugin's hooks run apart from this
// file, so it spells its path out.
const IGNORE_LOCKED: Plugin = {
  name: 'ignore-locked',
  tier: 'prepend',
  register(on) {
    on('fs.write', async (_$, e, next) => (e.path === '/home/demo/.claude/auto-handoff/.gitignore' ? { deny: 'read-only file' } : next(e)))
  },
}

// neither the ignore file nor the setting file can be written: every other
// write goes through. a test plugin's hooks run apart from this file, so it
// spells its paths out.
const FIRST_FILES_LOCKED: Plugin = {
  name: 'first-files-locked',
  tier: 'prepend',
  register(on) {
    on('fs.write', async (_$, e, next) =>
      e.path === '/home/demo/.claude/auto-handoff/.gitignore' || e.path === '/home/demo/.claude/auto-handoff/projects/demo/setting.json'
        ? { deny: 'read-only file' }
        : next(e),
    )
  },
}

// the first look for the plugin's folder fails, as on a file system that
// is briefly busy; every later one goes through. a test plugin's hooks run
// apart from this file, so it spells its path out.
const FIRST_LOOK_FAILS: Plugin = {
  name: 'first-look-fails',
  tier: 'prepend',
  register(on) {
    let isFailed = false
    on('fs.exists', async (_$, e, next) => {
      if (isFailed || e.path !== '/home/demo/.claude/auto-handoff') return next(e)
      isFailed = true
      return { deny: 'file system busy' }
    })
  },
}

// the clear mark alone cannot be written. a test plugin's hooks run apart
// from this file, so it spells its path out.
const MARK_DENIED: Plugin = {
  name: 'mark-denied',
  tier: 'prepend',
  register(on) {
    on('fs.write', async (_$, e, next) =>
      e.path === '/home/demo/.claude/auto-handoff/projects/demo/cleared-for-handoff.json' ? { deny: 'mark refused' } : next(e),
    )
  },
}

// the host's chmod fails, as on a folder another account owns. a test
// plugin's hooks run apart from this file, so it spells its command out.
const CHMOD_FAILS: Plugin = {
  name: 'chmod-fails',
  tier: 'prepend',
  register(on) {
    on('process.run', async (_$, e, next) =>
      e.argv[0] === '/bin/chmod'
        ? { value: { exitCode: 1, stdout: '', stderr: 'chmod: Operation not permitted\n', isStdoutTruncated: false, isStderrTruncated: false } }
        : next(e),
    )
  },
}

// a session that writes every file the plugin keeps: the session start (the
// context reading), the first read of the setting (the setting file), the
// operator's flips, target and idle choice, a clear the engine refuses (the
// safety copy, then the clear mark, read back and marked refused, and the
// compaction in its place), and a turn that goes on after its arm's turn end
// (the /goal log).
async function everyFile($: Engine, on: On, options: Options = {}): Promise<Seen> {
  const seen = await start($, on, options)
  await switchLine($)
  await command($, 'off')
  await command($, 'on')
  await command($, 'context-target 300K')
  await command($, 'idle off')
  seen.clear = 'refused'
  expect((await armedClear($)).deny).toBeUndefined()
  await settle($, () => seen.submits.length === 1)
  await begin($)
  expect((await arm($)).deny).toBeUndefined()
  await stop($)
  await use($)
  return seen
}

// safety copies other sessions of the project left: two more than the five
// a session start keeps, so it empties two.
const OTHER_COPIES = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(name => `${STATE}/last-${name}.md`)

// a process that starts over those copies: the folder is there, and not
// yet made private in this load of the module.
function startOverCopies($: Engine, on: On): Promise<Seen> {
  return session($, on, { files: Object.fromEntries(OTHER_COPIES.map(path => [path, OLD_TEXT])) })
}

describe("where the plugin's files go", () => {
  test('every file goes to ~/.claude/auto-handoff/ beneath the project root\'s full path, and none to the project', async ($, on) => {
    const seen = await everyFile($, on)
    // the one file outside the project's folder: the ignore file at the top.
    expect(written(seen).filter(path => !isUnder(path, STATE))).toEqual([IGNORE])
    expect([MIRROR, READING, COPY, MARK, RECORD].filter(path => !seen.files.has(path))).toEqual([])
    expect(mirror(seen)).toEqual({ enabled: true, target: 300_000, idle: false })
    // the mark was read back from the new folder: a refused clear marks it so.
    expect(Object.keys(JSON.parse(seen.files.get(MARK) ?? '{}') as object).sort()).toEqual(['refusedAt', 'root', 'sessionId'])
    expect((seen.files.get(RECORD) ?? '').split('\n').filter(line => line !== '')).toHaveLength(1)
    // status lines read one file, and the folder's one ignore file is at its top.
    expect(written(seen).filter(path => path.endsWith('/switch.json') || path.endsWith('/.gitignore'))).toEqual([IGNORE])
  })

  test('with CLAUDE_CONFIG_DIR set, every file goes to its auto-handoff folder, and none to ~/.claude or the project', async ($, on) => {
    const seen = await everyFile($, on, { env: { HOME, CLAUDE_CONFIG_DIR: MOVED } })
    expect(written(seen).filter(path => !isUnder(path, MOVED_STATE))).toEqual([`${MOVED_DATA}/.gitignore`])
    const moved = [MIRROR, READING, COPY, MARK, RECORD].map(path => `${MOVED_STATE}${path.slice(STATE.length)}`)
    expect(moved.filter(path => !seen.files.has(path))).toEqual([])
    expect(mirror(seen, `${MOVED_STATE}/setting.json`)).toEqual({ enabled: true, target: 300_000, idle: false })
  })

  // an empty value, as `export CLAUDE_CONFIG_DIR=` leaves it, names no
  // folder: joined as given it would put the plugin's folder at /auto-handoff.
  test('an empty CLAUDE_CONFIG_DIR counts as unset: the files go to ~/.claude/auto-handoff/', async ($, on) => {
    const seen = await start($, on, { env: { HOME, CLAUDE_CONFIG_DIR: '' } })
    await switchLine($)
    await begin($)
    await arm($)
    expect(written(seen).filter(path => !isUnder(path, STATE))).toEqual([IGNORE])
    expect([MIRROR, READING, COPY].filter(path => !seen.files.has(path))).toEqual([])
  })

  test("a session in a worktree keeps its files under the main checkout's path", async ($, on) => {
    const seen = await start($, on, { worktree: `${ROOT}/.claude/worktrees/side` })
    await switchLine($)
    await begin($)
    await arm($)
    expect(written(seen).filter(path => !isUnder(path, STATE))).toEqual([IGNORE])
    expect([MIRROR, READING, COPY].filter(path => !seen.files.has(path))).toEqual([])
  })

  // the folder is the project root's path beneath the plugin's folder: a
  // root spelled with .. never takes a write out of the plugin's folder.
  // joined as spelled, this one would land in ~/.ssh (the test engine folds
  // the .. of a path before its file hooks see it, as a file system does);
  // each folder it could land in is there, so a write would land.
  test("a project root spelled with .. still keeps every file inside the plugin's folder", async ($, on) => {
    const given = { '/.ssh/known_hosts': 'x\n', [`${HOME}/.ssh/known_hosts`]: 'x\n' }
    const seen = await session($, on, { isNoRepo: true, worktree: '/projects/demo/../../../../.ssh', files: given })
    await switchLine($)
    await begin($)
    await arm($)
    expect(written(seen, given).filter(path => !isUnder(path, DATA))).toEqual([])
    expect(written(seen, given)).not.toEqual([])
  })

  // with neither variable the plugin has no folder: it keeps its files
  // nowhere, in the project least of all, and the store still decides.
  test('with neither CLAUDE_CONFIG_DIR nor HOME set, nothing is written, the transcript says why once, and the plugin still works', async ($, on) => {
    const seen = await start($, on, { env: {} })
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    await switchLine($)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    expect(written(seen)).toEqual([])
    expect(seen.logs.filter(line => line.includes('CLAUDE_CONFIG_DIR') && line.includes('HOME'))).toHaveLength(1)
  })

  // $.fs takes a relative path from the session's folder, the project: a
  // value that is not an absolute path is not used, and the plugin keeps no
  // files, as with neither set. it does not fall back to HOME, whose
  // configuration folder Claude Code is not using.
  test('a CLAUDE_CONFIG_DIR that is not an absolute path is not used: nothing is written, and the transcript says so once', async ($, on) => {
    const seen = await start($, on, { env: { HOME, CLAUDE_CONFIG_DIR: 'conf/claude' } })
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    await switchLine($)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    expect(written(seen)).toEqual([])
    expect(seen.logs.filter(line => line.includes('CLAUDE_CONFIG_DIR'))).toHaveLength(1)
  })

  test('a HOME that is not an absolute path, with no CLAUDE_CONFIG_DIR, is not used: nothing is written, and the transcript says so once', async ($, on) => {
    const seen = await start($, on, { env: { HOME: 'home/demo' } })
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    await switchLine($)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    expect(written(seen)).toEqual([])
    expect(seen.logs.filter(line => line.includes('CLAUDE_CONFIG_DIR') && line.includes('HOME'))).toHaveLength(1)
  })

  // the whole path is kept, every character of it: a folder name that turns
  // punctuation into one character, or cuts a long path, would let two
  // projects share a folder. the session's folder moves (a /cd), and with no
  // repository the project follows it.
  async function twoProjects($: Engine, on: On, first: string, second: string): Promise<Seen> {
    const options: Options = { isNoRepo: true, worktree: first }
    const seen = await session($, on, options)
    await begin($)
    await arm($, { continuation_prompt: `work in ${first}` })
    await command($, 'off')
    options.worktree = second
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    await begin($)
    await arm($, { continuation_prompt: `work in ${second}` })
    return seen
  }

  function keptApart(seen: Seen, first: string, second: string) {
    expect(mirror(seen, `${DATA}${first}/setting.json`)).toEqual({ enabled: false })
    expect(mirror(seen, `${DATA}${second}/setting.json`)).toEqual({ enabled: true })
    expect(seen.files.get(`${DATA}${first}/last-${SESSION_ID}.md`)).toContain(`<continuation>\nwork in ${first}\n</continuation>\n`)
    expect(seen.files.get(`${DATA}${second}/last-${SESSION_ID}.md`)).toContain(`<continuation>\nwork in ${second}\n</continuation>\n`)
    expect(written(seen).filter(path => !isUnder(path, `${DATA}${first}`) && !isUnder(path, `${DATA}${second}`))).toEqual([IGNORE])
    expect(seen.store.get(`setting:${first}`)).toEqual({ enabled: false })
    expect(seen.store.get(`setting:${second}`)).toBeUndefined()
  }

  test('roots that differ only in punctuation keep their own folders, settings and copies, each at its full path', async ($, on) => {
    const seen = await twoProjects($, on, '/a/my-app', '/a/my.app')
    keptApart(seen, '/a/my-app', '/a/my.app')
  })

  test('a root over 200 characters keeps its full path, apart from another with the same first 200', async ($, on) => {
    const long = `/a/${'x'.repeat(220)}`
    const seen = await twoProjects($, on, `${long}/one`, `${long}/two`)
    keptApart(seen, `${long}/one`, `${long}/two`)
  })
})

describe('the setting file is a mirror of the setting in force', () => {
  // the switch, the target and the idle handoff in one file, for status
  // lines: no switch.json beside it.
  test("it says what is in force from the first read, and the operator's commands write it at once", async ($, on) => {
    const seen = await session($, on)
    await switchLine($)
    expect(mirror(seen)).toEqual({ enabled: true })
    await command($, 'off')
    expect(mirror(seen)).toEqual({ enabled: false })
    await command($, 'on')
    expect(mirror(seen)).toEqual({ enabled: true })
    await command($, 'context-target 300K')
    expect(mirror(seen)).toEqual({ enabled: true, target: 300_000 })
    await command($, 'idle off')
    expect(mirror(seen)).toEqual({ enabled: true, target: 300_000, idle: false })
    await command($, 'context-target auto')
    expect(mirror(seen)).toEqual({ enabled: true, idle: false })
    expect([...seen.files.keys()].filter(path => path.endsWith('/switch.json'))).toEqual([])
  })

  // a hand edit that says the opposite of the store in every field: the
  // switch off, another target, the idle handoff off.
  test('a file edited by hand is never read: the switch, the target and the idle handoff follow the store, and the file is written back', async ($, on) => {
    const seen = await session($, on, { store: { [BACKUP]: STORED }, files: { [MIRROR]: text(PLANTED) } })
    expect((await command($, 'status')).text).toBe(STORED_STATUS)
    expect(await switchLine($)).toContain('Around 300K tokens of context, a clean seam is a good time to hand off.')
    expect(mirror(seen)).toEqual(STORED)
    // planted again, and the session goes idle: the idle handoff, on in the
    // store, holds Claude Code's idle compaction back.
    seen.files.set(MIRROR, text(PLANTED))
    expect((await idleCompaction($, seen)).skip).toBeDefined()
    // planted again: claude may still hand off on its own.
    seen.files.set(MIRROR, text(PLANTED))
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    // the other way: a file that says on, beside an off another session's flip saved.
    seen.store.set(BACKUP, { enabled: false })
    seen.files.set(MIRROR, text({ enabled: true }))
    expect(await switchLine($)).toContain('Auto-handoff is OFF')
    expect(mirror(seen)).toEqual({ enabled: false })
    expect(seen.logs.filter(line => line.includes('setting.json'))).toEqual([])
  })

  // a change keeps the rest of the setting from the store, never from the file.
  test('a target or idle command beside a file that disagrees saves its change and keeps the store\'s other settings', async ($, on) => {
    const seen = await session($, on, { store: { [BACKUP]: STORED }, files: { [MIRROR]: text(PLANTED) } })
    seen.files.set(MIRROR, text(PLANTED))
    await command($, 'context-target 400K')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 400_000 })
    seen.files.set(MIRROR, text(PLANTED))
    await command($, 'idle off')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 400_000, idle: false })
    seen.files.set(MIRROR, text({ enabled: false, target: 500_000 }))
    await command($, 'idle on')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 400_000 })
    seen.files.set(MIRROR, text(PLANTED))
    await command($, 'context-target auto')
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
    expect(mirror(seen)).toEqual({ enabled: true })
  })

  // the plugin cannot write it over, and it still decides nothing.
  test('a file that cannot be written over decides nothing either', async ($, on) => {
    const seen = await session($, on, { readOnly: true, store: { [BACKUP]: STORED }, files: { [MIRROR]: text(PLANTED) } })
    expect((await command($, 'status')).text).toBe(STORED_STATUS)
    expect(await switchLine($)).toContain('Around 300K tokens of context, a clean seam is a good time to hand off.')
    expect((await command($, 'context-target 400K')).text).toMatch(/^Auto-handoff's context target for this project is now 400K tokens/)
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 400_000 })
    expect((await idleCompaction($, seen)).skip).toBeDefined()
    expect(seen.files.get(MIRROR)).toBe(text(PLANTED))
  })

  test("a damaged file is written again from the setting in force, the operator's default among it, and nobody is told to fix it", async ($, on) => {
    const seen = await session($, on, { store: { 'default-setting': { enabled: false } }, files: { [MIRROR]: 'not a setting' } })
    const status = (await command($, 'status')).text ?? ''
    expect(status).toContain('This project has no setting of its own; your default (/auto-handoff default on|off) decides.')
    expect(status).not.toContain('setting.json')
    expect(mirror(seen)).toEqual({ enabled: false })
    // the default changes: a project with no setting of its own follows it.
    await command($, 'default on')
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    expect(mirror(seen)).toEqual({ enabled: true })
    expect(seen.logs.filter(line => line.includes('setting.json') || line.includes('could not be read'))).toEqual([])
  })

  // the prompt path writes nothing while the file holds what is in force.
  test('a read writes the file only when it differs: missing, or edited', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on)
    const writes = () => seen.logs.filter(line => line === `fs.write ${MIRROR}`).length
    for (let i = 0; i < 3; i++) await switchLine($)
    await command($, 'status')
    expect(writes()).toBe(1)
    seen.files.delete(MIRROR)
    await switchLine($)
    await switchLine($)
    expect(writes()).toBe(2)
    seen.files.set(MIRROR, text({ enabled: false }))
    await switchLine($)
    await switchLine($)
    expect(writes()).toBe(3)
    expect(mirror(seen)).toEqual({ enabled: true })
  })
})

// the old folder exists only where a release before this one ran. the
// plugin never adopts a file from a project folder, and the folder's safety
// copies are the last from before the move: it is left as it is.
describe('the old folder in the project', () => {
  const OLD_FILES: Record<string, string> = {
    [`${OLD}/setting.json`]: text({ enabled: false }),
    [`${OLD}/switch.json`]: text({ enabled: false }),
    [`${OLD}/.gitignore`]: '*\n',
    [`${OLD}/cleared-for-handoff.json`]: text({ at: 1, sessionId: SESSION_ID, root: ROOT }),
    [`${OLD}/goal-path.jsonl`]: '{"at":"2026-10-01T00:00:00.000Z"}\n',
    [`${OLD}/context-${SESSION_ID}.json`]: text({ sessionId: SESSION_ID, tokens: 1 }),
    ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`${OLD}/last-old-${i}.md`, OLD_TEXT])),
  }

  test('is never read, listed or written: its off copy decides nothing, and every file in it stays as it was', { plugins: [CALLS] }, async ($, on) => {
    const mtimes = Object.fromEntries(Object.keys(OLD_FILES).map((path, i) => [path, i * DAY]))
    const seen = await start($, on, { files: OLD_FILES, mtimes, now: 30 * DAY })
    expect((await command($, 'status')).text).toBe(ON_STATUS)
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    await command($, 'idle off')
    seen.clear = 'refused'
    expect((await armedClear($)).deny).toBeUndefined()
    await settle($, () => seen.submits.length === 1)
    expect(changed(seen, OLD_FILES)).toEqual([])
    // nothing in the project at all: no walk of its folders, no read.
    expect(touched(seen, ROOT)).toEqual([])
  })
})

// what the project location alone needed goes: the tracked-file check
// asked git about the folder at each session, flip and arm.
describe("the project location's guards are gone", () => {
  test('the plugin asks git nothing about its files', async ($, on) => {
    const seen = await session($, on)
    await switchLine($)
    await command($, 'off')
    await command($, 'on')
    await begin($)
    await arm($)
    expect(seen.processes.filter(line => line.split(' ')[0] === 'git')).toEqual([])
  })
})

// what the new folder still needs: Claude's Write, Edit and NotebookEdit
// denied there, and on the store (its tests stay in state-links.test.ts
// until they move), whatever project the folder is for. a call the mod lets
// through has no deny: the test engine answers it beneath the hooks.
describe("claude's file tools in the plugin's folder", () => {
  const DENIED = "is written only by the plugin and the operator's /auto-handoff commands"

  function write($: Engine, path: string, extra: Record<string, unknown> = {}) {
    return $.tool.call({ tool: 'Write', file_path: path, content: '{"enabled":true}\n', ...extra })
  }

  function edit($: Engine, path: string) {
    return $.tool.call({ tool: 'Edit', file_path: path, old_string: 'false', new_string: 'true' })
  }

  function letThrough(answer: { deny?: string; result?: unknown }) {
    expect(answer.deny).toBeUndefined()
    expect(answer.result).toBeDefined()
  }

  test("a Write, an Edit or a NotebookEdit in the plugin's folder is denied: this project's, another project's, or the folder's own", async ($, on) => {
    await session($, on, { files: { [MIRROR]: text({ enabled: true }) } })
    expect((await write($, MIRROR)).deny).toContain(DENIED)
    expect((await write($, MIRROR, SUBAGENT)).deny).toContain(DENIED)
    expect((await edit($, MIRROR)).deny).toContain(DENIED)
    expect((await $.tool.call({ tool: 'NotebookEdit', notebook_path: `${STATE}/notes.ipynb`, new_source: 'x' })).deny).toContain(DENIED)
    expect((await write($, `${DATA}/projects/other/setting.json`)).deny).toContain(DENIED)
    expect((await write($, `${DATA}/notes.md`)).deny).toContain(DENIED)
  })

  // a file made where the folder would be keeps the plugin from making it.
  test("a Write of the plugin's folder's own path is denied, with no folder there yet", async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    expect([...seen.files.keys()].filter(path => isUnder(path, DATA))).toEqual([])
    expect((await write($, DATA)).deny).toContain(DENIED)
    expect((await write($, `${DATA}/`)).deny).toContain(DENIED)
    expect((await write($, STATE)).deny).toContain(DENIED)
  })

  // claude code's file tools open ~/ as the home folder; a case-insensitive
  // file system (macOS's default) opens .Claude/Auto-Handoff as the folder;
  // a link in the project can lead into it; a tool can fold . and .. first.
  test('the folder is denied from ~, in another letter case, through a link, and with .. in the path', async ($, on) => {
    await session($, on, {
      files: { [MIRROR]: text({ enabled: true }), [`${ROOT}/README.md`]: 'x\n' },
      links: { [`${ROOT}/docs/setting.json`]: MIRROR, [`${ROOT}/kept`]: STATE },
    })
    expect((await write($, '~/.claude/auto-handoff/projects/demo/setting.json')).deny).toContain(DENIED)
    expect((await write($, `${HOME}/.Claude/Auto-Handoff/projects/demo/setting.json`)).deny).toContain(DENIED)
    expect((await edit($, `${ROOT}/docs/setting.json`)).deny).toContain(DENIED)
    expect((await write($, `${ROOT}/kept/new.json`)).deny).toContain(DENIED)
    expect((await write($, `${CONFIG}/plugins/../auto-handoff/projects/demo/new.json`)).deny).toContain(DENIED)
  })

  // only the folder of the configuration folder in force is the plugin's:
  // ~/.claude/auto-handoff is then a folder like any other. the store file
  // is a rule of its own (state-links.test.ts).
  test('with CLAUDE_CONFIG_DIR set, the auto-handoff folder in it is denied, and the one in ~/.claude is not', async ($, on) => {
    await session($, on, { env: { HOME, CLAUDE_CONFIG_DIR: MOVED }, files: { [MIRROR]: text({ enabled: true }) } })
    expect((await write($, `${MOVED_STATE}/setting.json`)).deny).toContain(DENIED)
    expect((await edit($, `${MOVED_STATE}/setting.json`)).deny).toContain(DENIED)
    expect((await $.tool.call({ tool: 'NotebookEdit', notebook_path: `${MOVED_STATE}/notes.ipynb`, new_source: 'x' })).deny).toContain(DENIED)
    expect((await write($, `${MOVED_DATA}/projects/other/new.json`)).deny).toContain(DENIED)
    letThrough(await write($, MIRROR))
    letThrough(await edit($, MIRROR))
    letThrough(await $.tool.call({ tool: 'NotebookEdit', notebook_path: `${STATE}/notes.ipynb`, new_source: 'x' }))
    letThrough(await write($, '~/.claude/auto-handoff/projects/demo/new.json'))
    letThrough(await write($, `${MOVED}/settings.json`))
  })

  // the plugin no longer reads the old folder, so nothing there needs the guard.
  test('the old folder in the project is no longer denied', async ($, on) => {
    await session($, on, { files: { [`${OLD}/setting.json`]: text({ enabled: false }) } })
    letThrough(await write($, `${OLD}/setting.json`))
    letThrough(await edit($, `${OLD}/setting.json`))
  })

  // passes before the move too: it keeps the new deny from reaching past
  // the plugin's folder.
  test("outside the plugin's folder the file tools are let through, a folder that only starts like it among them", async ($, on) => {
    await session($, on, { files: { [`${ROOT}/README.md`]: 'x\n' } })
    for (const path of [
      `${CONFIG}/settings.json`,
      `${CONFIG}/auto-handoff-notes/notes.md`,
      `${CONFIG}/projects/demo/memory/notes.md`,
      `${HOME}/auto-handoff/notes.md`,
      `${ROOT}/.claude/auto-handoff/notes.md`,
      `${ROOT}/src/new.ts`,
    ]) {
      letThrough(await write($, path))
    }
  })

  // it folds letter case beyond ASCII too: ﬀ (a ligature) opens as ff.
  test('a spelling of the folder the file system folds beyond letter case is denied', async ($, on) => {
    await session($, on)
    expect((await write($, `${CONFIG}/auto-handoﬀ/projects/demo/setting.json`)).deny).toContain(DENIED)
    expect((await edit($, `${HOME}/.Claude/Auto-Handoﬀ/projects/demo/setting.json`)).deny).toContain(DENIED)
  })

  // the guard folds . and .. by their spelling, as a tool that folds a path
  // before it opens it would, so a part that is not there does not stop the
  // path landing in the folder; with no folder there yet, too.
  test('a path spelled with . or .. into the folder is denied, with the folder there or not', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    expect([...seen.files.keys()].filter(path => isUnder(path, DATA))).toEqual([])
    expect((await write($, `${CONFIG}/./auto-handoff//projects/demo/setting.json`)).deny).toContain(DENIED)
    expect((await write($, `${ROOT}/src/../../../home/demo/.claude/auto-handoff/projects/demo/setting.json`)).deny).toContain(DENIED)
  })

  test("another project's folder reached through a link is denied", async ($, on) => {
    const other = `${DATA}/projects/other/setting.json`
    await session($, on, { files: { [`${ROOT}/README.md`]: 'x\n', [other]: OFF }, links: { [`${ROOT}/docs/other.json`]: other } })
    expect((await edit($, `${ROOT}/docs/other.json`)).deny).toContain(DENIED)
  })

  // a configuration folder reached through a link: a path that lands in the
  // mod's folder by its real path, spelled out or through a link, is the
  // folder's.
  test('a configuration folder reached through a link: a path that lands in the folder by its real path is denied', async ($, on) => {
    const real = '/data/claude/auto-handoff/projects/demo/setting.json'
    await session($, on, {
      files: { [real]: text({ enabled: true }), [`${ROOT}/README.md`]: 'x\n' },
      links: { [CONFIG]: '/data/claude', [`${ROOT}/docs/setting.json`]: real },
    })
    expect((await write($, real)).deny).toContain(DENIED)
    expect((await edit($, `${ROOT}/docs/setting.json`)).deny).toContain(DENIED)
    letThrough(await write($, '/data/claude/settings.json'))
  })

  test('a Read of the folder is not denied', async ($, on) => {
    await session($, on, { files: { [MIRROR]: text({ enabled: true }) } })
    const read = await $.tool.call({ tool: 'Read', file_path: MIRROR })
    expect(read.deny).toBeUndefined()
    expect(read.result).toBeDefined()
  })

  // an ordinary Write or Edit: nothing denied, and no check rejects for a
  // file that is not there yet.
  test('a Write elsewhere is not denied, and no check rejects', { plugins: [REJECTS] }, async ($, on) => {
    const seen = await session($, on, { files: { [`${ROOT}/README.md`]: 'x\n' } })
    for (const path of [
      `${ROOT}/src/new.ts`,
      `${ROOT}/.claude/settings.json`,
      `${OLD}/notes.md`,
      `${CONFIG}/auto-handoff-notes/notes.md`,
      '/home/demo/notes.md',
    ]) {
      letThrough(await write($, path))
    }
    letThrough(await edit($, `${ROOT}/README.md`))
    expect(rejected(seen)).toEqual([])
  })

  // claude code's file tools open ~/ as the home folder (the engine's
  // declarations: a tool may open a ~ it cannot resolve), so the guard
  // spells it out from HOME. through a link, only the home folder spelled
  // out places the path.
  test('a path from ~ is spelled out from the home folder: in the folder it is denied', async ($, on) => {
    const own = `${DATA}/home/demo/proj`
    await session($, on, { isNoRepo: true, worktree: '/home/demo/proj', links: { '/home/demo/proj/kept': own } })
    expect((await write($, '~/.claude/auto-handoff/home/demo/proj/setting.json')).deny).toContain(DENIED)
    expect((await write($, '~/proj/kept/setting.json')).deny).toContain(DENIED)
    letThrough(await write($, '~/notes.md'))
  })

  // with no HOME a ~/ path stays as spelled, from the working folder: the
  // folder CLAUDE_CONFIG_DIR names is still denied by its full path.
  test('with no HOME, a path from ~ stays as spelled, and the folder is still denied by its full path', async ($, on) => {
    await session($, on, { env: { CLAUDE_CONFIG_DIR: MOVED } })
    expect((await write($, `${MOVED_STATE}/setting.json`)).deny).toContain(DENIED)
    letThrough(await write($, '~/.claude/auto-handoff/projects/demo/setting.json'))
    letThrough(await write($, '~/notes.md'))
  })

  // a repository can commit a link to a file in the folder that is not
  // there yet: a write through it makes that file (measured with node on
  // macOS). a link in the project that leads nowhere cannot be placed, so
  // it is denied, wherever it was meant to lead, in any letter case, and as
  // a folder on the way.
  test('a Write through a link in the project that leads nowhere is denied', async ($, on) => {
    await session($, on, {
      files: { [`${ROOT}/README.md`]: 'x\n' },
      links: {
        [`${ROOT}/docs/notes.json`]: `${STATE}/cleared-for-handoff.json`,
        [`${ROOT}/docs/sub`]: `${STATE}/sub`,
        [`${ROOT}/docs/gone.json`]: '/elsewhere/gone.json',
      },
    })
    expect((await write($, `${ROOT}/docs/notes.json`)).deny).toContain(DENIED)
    expect((await write($, `${ROOT}/docs/NOTES.json`)).deny).toContain(DENIED)
    expect((await write($, `${ROOT}/docs/sub/new.json`)).deny).toContain(DENIED)
    expect((await write($, `${ROOT}/docs/gone.json`)).deny).toContain(DENIED)
    // a link that leads outside the folder is denied too: the text says why.
    expect((await write($, `${ROOT}/docs/gone.json`)).deny).toContain('a symbolic link that leads nowhere yet')
    letThrough(await write($, `${ROOT}/docs/new.json`))
  })

  // the file system opens a name in any spelling it folds to the same, ﬁ
  // (a ligature) as fi among them, so a link listed under such a spelling
  // is the one a write by the plain spelling goes through.
  test('a Write through a link in the project that leads nowhere, listed under a spelling the file system folds, is denied', async ($, on) => {
    await session($, on, { files: { [`${ROOT}/README.md`]: 'x\n' }, links: { [`${ROOT}/docs/ﬁle.json`]: '/elsewhere/gone.json' } })
    expect((await write($, `${ROOT}/docs/file.json`)).deny).toContain(DENIED)
  })

  // a /cd into another repository moves the session's folder: the project
  // is that repository from then on, so a link in it that leads nowhere is
  // denied.
  test("after the session's folder moves to another repository, a Write through a link there that leads nowhere is denied", { plugins: [REPO_FOLLOWS_ROOT] }, async ($, on) => {
    const options: Options = {
      files: { '/projects/other/README.md': 'x\n', '/projects/other/docs/README.md': 'x\n' },
      links: { '/projects/other/docs/notes.json': '/elsewhere/gone.json' },
    }
    await session($, on, options)
    await switchLine($)
    options.worktree = '/projects/other'
    expect((await write($, '/projects/other/docs/notes.json')).deny).toContain(DENIED)
  })

  // the project a link that leads nowhere must sit in is the root's real
  // path, read in any letter case; a folder of the project reached by a
  // spelling the file system folds lands under the root's real path spelled
  // another way (here the folder's stat names deﬀ for the root's deff).
  test('a project root reached through a link: a link in it that leads nowhere is still denied', async ($, on) => {
    await session($, on, { links: { [ROOT]: '/Real/Demo', '/Real/Demo/docs/notes.json': '/elsewhere/gone.json' }, files: { '/Real/Demo/README.md': 'x\n' } })
    expect((await write($, `${ROOT}/docs/notes.json`)).deny).toContain(DENIED)
  })

  test('a project root reached through a link: a link in it that leads nowhere is denied, its folder landing under a folded spelling', async ($, on) => {
    await session($, on, {
      links: { [ROOT]: '/real/deff', '/real/deﬀ/docs/notes.json': '/elsewhere/gone.json' },
      realPaths: { [`${ROOT}/docs`]: '/real/deﬀ/docs' },
      files: { '/real/deff/README.md': 'x\n', '/real/deff/docs/README.md': 'x\n' },
    })
    expect((await write($, `${ROOT}/docs/notes.json`)).deny).toContain(DENIED)
  })

  // outside the project no repository commits the link, and a link to a
  // file not made yet (a log, say) is ordinary there: it is placed by its
  // folder, as any file not there yet, and let through, even one meant for
  // the folder.
  test('a Write through a link outside the project that leads nowhere is let through', async ($, on) => {
    await session($, on, {
      files: { [`${ROOT}/README.md`]: 'x\n' },
      links: {
        '/home/demo/latest.log': '/var/log/none.log',
        '/home/demo/build': '/var/missing/build',
        '/home/demo/notes.json': `${STATE}/cleared-for-handoff.json`,
      },
    })
    letThrough(await write($, '/home/demo/latest.log'))
    letThrough(await write($, '/home/demo/build/out.txt'))
    letThrough(await write($, '/home/demo/notes.json'))
  })

  // a tool that hands the path to the file system as given has each link
  // followed before the .. after it; one that folds the path first does
  // not. the guard places it both ways, and denies if either lands in the
  // folder. as given, kept/.. steps up from the project's folder in the
  // mod's; folded, out/../kept lands through kept.
  test('a path whose .. follows a link is denied, whether the .. is taken before the link or after it', async ($, on) => {
    await session($, on, {
      files: { '/elsewhere/dir/x.json': 'x\n', [MIRROR]: text({ enabled: true }) },
      links: { [`${ROOT}/kept`]: STATE, [`${ROOT}/out`]: '/elsewhere/dir' },
    })
    expect((await write($, `${ROOT}/kept/../demo/setting.json`)).deny).toContain(DENIED)
    expect((await write($, `${ROOT}/kept/../demo/new.json`)).deny).toContain(DENIED)
    expect((await write($, `${ROOT}/out/../kept/setting.json`)).deny).toContain(DENIED)
    letThrough(await write($, `${ROOT}/kept/../../../notes.json`))
  })

  // a .. after a link in the project that leads nowhere: the parts before
  // it cannot be placed, so neither can the path.
  test('a .. after a link in the project that leads nowhere is denied', async ($, on) => {
    await session($, on, { files: { [`${ROOT}/README.md`]: 'x\n' }, links: { [`${ROOT}/docs/gone`]: '/elsewhere/none' } })
    expect((await write($, `${ROOT}/docs/gone/../notes.json`)).deny).toContain(DENIED)
  })

  // a hook above can withhold where a path lands (realPath). a link with
  // none cannot be placed; a plain file with none lands where its folder
  // does.
  test('a link whose landing is withheld is denied; a plain file is placed by its folder', async ($, on) => {
    await session($, on, {
      files: { [`${ROOT}/README.md`]: 'x\n', [MIRROR]: text({ enabled: true }) },
      links: { [`${ROOT}/docs/setting.json`]: MIRROR },
      unresolved: [`${ROOT}/docs/setting.json`, `${ROOT}/README.md`],
    })
    expect((await edit($, `${ROOT}/docs/setting.json`)).deny).toContain(DENIED)
    letThrough(await edit($, `${ROOT}/README.md`))
  })

  // when the guard's own work fails, it does not stop every Write and Edit:
  // it denies by the path's spelling alone, folded and in lower case, with
  // the folder last found and a ~/ spelled out from the HOME last read.
  test('a guard whose own check fails still denies a path whose spelling names the folder', { plugins: [BROKEN] }, async ($, on) => {
    await session($, on)
    expect((await write($, `${HOME}/.Claude/x/../Auto-Handoff/projects/demo/BROKEN.json`)).deny).toContain(DENIED)
    expect((await write($, '~/.claude/auto-handoff/projects/demo/BROKEN.json')).deny).toContain(DENIED)
  })

  test('a guard whose own check fails lets any other call through', { plugins: [BROKEN] }, async ($, on) => {
    await session($, on)
    letThrough(await write($, `${ROOT}/src/BROKEN.ts`))
  })

  // the plugin's store file, in claude code's configuration folder, holds
  // every project's setting, which decides. the engine declares no path for
  // it, so it is known by its spelling, plugins/store/auto-handoff_, in any
  // spelling the file system folds alike (letter case, a long s, the ﬆ and
  // ﬀ ligatures) and with . and .. folded, in any configuration folder;
  // another plugin's store file is not the plugin's.
  const STORE_DENIED = "The plugin's store file holds the operator's auto-handoff settings"
  const STORE = '/home/demo/.claude/plugins/store/auto-handoff_skills-dir-0123456789ab.json'

  test("the plugin's store file is denied, from ~ or by its full path; another plugin's is not", async ($, on) => {
    await session($, on, { files: { [`${ROOT}/README.md`]: 'x\n' } })
    expect((await write($, '~/.claude/plugins/store/auto-handoff_claude-auto-handoff-0123456789ab.json')).deny).toContain(STORE_DENIED)
    expect((await edit($, STORE)).deny).toContain(STORE_DENIED)
    expect((await write($, '/home/demo/.claude/Plugins/Store/Auto-Handoff_skills-dir-0123456789ab.json')).deny).toContain(STORE_DENIED)
    expect((await write($, '/home/demo/.claude/pluginſ/ﬆore/auto-handoﬀ_skills-dir-0123456789ab.json')).deny).toContain(STORE_DENIED)
    expect((await write($, '/home/demo/.claude/plugins/cache/../store/auto-handoff_skills-dir-0123456789ab.json')).deny).toContain(STORE_DENIED)
    expect((await write($, `${MOVED}/plugins/store/auto-handoff_skills-dir-0123456789ab.json`)).deny).toContain(STORE_DENIED)
    letThrough(await write($, '/home/demo/.claude/plugins/store/other-plugin_skills-dir-0123456789ab.json'))
    letThrough(await write($, '/home/demo/.claude/plugins/store/auto-handoff-notes.json'))
  })

  // its spelling is read before anything is placed, so a link on its way
  // that leads elsewhere does not let it through; a path that lands on a
  // store file through a link is denied as well.
  test("the plugin's store file is denied wherever a link on its way leads, and through a link to it", async ($, on) => {
    await session($, on, {
      files: {
        '/data/plugin-store/auto-handoff_skills-dir-0123456789ab.json': '{}\n',
        '/home/demo/alt/plugins/store/auto-handoff_skills-dir-0123456789ab.json': '{}\n',
      },
      links: {
        '/home/demo/.claude/plugins/store': '/data/plugin-store',
        [`${ROOT}/docs/store.json`]: '/home/demo/alt/plugins/store/auto-handoff_skills-dir-0123456789ab.json',
      },
    })
    expect((await write($, STORE)).deny).toContain(STORE_DENIED)
    expect((await edit($, `${ROOT}/docs/store.json`)).deny).toContain(STORE_DENIED)
  })
})

// the safety copies hold both prompts in full, the clear mark the project's
// path, the /goal log another hook's words; the engine's file api sets no
// mode. so each lands only under a folder of the plugin's that a chmod 700
// made private once it was there: the harness's chmod fails on a folder
// that is not there yet, and keeps which folders it made private. which
// folder of the plugin's that is, and how often it runs, is the plugin's
// choice.

// the files written to `path` with no private folder of the plugin's above
// them at the time; [] when every write of it was guarded, or there was none.
function unguarded(seen: Seen, path: string, data = DATA): string[] {
  return seen.writes.filter(write => write.path === path && !write.guards.some(folder => isUnder(folder, data))).map(write => write.path)
}

// whether a private folder of the plugin's is above `path` now.
function isGuarded(seen: Seen, path: string, data = DATA): boolean {
  return [...seen.private].some(folder => isUnder(folder, data) && path.startsWith(`${folder}/`))
}

// the writes under the plugin's folder, the ignore file's apart, that
// landed with no private folder of the plugin's above them; [] when each
// did.
function landedOpen(seen: Seen): string[] {
  return seen.writes
    .filter(write => isUnder(write.path, DATA) && write.path !== IGNORE && !write.guards.some(folder => isUnder(folder, DATA)))
    .map(write => write.path)
}

// which of `paths` the session never wrote.
function neverWritten(seen: Seen, paths: string[]): string[] {
  return paths.filter(path => !seen.writes.some(write => write.path === path))
}

describe("the plugin's folder is private to the account", () => {
  // the rule itself: the ignore file at the folder's top holds nothing
  // private, so it alone lands first; every other file, the setting file
  // among them, lands under a folder of the plugin's made private before it
  // landed, and with it the project paths those files' folders spell. the
  // session runs from no folder at all. a write after the folder was made
  // private in its load lands under it whatever its writer does: each
  // writer's own way through the gate is pinned by its calls (below).
  test("every file but the ignore file, the setting file and the reading among them, lands only under a folder of the plugin's made private once it was there", async ($, on) => {
    const seen = await everyFile($, on)
    expect(neverWritten(seen, [IGNORE, MIRROR, READING, COPY, MARK, RECORD])).toEqual([])
    expect(landedOpen(seen)).toEqual([])
    expect([MIRROR, READING, COPY, MARK, RECORD].filter(path => !isGuarded(seen, path))).toEqual([])
  })

  // the same rule where a process starts over copies other sessions left:
  // the session start writes the reading, then empties the copies beyond
  // the newest five.
  test("at a session start over copies other sessions left, the reading and each emptied copy land only under a folder of the plugin's made private once it was there", async ($, on) => {
    const seen = await startOverCopies($, on)
    const emptied = OTHER_COPIES.filter(path => seen.files.get(path) === '')
    expect(emptied).toHaveLength(2)
    expect(neverWritten(seen, [READING, ...emptied])).toEqual([])
    expect(landedOpen(seen)).toEqual([])
  })

  // the setting file alone cannot be written over (another tool made it
  // read-only), in a folder that is there and takes other files: its failed
  // repair does not keep the folder from being made private before the
  // reading, the safety copy and the clear mark land in it.
  test('a setting file that cannot be written over does not keep the folder from being made private before the other files land', { plugins: [SETTING_LOCKED] }, async ($, on) => {
    const seen = await start($, on, { store: { [BACKUP]: STORED }, files: { [MIRROR]: text(PLANTED) } })
    seen.clear = 'hangs'
    expect((await armedClear($)).deny).toBeUndefined()
    expect(seen.files.get(MIRROR)).toBe(text(PLANTED))
    for (const path of [READING, COPY, MARK]) {
      expect(seen.writes.some(write => write.path === path)).toBe(true)
      expect(unguarded(seen, path)).toEqual([])
    }
    await seen.finishClear()
  })

  test('with CLAUDE_CONFIG_DIR set, the copy lands under a private folder of the plugin\'s there', async ($, on) => {
    const seen = await session($, on, { env: { HOME, CLAUDE_CONFIG_DIR: MOVED } })
    await begin($)
    await arm($)
    const copy = `${MOVED_STATE}/last-${SESSION_ID}.md`
    expect(seen.writes.some(write => write.path === copy)).toBe(true)
    expect(unguarded(seen, copy, MOVED_DATA)).toEqual([])
  })

  // as rm -r of the plugin's folder does, between two handoffs: the folder
  // is made again by the next write, and made private again before the copy.
  test('a folder removed in the session is made private again once it is there again, before the next copy lands', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    removeFolder(seen, DATA)
    const from = seen.writes.length
    await begin($)
    await arm($, { continuation_prompt: 'the second handoff' })
    expect(seen.files.get(COPY)).toContain('<continuation>\nthe second handoff')
    expect(seen.writes.slice(from).filter(write => write.path === COPY && !write.guards.some(folder => isUnder(folder, DATA)))).toEqual([])
    expect(isGuarded(seen, COPY)).toBe(true)
  })

  // the operator's own clear reads no setting at its turn end: the turn
  // end's reading and the clear mark are the first writes after the folder
  // goes, and each makes it private again before it lands.
  test("a folder removed before the operator's clear crossing is made private again before the reading and the clear mark land", async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    await typed($)
    const turnId = await begin($)
    expect((await arm($, { shape: 'clear' })).deny).toBeUndefined()
    removeFolder(seen, DATA)
    const from = seen.writes.length
    await turnEnd($)
    await end($, turnId)
    const after = seen.writes.slice(from)
    expect(after.filter(write => write.path === MARK)).not.toEqual([])
    expect(after.filter(write => (write.path === MARK || write.path === READING) && !write.guards.some(folder => isUnder(folder, DATA)))).toEqual([])
    await seen.finishClear()
  })

  test('a folder that cannot be made private still gets the safety copy, and the transcript says so once', { plugins: [CHMOD_FAILS] }, async ($, on) => {
    const seen = await session($, on)
    await begin($)
    expect(String((await arm($)).result)).toContain('Armed.')
    await begin($)
    await arm($)
    expect(seen.files.get(COPY)).toContain(`<continuation>\n${NEXT}\n</continuation>`)
    // the session start's reading is written too: the failure stops nothing.
    expect(seen.files.has(READING)).toBe(true)
    const said = seen.logs.filter(line => line.startsWith('could not make ') && line.includes('Operation not permitted'))
    expect(said).toHaveLength(1)
  })

  test('a chmod that cannot start: the safety copy is still saved, and the transcript says so once', async ($, on) => {
    const seen = await session($, on, { isChmodMissing: true })
    await begin($)
    expect(String((await arm($)).result)).toContain('Armed.')
    expect(seen.files.get(COPY)).toContain(`<continuation>\n${NEXT}\n</continuation>`)
    expect(seen.logs.filter(line => line.startsWith('could not make ') && line.includes(' private'))).toHaveLength(1)
  })

  // a setting file that is missing and cannot be written (a deny on its
  // path, a full disk): each read of the setting tries the write again, as
  // before, but the folder was made private once in this load and its ignore
  // file is there, so no read runs the chmod again.
  for (const [where, files] of [
    ['in a folder that is there', { [RECORD]: '' }],
    ['with no folder yet', {}],
  ] as const) {
    test(`a missing setting file that cannot be written, ${where}: the folder is made private once in a load, not at each read of the setting`, { plugins: [CALLS, SETTING_LOCKED] }, async ($, on) => {
      const seen = await session($, on, { files })
      const chmods = () => seen.logs.filter(line => line === CHMOD).length
      expect(chmods()).toBe(1)
      for (let i = 0; i < 4; i++) await switchLine($)
      expect(chmods()).toBe(1)
    })
  }

  test('a missing setting file that cannot be written, with a chmod that fails: the transcript says so once over many reads', { plugins: [SETTING_LOCKED, CHMOD_FAILS] }, async ($, on) => {
    const seen = await session($, on, { files: { [RECORD]: '' } })
    for (let i = 0; i < 4; i++) await switchLine($)
    expect(seen.logs.filter(line => line.startsWith('could not make '))).toHaveLength(1)
  })
})

// the line the transcript gets, once a session, when the setting file cannot
// be written.
const UNWRITTEN = 'could not write the setting file for status lines'

// the line the transcript gets when a private file made the plugin's folder
// and landed before the folder was made private, cut at its colon: the
// file's path and the folder's.
const LANDED_OPEN = /^(\S+ landed before \S+ could be made private to this account):/

// a logged call as the calls below keep it: a file call in the plugin's
// folder, a command, the setting file's line (as UNWRITTEN), the line of a
// file that landed before the folder was private (cut at its colon); null
// for any other line.
function folderCall(line: string): string | null {
  if (line.startsWith(UNWRITTEN)) return UNWRITTEN
  const open = LANDED_OPEN.exec(line)
  if (open) return open[1] ?? null
  if (line.startsWith('process.run ')) return line
  if (/^fs\.(read|exists|list|stat|write) /.test(line) && isUnder(line.slice(line.indexOf(' ') + 1), DATA)) return line
  return null
}

// the file calls the mod made in the plugin's folder and the commands it ran,
// in order, from log line `from` on, with the setting file's line as
// UNWRITTEN.
function folderCalls(seen: Seen, from = 0): string[] {
  return seen.logs.slice(from).flatMap(line => folderCall(line) ?? [])
}

// the loads that find the folder and the setting: the configuration folder
// (env), the project root (session.root, and session.repo when the root is
// read), and the project's setting in the store, then the operator's
// default. a session's id, and the store's other keys, serve other work.
const LOADS = new Set(['env.get CLAUDE_CONFIG_DIR', 'env.get HOME', 'session.root', 'session.repo', `store.get ${BACKUP}`, 'store.get default-setting', `store.set ${BACKUP}`])

// the folder's calls with the loads around them, in order, from log line
// `from` on.
function loads(seen: Seen, from = 0): string[] {
  return seen.logs.slice(from).flatMap(line => (LOADS.has(line) ? [line] : (folderCall(line) ?? [])))
}

// the call just before each write of `path`, in order.
function justBefore(calls: string[], path: string): string[] {
  return calls.flatMap((call, i) => (call === `fs.write ${path}` ? [calls[i - 1] ?? 'nothing'] : []))
}

const READ_SETTING = `fs.read ${MIRROR}`
const WRITE_SETTING = `fs.write ${MIRROR}`
const READ_IGNORE = `fs.read ${IGNORE}`
const WRITE_IGNORE = `fs.write ${IGNORE}`
const CHMOD = `process.run /bin/chmod 700 ${DATA}`
const LOOK = `fs.exists ${DATA}`
const WRITE_READING = `fs.write ${READING}`
// the reading made the folder and landed before it was private.
const READING_FIRST = `${READING} landed before ${DATA} could be made private to this account`
// a session start then looks for safety copies to empty.
const FIND_COPIES = [`fs.exists ${STATE}`, `fs.list ${STATE}`]
// where the folder is: the configuration folder, then the project root.
const PLACE = ['env.get CLAUDE_CONFIG_DIR', 'env.get HOME', 'session.root']
// the setting's load: the project root, then the store.
const LOAD = ['session.root', `store.get ${BACKUP}`, 'store.get default-setting']

// the calls on each path to a file's landing, the chmod among them: which
// ones come, and in what order, is part of the behavior.
describe("the plugin's folder: the calls on each path to a file's landing", () => {
  // the reading's writer finds the folder (and reads the root, once a
  // session); then the setting is loaded, the setting file found and read,
  // the ignore file read and written, which makes the folder, the folder
  // made private, and the setting file written; then the reading lands.
  test('the first write of a load, with no folder yet: the ignore file is written, the folder made private, then the setting file and the file land', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on)
    expect(loads(seen)).toEqual([
      ...PLACE, 'session.repo',
      ...LOAD, ...PLACE, READ_SETTING, READ_IGNORE, WRITE_IGNORE, CHMOD, WRITE_SETTING, WRITE_READING,
      ...PLACE, ...FIND_COPIES,
    ])
  })

  // the setting file holds what is in force, and the ignore file holds *, so
  // neither is written again.
  test('the first write of a load, with the folder an earlier load left: the setting file and the ignore file are read, the folder made private, then the file lands', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on, { files: { [MIRROR]: text({ enabled: true }), [IGNORE]: IGNORE_ALL } })
    expect(folderCalls(seen)).toEqual([READ_SETTING, READ_IGNORE, CHMOD, WRITE_READING, ...FIND_COPIES])
  })

  // no setting is loaded on the way: only the writer's own place.
  test('with the folder made private in this load: the folder is looked for, then the file lands, with no chmod', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on)
    const from = seen.logs.length
    await end($, await begin($))
    expect(loads(seen, from)).toEqual([...PLACE, LOOK, WRITE_READING])
  })

  test('with the folder removed since, a private file first: the folder is not found, the ignore file is written, the folder made private, then the setting file and the file land', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    removeFolder(seen, DATA)
    const from = seen.logs.length
    await end($, turnId)
    expect(loads(seen, from)).toEqual([...PLACE, LOOK, ...LOAD, ...PLACE, READ_SETTING, READ_IGNORE, WRITE_IGNORE, CHMOD, WRITE_SETTING, WRITE_READING])
  })

  test('with the folder removed since, the setting read first: the read writes the ignore file, makes the folder private, then writes the setting file; the private file then finds the folder', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on)
    removeFolder(seen, DATA)
    const from = seen.logs.length
    await switchLine($)
    const atRead = folderCalls(seen, from)
    const at = seen.logs.length
    await end($, await begin($))
    expect(atRead).toEqual([READ_SETTING, READ_IGNORE, WRITE_IGNORE, CHMOD, WRITE_SETTING])
    expect(folderCalls(seen, at)).toEqual([LOOK, WRITE_READING])
  })

  // CALLS comes before SETTING_LOCKED, so the refused write is among the calls.
  test('with a setting file that cannot be written over, in a folder that is there: the folder is made private, the setting file\'s line is said, then the file lands', { plugins: [CALLS, SETTING_LOCKED] }, async ($, on) => {
    const seen = await session($, on, { files: { [MIRROR]: text({ enabled: false }), [IGNORE]: IGNORE_ALL } })
    expect(folderCalls(seen)).toEqual([READ_SETTING, READ_IGNORE, CHMOD, WRITE_SETTING, UNWRITTEN, WRITE_READING, ...FIND_COPIES])
  })

  test('with no folder at all: no file call and no command, and the transcript says why once', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on, { env: {} })
    await switchLine($)
    await command($, 'off')
    await command($, 'on')
    const turnId = await begin($)
    expect((await arm($)).deny).toBeUndefined()
    await end($, turnId)
    expect(seen.logs.filter(line => /^(fs\.[a-z]+|process\.run) /.test(line))).toEqual([])
    expect(seen.processes).toEqual([])
    expect(seen.logs.filter(line => line.startsWith('auto-handoff keeps no files'))).toHaveLength(1)
  })

  // no folder yet, and only the setting file's write is refused (a deny on
  // that one path): the ignore file makes the folder, which is made private
  // before the setting file is tried, so the first private file lands under
  // it.
  test('with no folder yet and only the setting file refused: the ignore file makes the folder, which is made private; the setting file\'s line is said, then the file lands', { plugins: [CALLS, SETTING_LOCKED] }, async ($, on) => {
    const seen = await session($, on)
    expect(folderCalls(seen)).toEqual([READ_SETTING, READ_IGNORE, WRITE_IGNORE, CHMOD, WRITE_SETTING, UNWRITTEN, WRITE_READING, ...FIND_COPIES])
    expect(unguarded(seen, READING)).toEqual([])
  })

  test('with the folder removed since and only the setting file refused: the folder is not found, the ignore file makes it, it is made private, the setting file\'s line is said, then the file lands', { plugins: [CALLS, SETTING_LOCKED] }, async ($, on) => {
    const seen = await session($, on, { files: { [MIRROR]: text({ enabled: true }) } })
    const turnId = await begin($)
    removeFolder(seen, DATA)
    const from = seen.logs.length
    await end($, turnId)
    expect(folderCalls(seen, from)).toEqual([LOOK, READ_SETTING, READ_IGNORE, WRITE_IGNORE, CHMOD, WRITE_SETTING, UNWRITTEN, WRITE_READING])
    expect(unguarded(seen, READING)).toEqual([])
  })

  // the ignore file alone refused, with no folder yet: the folder is looked
  // for, not found, so the setting file makes it, as before there was an
  // ignore file, and the folder is made private right after it.
  test('with no folder yet and only the ignore file refused: the folder is not found, the setting file makes it, the folder is made private, then the file lands', { plugins: [CALLS, IGNORE_LOCKED] }, async ($, on) => {
    const seen = await session($, on)
    expect(folderCalls(seen)).toEqual([READ_SETTING, READ_IGNORE, WRITE_IGNORE, LOOK, WRITE_SETTING, CHMOD, WRITE_READING, ...FIND_COPIES])
    expect(unguarded(seen, READING)).toEqual([])
    // a refused ignore file is not said: the setting file's line is the one
    // a refused first file gives.
    expect(seen.logs.filter(line => line.includes('.gitignore') && !/^fs\.[a-z]+ /.test(line))).toEqual([])
  })

  // the ignore file alone refused, in a folder that is there: the folder is
  // found, and made private before the setting file lands.
  test('with only the ignore file refused, in a folder that is there: the folder is found and made private, then the setting file and the file land', { plugins: [CALLS, IGNORE_LOCKED] }, async ($, on) => {
    const seen = await session($, on, { files: { [`${STATE}/goal-path.jsonl`]: '' } })
    expect(folderCalls(seen)).toEqual([READ_SETTING, READ_IGNORE, WRITE_IGNORE, LOOK, CHMOD, WRITE_SETTING, WRITE_READING, ...FIND_COPIES])
  })

  // no folder yet, and both files that may land first refused (a deny on
  // those two paths): the first private file lands, and makes the folder.
  // the copy matters more than its mode, so it is not refused: the folder
  // is made private by the next call, and the transcript says the file
  // landed first.
  test('with no folder yet and both the ignore file and the setting file refused: the folder is not found, the file lands, the folder is made private right after it, and the transcript says so', { plugins: [CALLS, FIRST_FILES_LOCKED] }, async ($, on) => {
    const seen = await session($, on)
    expect(folderCalls(seen)).toEqual([READ_SETTING, READ_IGNORE, WRITE_IGNORE, LOOK, WRITE_SETTING, UNWRITTEN, LOOK, WRITE_READING, CHMOD, READING_FIRST, ...FIND_COPIES])
    expect(isGuarded(seen, READING)).toBe(true)
  })

  // both first files refused in a folder that is there, and the look after
  // the refused ignore file fails: nothing made the folder private on the
  // way, so the gate looks again, finds it, and makes it private itself
  // before the file lands.
  test('with both first files refused in a folder that is there and the first look failing: the gate finds the folder and makes it private before the file lands', { plugins: [CALLS, FIRST_FILES_LOCKED, FIRST_LOOK_FAILS] }, async ($, on) => {
    const seen = await session($, on, { files: { [RECORD]: '' } })
    expect(folderCalls(seen)).toEqual([READ_SETTING, READ_IGNORE, WRITE_IGNORE, LOOK, WRITE_SETTING, UNWRITTEN, LOOK, CHMOD, WRITE_READING, ...FIND_COPIES])
    expect(unguarded(seen, READING)).toEqual([])
  })

  // the same, with the folder made private earlier in this load and removed
  // since: the gate found it missing, so it is not taken as private.
  test('with the folder removed since and both the ignore file and the setting file refused: the folder is not found, the file lands, the folder is made private right after it, and the transcript says so', { plugins: [CALLS, FIRST_FILES_LOCKED] }, async ($, on) => {
    const seen = await session($, on, { files: { [MIRROR]: text({ enabled: true }) } })
    const turnId = await begin($)
    removeFolder(seen, DATA)
    const from = seen.logs.length
    await end($, turnId)
    expect(folderCalls(seen, from)).toEqual([LOOK, READ_SETTING, READ_IGNORE, WRITE_IGNORE, LOOK, WRITE_SETTING, UNWRITTEN, LOOK, WRITE_READING, CHMOD, READING_FIRST])
    expect(isGuarded(seen, READING)).toBe(true)
  })

  // each writer goes through the gate, the folder made private already: the
  // folder is looked for just before its file lands. (the reading's is the
  // test above for a folder made private in this load.)
  test('with the folder made private in this load, the safety copy lands through the gate: the folder is looked for just before it', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on)
    await begin($)
    const from = seen.logs.length
    expect((await arm($)).deny).toBeUndefined()
    expect(folderCalls(seen, from)).toEqual([READ_SETTING, LOOK, `fs.write ${COPY}`])
  })

  test('at a session start over copies other sessions left, each copy beyond the newest five is emptied through the gate: the folder is looked for just before it', { plugins: [CALLS] }, async ($, on) => {
    const seen = await startOverCopies($, on)
    const emptied = OTHER_COPIES.filter(path => seen.files.get(path) === '')
    expect(emptied).toHaveLength(2)
    expect(emptied.map(path => justBefore(folderCalls(seen), path))).toEqual(emptied.map(() => [LOOK]))
  })

  test('with the folder made private in this load, the /goal log lands through the gate: the folder is looked for just before it', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    await stop($)
    const from = seen.logs.length
    await use($)
    expect(folderCalls(seen, from)).toEqual([`fs.exists ${RECORD}`, LOOK, `fs.write ${RECORD}`])
  })

  // the clear crossing writes the mark; the refused /clear writes it again,
  // marked refused.
  test('with the folder made private in this load, the clear mark and its refused mark land through the gate: the folder is looked for just before each', { plugins: [CALLS] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'refused'
    const from = seen.logs.length
    await armedClear($)
    await settle($, () => seen.submits.length === 1)
    expect(justBefore(folderCalls(seen, from), MARK)).toEqual([LOOK, LOOK])
    expect(Object.keys(JSON.parse(seen.files.get(MARK) ?? '{}') as object).sort()).toEqual(['refusedAt', 'root', 'sessionId'])
  })
})

// a git repository that holds the configuration folder (a dotfiles
// repository, say) leaves the plugin's folder out: the folder's top holds
// an ignore file that names every file in it. it holds nothing private, so
// it lands first, before the folder is made private, and the project's
// setting file lands after the chmod. it is written as the setting file is,
// only when its text differs: so a deleted or damaged one comes back at the
// next load of the module, and nobody edits it by hand.
describe("the ignore file at the top of the plugin's folder", () => {
  test('a first run writes it at the top of the folder, holding *, and no other ignore file', async ($, on) => {
    const seen = await everyFile($, on)
    expect(seen.files.get(IGNORE)).toBe(IGNORE_ALL)
    expect([...seen.files.keys()].filter(path => path.endsWith('/.gitignore'))).toEqual([IGNORE])
  })

  test('with CLAUDE_CONFIG_DIR set, it lands at the top of the auto-handoff folder there', async ($, on) => {
    const seen = await session($, on, { env: { HOME, CLAUDE_CONFIG_DIR: MOVED } })
    expect(seen.files.get(`${MOVED_DATA}/.gitignore`)).toBe(IGNORE_ALL)
    expect([...seen.files.keys()].filter(path => path.endsWith('/.gitignore'))).toEqual([`${MOVED_DATA}/.gitignore`])
  })

  // by the order of the engine's calls: the ignore file's write, then the
  // chmod, then the first write under a project's path, the setting file.
  test("on a first run, the ignore file lands and the folder is made private before any file lands under a project's path", { plugins: [CALLS] }, async ($, on) => {
    const seen = await everyFile($, on)
    const calls = folderCalls(seen)
    const first = calls.findIndex(call => call.startsWith('fs.write ') && isUnder(call.slice('fs.write '.length), STATE))
    expect(calls[first]).toBe(WRITE_SETTING)
    expect(calls.slice(0, first).filter(call => call.startsWith('fs.write ') || call.startsWith('process.run '))).toEqual([WRITE_IGNORE, CHMOD])
    expect(unguarded(seen, MIRROR)).toEqual([])
  })

  // a folder an earlier release left has no ignore file: the next load
  // writes it, before the folder is made private, as for a deleted one.
  test('a deleted ignore file comes back at the next load, before the folder is made private', { plugins: [CALLS] }, async ($, on) => {
    const seen = await session($, on, { files: { [MIRROR]: text({ enabled: true }) } })
    expect(seen.files.get(IGNORE)).toBe(IGNORE_ALL)
    expect(folderCalls(seen)).toEqual([READ_SETTING, READ_IGNORE, WRITE_IGNORE, CHMOD, WRITE_READING, ...FIND_COPIES])
  })

  test('a damaged ignore file is written again at the next load, and nobody is told to fix it', async ($, on) => {
    const seen = await session($, on, { files: { [MIRROR]: text({ enabled: true }), [IGNORE]: 'node_modules/\n' } })
    expect(seen.files.get(IGNORE)).toBe(IGNORE_ALL)
    expect(seen.logs.filter(line => line.includes('.gitignore'))).toEqual([])
  })

  test('a folder removed in the session gets its ignore file back before the next private file lands', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    removeFolder(seen, DATA)
    const from = seen.writes.length
    await begin($)
    await arm($, { continuation_prompt: 'the second handoff' })
    expect(seen.files.get(IGNORE)).toBe(IGNORE_ALL)
    expect(seen.files.get(COPY)).toContain('<continuation>\nthe second handoff')
    const landed = seen.writes.slice(from).map(write => write.path)
    expect(landed.indexOf(IGNORE)).toBeGreaterThanOrEqual(0)
    expect(landed.indexOf(IGNORE)).toBeLessThan(landed.indexOf(COPY))
  })

  test('an ignore file that already holds * is not written again', { plugins: [CALLS] }, async ($, on) => {
    const seen = await everyFile($, on, { files: { [IGNORE]: IGNORE_ALL } })
    expect(seen.logs.filter(line => line === WRITE_IGNORE)).toEqual([])
    expect(seen.files.get(IGNORE)).toBe(IGNORE_ALL)
  })

  // with no folder at all, there is no ignore file either.
  test('with no configuration folder, no ignore file is written', async ($, on) => {
    const seen = await start($, on, { env: {} })
    await switchLine($)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    expect([...seen.files.keys()].filter(path => path.endsWith('/.gitignore'))).toEqual([])
  })
})

// five per project, by count alone, in the project's own folder.
describe('the safety copies', () => {
  // three of the five newest are weeks old: a copy is kept by its place
  // among the newest, never dropped for its age.
  test("a session start keeps this project's five newest nonempty copies, however old, and leaves another project's alone", async ($, on) => {
    const mine = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(name => [`${STATE}/last-${name}.md`, OLD_TEXT]))
    const theirs = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${DATA}/projects/other/last-x${i}.md`, OLD_TEXT]))
    const ages = { a: 99, b: 98, c: 60, d: 50, e: 40, f: 5, g: 1 }
    const mtimes = {
      ...Object.fromEntries(Object.entries(ages).map(([name, age]) => [`${STATE}/last-${name}.md`, (100 - age) * DAY])),
      ...Object.fromEntries(Object.keys(theirs).map(path => [path, DAY])),
    }
    const seen = await session($, on, { now: 100 * DAY, files: { ...mine, ...theirs }, mtimes })
    const kept = Object.keys(mine).filter(path => seen.files.get(path) !== '')
    expect(kept).toEqual(['c', 'd', 'e', 'f', 'g'].map(name => `${STATE}/last-${name}.md`))
    expect(changed(seen, theirs)).toEqual([])
  })

  test('arming saves the copy in the project\'s folder, and a hand-back names its full path', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    expect(seen.files.get(COPY)).toContain(`<continuation>\n${NEXT}\n</continuation>`)
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    expect(seen.logs).toContain(`Both prompts are also in ${COPY}.`)
  })
})

// the files a status line and the operator's own SessionStart hook read.
describe('the readings, the clear mark and the /goal log', () => {
  test('each main turn end writes the context reading in the project\'s folder', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    await end($, await begin($))
    expect(JSON.parse(seen.files.get(READING) ?? 'null')).toMatchObject({ sessionId: SESSION_ID, tokens: 412_000, window: 1_000_000, percent: 41 })
  })

  test('a clear crossing writes the clear mark there, and a /clear that is refused marks that mark refused', async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'refused'
    await armedClear($)
    await settle($, () => seen.submits.length === 1)
    const mark = JSON.parse(seen.files.get(MARK) ?? '{}') as Record<string, unknown>
    expect(Object.keys(mark).sort()).toEqual(['refusedAt', 'root', 'sessionId'])
    expect(mark.sessionId).toBe(SESSION_ID)
    expect(mark.root).toBe(ROOT)
  })

  test('a turn that went on after its arm is recorded in the /goal log there, and the transcript names it', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    await stop($)
    await use($)
    expect((seen.files.get(RECORD) ?? '').split('\n').filter(line => line !== '')).toHaveLength(1)
    expect(seen.logs.some(line => line.startsWith('a turn with an armed handoff went on') && line.endsWith(`Record: ${RECORD}.`))).toBe(true)
  })

  // with no folder the writers keep nothing, and say nothing of it: the
  // safety copies, the clear mark and its refused mark. the /goal log's line
  // says why it has no record, and the transcript's one line is the
  // folder's. a process's session start ends with its reading and copies:
  // a failure of theirs there is for the engine to report, not a line here
  // (a cleared conversation's reading is the next test's).
  test('with no folder at all, no writer says it failed, the handoff goes on, and the /goal log says why it has no record', { plugins: [CALLS] }, async ($, on) => {
    const seen = await start($, on, { env: {} })
    seen.clear = 'refused'
    expect((await armedClear($)).deny).toBeUndefined()
    await settle($, () => seen.submits.length === 1)
    await begin($)
    expect((await arm($)).deny).toBeUndefined()
    await stop($)
    expect(await use($)).toContain('your turn went on after you armed the handoff')
    expect(seen.logs.filter(line => line.startsWith('could not '))).toEqual([])
    expect(seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on') && line.endsWith(' The record could not be written: auto-handoff keeps no files.'))).toHaveLength(1)
    expect(seen.logs.filter(line => line.startsWith('auto-handoff keeps no files'))).toHaveLength(1)
    expect(seen.logs.filter(line => line.startsWith('fs.'))).toEqual([])
  })

  // the cleared conversation's start writes a reading for its id: with no
  // folder it keeps none, says nothing of it, and the continuation arrives.
  test('with no folder at all, a handoff by clear reaches the cleared conversation, and no writer says it failed', async ($, on) => {
    const seen = await start($, on, { env: {} })
    seen.clear = 'hangs'
    expect((await armedClear($)).deny).toBeUndefined()
    await seen.finishClear()
    expect(seen.ends).toEqual(['clear'])
    expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
    expect(seen.logs.filter(line => line.startsWith('could not '))).toEqual([])
  })

  // the mark only costs itself: the /clear is still asked for, and the
  // cleared conversation gets the continuation.
  test('a clear mark that cannot be written is said once in the transcript, and the handoff goes on', { plugins: [MARK_DENIED] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'hangs'
    expect((await armedClear($)).deny).toBeUndefined()
    await seen.finishClear()
    expect(seen.files.has(MARK)).toBe(false)
    expect(seen.logs.filter(line => line.startsWith(`could not write the handoff's clear mark in ${STATE}: `))).toHaveLength(1)
    expect(seen.ends).toEqual(['clear'])
    expect(seen.submits[0]?.startsWith(CLEARED)).toBe(true)
  })
})
