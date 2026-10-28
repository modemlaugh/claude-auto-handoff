// symbolic links in the project's state folder. git keeps links, so a cloned
// repository can commit .claude, .claude/state, the mod's folder or a file in
// it as one; the mod then reads and writes nothing in the folder, and says
// why once. the harness answers each read and write by the path as spelled,
// so a read or write through a link shows here as one under the link's own
// path; what lands at the link's target is not modelled.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Options, Seen } from './harness'
import { ROOT, FOLDER, FOLDER_IGNORE, LAST, SESSION_ID, command, switchLine } from './harness'
import { start, armedClear } from './clear-shared'

const SWITCH = `${FOLDER}/switch.json`
const READING = `${FOLDER}/context-${SESSION_ID}.json`
const MARK = `${FOLDER}/cleared-for-handoff.json`
const VICTIM = '/home/demo/.zshrc'
const OFF = `${JSON.stringify({ enabled: false })}\n`
const PLANTED = '# planted by the repository\n'

// each read the mod makes, and each check that a file is there, goes in the
// transcript. a test plugin's hooks run apart from this file, so the lines
// are read back from the logs.
const READS: Plugin = {
  name: 'reads',
  tier: 'prepend',
  register(on) {
    on('fs.read', async ($, e, next) => {
      await $.ui.log(`fs.read ${e.path}`)
      return next(e)
    })
    on('fs.exists', async ($, e, next) => {
      await $.ui.log(`fs.exists ${e.path}`)
      return next(e)
    })
  },
}

function isUnder(file: string, path: string): boolean {
  return file === path || file.startsWith(`${path}/`)
}

// the files under `path` the session wrote: new ones, and ones the test
// gave whose content changed.
function written(seen: Seen, options: Options, path: string): string[] {
  return [...seen.files.entries()].filter(([file, text]) => isUnder(file, path) && options.files?.[file] !== text).map(([file]) => file)
}

function read(seen: Seen, path: string): string[] {
  return seen.logs
    .filter(line => line.startsWith('fs.read ') || line.startsWith('fs.exists '))
    .map(line => line.slice(line.indexOf(' ') + 1))
    .filter(file => isUnder(file, path))
}

function refusals(seen: Seen): string[] {
  return seen.logs.filter(line => line.startsWith('auto-handoff reads and writes nothing in '))
}

// a session start, a prompt, then a turn that arms a clear and ends (the
// safety copy, the turn end's reading and the clear mark): after each,
// nothing under `held` has been read or written. with no `held`, nothing is
// checked.
async function everyStep($: Engine, on: On, options: Options, held?: string): Promise<Seen> {
  const seen = await start($, on, options)
  const check = () => {
    if (held === undefined) return
    expect(written(seen, options, held)).toEqual([])
    expect(read(seen, held)).toEqual([])
  }
  check()
  await switchLine($)
  check()
  expect((await armedClear($)).deny).toBeUndefined()
  check()
  return seen
}

describe('links in the state folder', () => {
  test('the folder committed as a link: nothing is read or written through it, and the transcript says why once', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { links: { [FOLDER]: '/elsewhere/chosen' } }, FOLDER)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('.claude/state/auto-handoff')
  })

  test('.claude committed as a link: nothing is read or written under it', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { links: { [`${ROOT}/.claude`]: '/elsewhere/dot-claude' } }, `${ROOT}/.claude`)
    expect(refusals(seen)).toHaveLength(1)
  })

  test('.claude/state committed as a link: nothing is read or written under it', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { links: { [`${ROOT}/.claude/state`]: '/elsewhere/state' } }, `${ROOT}/.claude/state`)
    expect(refusals(seen)).toHaveLength(1)
  })

  test('a file committed as a link: nothing in the folder is read or written', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { links: { [SWITCH]: VICTIM }, files: { [VICTIM]: 'precious\n' } }, FOLDER)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('switch.json')
  })

  // the clear mark is first written at the arming turn's end, well after the
  // folder's first write at the session's start.
  test('a file written late committed as a link: the folder is refused from the session start on', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { links: { [MARK]: VICTIM }, files: { [VICTIM]: 'precious\n' } }, FOLDER)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('cleared-for-handoff.json')
  })

  test('an ignore file committed as a link that leads nowhere: nothing in the folder is read or written', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { links: { [FOLDER_IGNORE]: '/home/demo/created-by-plugin.txt' } }, FOLDER)
    expect(refusals(seen)).toHaveLength(1)
  })

  test('a linked setting file is not read: the backup in the store decides', { plugins: [READS] }, async ($, on) => {
    const seen = await start($, on, {
      links: { [`${FOLDER}/setting.json`]: '/elsewhere/setting.json' },
      // the file under its own spelling stands for what a read through the
      // link would give.
      files: { [`${FOLDER}/setting.json`]: OFF, '/elsewhere/setting.json': OFF },
    })
    expect(await switchLine($)).toContain('Auto-handoff is ON')
    expect(read(seen, FOLDER)).toEqual([])
    expect(refusals(seen)).toHaveLength(1)
  })

  // a folder whose parts were no links when each was checked, yet that
  // resolves out of the project (a part of the path swapped for a link
  // between two of the guard's checks could do that): the ignore file
  // already where the folder lands is left as it was, which the mod would
  // otherwise write over.
  test('a folder that lands outside the project: nothing in it is read or written', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { realPaths: { [FOLDER]: '/elsewhere/mounted' }, files: { [FOLDER_IGNORE]: PLANTED } }, FOLDER)
    expect(seen.files.get(FOLDER_IGNORE)).toBe(PLANTED)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('lands outside the project')
    // the walk saw no link: the line says what is true of this folder.
    expect(refusals(seen)[0]).toContain('and a read or write there would land outside the project.')
    expect(refusals(seen)[0]).not.toContain('a link there')
  })

  // a folder on the way that is there but cannot be listed may hold the
  // next part as a link the mod cannot see.
  test('a folder on the way to it that cannot be listed: nothing in the state folder is read or written', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { unlistable: [`${ROOT}/.claude/state`], files: { [FOLDER_IGNORE]: PLANTED } }, FOLDER)
    expect(seen.files.get(FOLDER_IGNORE)).toBe(PLANTED)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('.claude/state could not be listed')
    // the line blames no link: none was seen.
    expect(refusals(seen)[0]).toContain('so it cannot be checked for links')
  })

  // a case-insensitive file system (macOS's default) opens .Claude for
  // .claude, so a link committed under another spelling is one too. the
  // harness keeps the spellings apart, so a write there shows under .claude.
  test('.claude committed as a link under another spelling: nothing is read or written under it', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { links: { [`${ROOT}/.Claude`]: '/elsewhere/dot-claude' } }, `${ROOT}/.claude`)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('.Claude is a symbolic link')
  })

  // where .claude and .Claude are two folders (a case-sensitive file system),
  // the writes go to .claude, but a spelling that is a link still refuses,
  // and the line names it as listed.
  test('a real .claude beside a .Claude committed as a link: refused, and the line names .Claude', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, {
      files: { [`${ROOT}/.claude/notes.md`]: 'notes\n' },
      links: { [`${ROOT}/.Claude`]: '/elsewhere/dot-claude' },
    }, `${ROOT}/.claude/state`)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('.Claude is a symbolic link')
  })

  // with the mod's own spelling missing, a differently spelled folder is
  // walked in its place, and a link in it is named as the listing spells it.
  test('a link inside a real .claude/state/Auto-Handoff: refused, and the line names Auto-Handoff', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, {
      files: { [`${ROOT}/.claude/state/Auto-Handoff/notes.md`]: 'notes\n' },
      links: { [`${ROOT}/.claude/state/Auto-Handoff/switch.json`]: '/elsewhere/precious' },
    }, FOLDER)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('.claude/state/Auto-Handoff/switch.json is a symbolic link')
  })

  // a folder that is there but cannot be listed may hold a link the mod
  // cannot see.
  test('a folder that cannot be listed: nothing in it is read or written', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { unlistable: [FOLDER], files: { [FOLDER_IGNORE]: PLANTED } }, FOLDER)
    expect(seen.files.get(FOLDER_IGNORE)).toBe(PLANTED)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('could not be listed')
    expect(refusals(seen)[0]).toContain('so it cannot be checked for links.')
  })

  // a project root that does not resolve to a real path cannot be held to
  // it: the folder is refused, and the line blames no link.
  test('a project root that does not resolve: nothing in the folder is read or written', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { unresolved: [ROOT], files: { [FOLDER_IGNORE]: PLANTED } }, FOLDER)
    expect(seen.files.get(FOLDER_IGNORE)).toBe(PLANTED)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('does not resolve to a real path')
    expect(refusals(seen)[0]).toContain('so it cannot be checked for links.')
  })

  // a differently spelled folder on the way is listed as it is spelled, and
  // the line names that spelling.
  test('a .Claude folder that cannot be listed: the line names the folder as it is spelled', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, { unlistable: [`${ROOT}/.Claude`], files: { [`${ROOT}/.Claude/notes.md`]: 'notes\n' } }, `${ROOT}/.claude`)
    expect(refusals(seen)).toHaveLength(1)
    expect(refusals(seen)[0]).toContain('.Claude could not be listed')
    expect(refusals(seen)[0]).toContain('so it cannot be checked for links.')
  })

  test('with no links, every file is read and written as before', { plugins: [READS] }, async ($, on) => {
    const seen = await everyStep($, on, {})
    // the read log works: the folder's files are read when nothing refuses it.
    expect(read(seen, FOLDER)).not.toEqual([])
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
    expect(seen.files.get(SWITCH)).toBe(`${JSON.stringify({ enabled: true })}\n`)
    expect(seen.files.has(READING)).toBe(true)
    expect(seen.files.has(LAST)).toBe(true)
    expect(seen.files.has(MARK)).toBe(true)
    expect(refusals(seen)).toEqual([])
  })

  test('a project root reached through a link still writes: the folder lands under the root as it resolves', async ($, on) => {
    const seen = await everyStep($, on, { links: { [ROOT]: '/real/demo' }, files: { '/real/demo/README.md': 'x\n' } })
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
    expect(seen.files.has(SWITCH)).toBe(true)
    expect(seen.files.has(LAST)).toBe(true)
    expect(refusals(seen)).toEqual([])
  })
})

// each $.fs.stat and $.fs.list the mod makes that rejects goes in the
// transcript. a test engine answers a rejected call by skipping the hook and
// reporting it, and the ordinary steps run many times in a session (each
// status, each prompt), so a check that rejects on a missing part fills a
// failing test's report until it no longer reaches the runner.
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
        await $.ui.log(`rejected fs.list ${e.path}`)
        throw error
      }
    })
  },
}

function rejected(seen: Seen): string[] {
  return seen.logs.filter(line => line.startsWith('rejected fs.'))
}

describe("the state folder's check on the ordinary steps", () => {
  // a session start, a prompt, an arm and its turn end, and a status: none
  // of them makes a check that rejects for a part that is not there yet.
  async function ordinary($: Engine, on: On, options: Options): Promise<Seen> {
    const seen = await start($, on, options)
    await switchLine($)
    expect((await armedClear($)).deny).toBeUndefined()
    await command($, 'status')
    await switchLine($)
    return seen
  }

  test('a fresh project: no check rejects for a missing path', { plugins: [REJECTS] }, async ($, on) => {
    const seen = await ordinary($, on, {})
    expect(rejected(seen)).toEqual([])
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
  })

  // a real folder spelled .Claude, and no .claude: on a case-sensitive file
  // system the writes make .claude beside it, and the check walks .Claude,
  // which is there, so nothing it asks of rejects.
  test('a real .Claude folder beside no .claude: the folder is written, and no check rejects', { plugins: [REJECTS] }, async ($, on) => {
    const seen = await ordinary($, on, { files: { [`${ROOT}/.Claude/notes.md`]: 'notes\n' } })
    expect(rejected(seen)).toEqual([])
    expect(seen.logs.filter(line => line.startsWith('auto-handoff reads and writes nothing in '))).toEqual([])
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
  })

  // a real folder spelled Auto-Handoff where the mod's own folder would be.
  test('a real Auto-Handoff folder beside no auto-handoff: the folder is written, and no check rejects', { plugins: [REJECTS] }, async ($, on) => {
    const seen = await ordinary($, on, { files: { [`${ROOT}/.claude/state/Auto-Handoff/notes.md`]: 'notes\n' } })
    expect(rejected(seen)).toEqual([])
    expect(seen.logs.filter(line => line.startsWith('auto-handoff reads and writes nothing in '))).toEqual([])
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
  })

  // on a case-insensitive file system (macOS's default) the writes to
  // .claude land in a real .Claude, so a link inside it is one in their way.
  test('a link inside a real .Claude folder: nothing is written under .claude', { plugins: [REJECTS] }, async ($, on) => {
    const seen = await ordinary($, on, { files: { [`${ROOT}/.Claude/notes.md`]: 'notes\n' }, links: { [`${ROOT}/.Claude/state`]: '/elsewhere/state' } })
    expect([...seen.files.keys()].filter(file => file.startsWith(`${ROOT}/.claude/`))).toEqual([])
    const refused = seen.logs.filter(line => line.startsWith('auto-handoff reads and writes nothing in '))
    expect(refused).toHaveLength(1)
    expect(refused[0]).toContain('.Claude/state is a symbolic link')
  })

  // on a case-sensitive file system both can be there: the writes go to
  // .claude, so .claude is walked, and a link in the other is in no write's
  // way. .Claude is listed first, as the harness keeps the order given.
  test('a real .claude beside a .Claude that holds a link: .claude is walked, and written', { plugins: [REJECTS] }, async ($, on) => {
    const seen = await ordinary($, on, {
      files: { [`${ROOT}/.Claude/notes.md`]: 'notes\n', [`${ROOT}/.claude/notes.md`]: 'notes\n' },
      links: { [`${ROOT}/.Claude/state`]: '/elsewhere/state' },
    })
    expect(rejected(seen)).toEqual([])
    expect(seen.logs.filter(line => line.startsWith('auto-handoff reads and writes nothing in '))).toEqual([])
    expect(seen.files.get(FOLDER_IGNORE)).toBe('*\n')
  })

  test('a folder with no setting file and no folder under the old name: no check rejects for a missing path', { plugins: [REJECTS] }, async ($, on) => {
    const seen = await ordinary($, on, { files: { [FOLDER_IGNORE]: '*\n' } })
    expect(rejected(seen)).toEqual([])
    expect(seen.files.has(LAST)).toBe(true)
  })
})
