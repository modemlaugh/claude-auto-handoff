import { describe, expect, test } from 'claude-code/testing'
import type { Seen } from './harness'
import {
  OWN, HINT, NEXT, ROOT, SETTING, SESSION_ID, START, VERIFIED_ON, RECORD, GOAL, SET_ASIDE, settingText, session, arm, begin,
  end, OPERATOR, command, typed, prompt, SUBAGENT, use, stop, HOLD, settle, flush, subagentBegins
} from './harness'

describe("the /goal's check at an armed turn end", () => {
  function records(seen: Seen): Record<string, unknown>[] {
    const text = seen.files.get(RECORD) ?? ''
    return text.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as Record<string, unknown>)
  }

  const WENT_ON = 'your turn went on after you armed the handoff'

  test('set aside while a handoff is armed in the turn, so the turn ends and the handoff crosses', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    const turnId = await begin($)
    await arm($)
    const ended = await stop($)
    expect(ended.block).toBeUndefined()
    expect(ended.stopReason).toBe('not met')
    expect(seen.logs).toContain(SET_ASIDE)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits.some(text => text.endsWith(NEXT))).toBe(true)
  })

  test("an arm after a subagent's turn started, in a turn the goal sent back, crosses at the turn's end", async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    const turnId = await begin($)
    // the goal sends claude back: the turn goes on under the same id.
    expect((await stop($)).block).toBe(GOAL)
    // a background subagent's run starts inside the main turn.
    await subagentBegins($)
    await arm($)
    expect((await stop($)).block).toBeUndefined()
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.logs.some(line => line.includes('dropped a stale handoff'))).toBe(false)
  })

  test('with no handoff armed in the running turn, the check stays', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    expect((await stop($)).block).toBe(GOAL)
    // armed in a turn that is no longer the running one.
    await arm($)
    await begin($)
    expect((await stop($)).block).toBe(GOAL)
    expect(seen.logs).not.toContain(SET_ASIDE)
  })

  test("another hook's block passes", async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    for (const block of [
      'lint failed: 3 errors',
      '[lint] 3 errors',
      'see [the docs]: 3 errors',
      '[ci] 2 checks failed.\nFix [lint]: unused import',
      '[ci] 2 checks failed. Fix [lint]: unused import',
    ]) {
      seen.stopBlock = block
      expect((await stop($)).block).toBe(block)
    }
    expect(seen.logs).not.toContain(SET_ASIDE)
  })

  test('a condition with brackets of its own is still the goal', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = '[tests pass [all of them]]: two fail.'
    await begin($)
    await arm($)
    expect((await stop($)).block).toBeUndefined()
  })

  test("claude's own handoff, with auto-handoff now off, leaves the check alone", async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    // another session of the project turns it off.
    seen.files.set(SETTING, settingText(false))
    expect((await stop($)).block).toBe(GOAL)
  })

  test("the operator's handoff, with auto-handoff off, sets the check aside", async ($, on) => {
    const seen = await session($, on, { off: true })
    seen.stopBlock = GOAL
    await typed($)
    await begin($)
    await arm($)
    expect((await stop($)).block).toBeUndefined()
  })

  test("a subagent's turn end is left alone", async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    expect((await stop($, false, 'agent-1')).block).toBe(GOAL)
  })

  test('a session with no person at the prompt leaves the check alone', async ($, on) => {
    const seen = await session($, on, { isInteractive: false })
    seen.stopBlock = GOAL
    await begin($)
    expect((await stop($)).block).toBe(GOAL)
  })

  test('each check in the armed turn is set aside, and the turn going on between them is noted', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    expect((await stop($)).block).toBeUndefined()
    // another Stop hook sent claude back, outside the mod's view, and claude
    // ended its turn again.
    expect((await stop($)).block).toBeUndefined()
    expect(seen.logs.filter(line => line === SET_ASIDE)).toHaveLength(2)
    expect(seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on'))).toHaveLength(1)
    // said once per turn: a tool call after that says nothing more.
    expect(await use($)).not.toContain(WENT_ON)
    expect(records(seen)).toHaveLength(1)
  })

  test("the turn's end right after the check was set aside verifies the path on this version", async ($, on) => {
    const seen = await session($, on, { version: '2.1.292' })
    seen.stopBlock = GOAL
    await seen.clock.advance(5)
    const turnId = await begin($)
    await arm($)
    await stop($)
    await end($, turnId)
    // the session that verified it: the store is shared by every session of
    // the plugin, and a canary takes only its own session's record.
    expect(seen.store.get('goal-path')).toEqual({ verifiedOn: '2.1.292', verifiedAt: START + 5, verifiedIn: SESSION_ID })
    expect(seen.logs).toContain(
      "the /goal support is verified on Claude Code 2.1.292: setting a /goal's check aside ended the turn.",
    )
  })

  test('verified again on the same version, the transcript says nothing', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    const turnId = await begin($)
    await arm($)
    await stop($)
    await end($, turnId)
    expect((seen.store.get('goal-path') as { verifiedOn: string }).verifiedOn).toBe(VERIFIED_ON)
    expect(seen.logs.some(line => line.startsWith('the /goal support is verified'))).toBe(false)
  })

  test('no verification without a check set aside, after the turn went on, or at an end other than an answer', async ($, on) => {
    const seen = await session($, on)
    let turnId = await begin($)
    await arm($)
    await stop($)
    await end($, turnId)
    // set aside only at the second turn end, after the turn went on.
    turnId = await begin($)
    await arm($)
    await stop($)
    await use($)
    seen.stopBlock = GOAL
    await stop($)
    await end($, turnId)
    turnId = await begin($)
    await arm($)
    await stop($)
    await end($, turnId, 'error')
    expect(seen.store.has('goal-path')).toBe(false)
  })

  test('a turn end the set-aside no longer covers still counts, so the turn is not verified', async ($, on) => {
    const seen = await session($, on, { version: '2.1.292' })
    seen.stopBlock = GOAL
    const turnId = await begin($)
    await arm($)
    await stop($)
    // the turn went on (another stop hook sent claude back); then auto-handoff
    // went off, which cancels claude's own arm.
    await command($, 'off')
    await stop($)
    await end($, turnId)
    expect((seen.store.get('goal-path') as { verifiedOn?: string } | undefined)?.verifiedOn).not.toBe('2.1.292')
  })

  test('a set-aside the turn went on past is not verified, even with no later turn end', async ($, on) => {
    const seen = await session($, on, { version: '2.1.292' })
    seen.stopBlock = GOAL
    const turnId = await begin($)
    await arm($)
    await stop($)
    await use($)
    await end($, turnId)
    // the version note keeps notedOn in the store; the path is not verified.
    expect((seen.store.get('goal-path') as { verifiedOn?: string } | undefined)?.verifiedOn).not.toBe('2.1.292')
  })

  test('a tool call after the check was set aside: noted once, in the transcript, the record and to claude', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    const turnId = await begin($)
    await arm($)
    await stop($)
    const note = await use($)
    expect(note).toContain(WENT_ON)
    expect(note).toContain("If it was your /goal's message")
    expect(note).toContain("follow the handoff skill's /goal step")
    expect(seen.logs).toContain(
      "a turn with an armed handoff went on after a turn end (Claude Code 2.1.291): the mod had set a /goal's check aside there. " +
        'Another Stop hook may have sent Claude back. If a /goal did, the way Claude Code passes its check to plugins has changed. ' +
        `Record: ${RECORD}.`,
    )
    expect(records(seen)).toEqual([{ at: new Date(START).toISOString(), version: VERIFIED_ON, turnId, saw: 'dropped' }])
    expect(await use($)).not.toContain(WENT_ON)
    expect(records(seen)).toHaveLength(1)
  })

  // claude code runs read-only tool calls at once, so two results can come
  // together: the note goes on one, and the record gets one line.
  test('two tool results at once after the check was set aside: noted once', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    await stop($)
    const notes = await Promise.all([use($), use($)])
    expect(notes.filter(note => note.includes(WENT_ON))).toHaveLength(1)
    expect(seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on'))).toHaveLength(1)
    expect(records(seen)).toHaveLength(1)
  })

  test('noted when the mod saw no block, or let another block through', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    await stop($)
    expect(await use($)).toContain(WENT_ON)
    expect(seen.logs.some(line => line.includes('(Claude Code 2.1.291): the mod saw no block there.'))).toBe(true)
    seen.stopBlock = 'lint failed:\n3 errors'
    await begin($)
    await arm($)
    await stop($)
    expect(await use($)).toContain(WENT_ON)
    expect(seen.logs.some(line => line.includes(`the mod let another hook's block through there: "lint failed: 3 errors".`))).toBe(true)
    expect(records(seen).map(one => [one.saw, one.block])).toEqual([
      ['none', undefined],
      ['passed', 'lint failed: 3 errors'],
    ])
  })

  test('a long block is quoted in part', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = `lint: ${'x'.repeat(300)}`
    await begin($)
    await arm($)
    await stop($)
    await use($)
    expect(records(seen)[0]?.block).toBe(`lint: ${'x'.repeat(154)}`)
  })

  test('background work at the turn end: the turn may go on, and nothing is noted', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    await stop($, true)
    expect(await use($)).not.toContain(WENT_ON)
    expect(seen.files.has(RECORD)).toBe(false)
  })

  test('input delivered into the turn after its end explains the turn going on', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    const turnId = await begin($)
    await arm($)
    await stop($)
    await prompt($, { kind: 'task-notification' }, 'the build finished', turnId)
    expect(await use($)).not.toContain(WENT_ON)
    // a later turn end with nothing delivered is watched again.
    await stop($)
    expect(await use($)).toContain(WENT_ON)
  })

  test('input refused at the door explains nothing', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    const turnId = await begin($)
    await arm($)
    await stop($)
    await prompt($, OPERATOR, 'DROP this one', turnId)
    expect(await use($)).toContain(WENT_ON)
  })

  test("the mod's own tools are not the turn going on, and a re-arm keeps the watch", async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    await stop($)
    const rearmed = await arm($)
    expect(rearmed.context?.join('\n') ?? '').not.toContain(WENT_ON)
    expect(seen.files.has(RECORD)).toBe(false)
    expect(await use($)).toContain(WENT_ON)
  })

  test('a second turn end with no tool call between is noted in the transcript and the record', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    await stop($)
    await stop($)
    expect(seen.logs.some(line => line.startsWith('a turn with an armed handoff went on'))).toBe(true)
    expect(records(seen)).toHaveLength(1)
  })

  test('a tool call before any turn end is not noted', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    expect(await use($)).not.toContain(WENT_ON)
    expect(seen.files.has(RECORD)).toBe(false)
  })

  test('the watch ends with its turn', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await stop($)
    await end($, turnId)
    await begin($)
    expect(await use($)).not.toContain(WENT_ON)
    await stop($)
    expect(await use($)).not.toContain(WENT_ON)
  })

  test('a record that cannot be written is said so, and claude is still told', async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    await stop($)
    expect(await use($)).toContain(WENT_ON)
    // the test engine words a failed write its own way; the line names the failure.
    const said = seen.logs.find(line => line.startsWith('a turn with an armed handoff went on'))
    expect(said).toContain('. The record could not be written: ')
    expect(said).not.toContain('Record: ')
  })

  const DROPPED = 'Your handoff did not cross:'

  test("a handoff dropped at a turn end where its goal's check was set aside: claude is told, so the run goes on", async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    expect((await stop($)).block).toBeUndefined()
    // the engine ends the turn under an id the mod never saw start.
    await end($, 'turn-unseen')
    expect(seen.compacts).toEqual([])
    expect(seen.logs.some(line => line.includes('dropped a stale handoff'))).toBe(true)
    // held a few seconds, as any message from a turn end, then sent.
    await flush($)
    expect(seen.submits).toEqual([])
    await seen.clock.advance(HOLD)
    await settle($, () => seen.submits.length > 0)
    expect(seen.submits).toHaveLength(1)
    expect(seen.submits[0]?.startsWith(DROPPED)).toBe(true)
    // the message's turn arms again, and that handoff crosses.
    const again = await begin($, seen.submits[0] ?? '')
    await arm($)
    expect((await stop($)).block).toBeUndefined()
    await end($, again)
    expect(seen.compacts).toEqual([OWN])
  })

  test("a handoff dropped where no goal's check was set aside tells claude nothing", async ($, on) => {
    const seen = await session($, on)
    await begin($)
    await arm($)
    // a turn end with no block: nothing to set aside.
    expect((await stop($)).block).toBeUndefined()
    await end($, 'turn-unseen')
    expect(seen.logs.some(line => line.includes('dropped a stale handoff'))).toBe(true)
    await seen.clock.advance(HOLD)
    await flush($)
    expect(seen.submits).toEqual([])
  })

  test('a turn that started after the set-aside keeps its id when that handoff is dropped, and takes the message', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = GOAL
    await begin($)
    await arm($)
    await stop($)
    // input the engine dequeued as the turn ended starts the next turn first.
    await begin($, 'a prompt')
    await end($, 'turn-unseen')
    expect(await use($)).toContain(DROPPED)
    expect((await arm($)).deny).toBeUndefined()
  })
})

describe('the version trip-wire', () => {
  const LINE = (on: string, runs: string) =>
    `the /goal support was last verified on Claude Code ${on}, and this session runs ${runs}. ` +
    "It is verified again at the next handoff that sets a /goal's check aside and crosses."

  test('on the version the path was verified on, nothing is said', async ($, on) => {
    const seen = await session($, on)
    expect(seen.logs).toEqual([])
    expect(await use($)).toBe('')
  })

  test('on another version, the transcript says so, and claude is told once for that version', async ($, on) => {
    const seen = await session($, on, { version: '2.1.292' })
    expect(seen.logs).toEqual([LINE(VERIFIED_ON, '2.1.292')])
    const note = await use($)
    expect(note).toContain(`The path was last verified on Claude Code ${VERIFIED_ON}, and this session runs 2.1.292.`)
    expect(note).toContain('Tell the operator in one line, once.')
    expect(seen.store.get('goal-path')).toEqual({ verifiedOn: VERIFIED_ON, verifiedAt: 0, notedOn: '2.1.292' })
    expect(await use($)).toBe('')
    // the next session on that version: the transcript line again, no note.
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    expect(seen.logs.filter(line => line === LINE(VERIFIED_ON, '2.1.292'))).toHaveLength(2)
    expect(await use($)).toBe('')
  })

  test('two tool results at once: claude is told once', async ($, on) => {
    await session($, on, { version: '2.1.292' })
    const notes = await Promise.all([use($), use($)])
    expect(notes.filter(note => note.includes('Tell the operator in one line, once.'))).toHaveLength(1)
  })

  test("the store's later check replaces the version this code was built on", async ($, on) => {
    const seen = await session($, on, { version: '2.1.295', store: { 'goal-path': { verifiedOn: '2.1.295', verifiedAt: 7 } } })
    expect(seen.logs).toEqual([])
    seen.version = '2.1.296'
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    expect(seen.logs).toEqual([LINE('2.1.295', '2.1.296')])
    expect(await use($)).toContain('last verified on Claude Code 2.1.295, and this session runs 2.1.296')
    expect(seen.store.get('goal-path')).toEqual({ verifiedOn: '2.1.295', verifiedAt: 7, notedOn: '2.1.296' })
  })

  test('the version note keeps the session the path was verified in', async ($, on) => {
    const seen = await session($, on, { version: '2.1.296', store: { 'goal-path': { verifiedOn: '2.1.295', verifiedAt: 7, verifiedIn: 'session-0' } } })
    expect(await use($)).toContain('last verified on Claude Code 2.1.295, and this session runs 2.1.296')
    // the note rewrites the record: the session that verified the path stays
    // named, so a canary run still finds the record its own session wrote.
    expect(seen.store.get('goal-path')).toEqual({ verifiedOn: '2.1.295', verifiedAt: 7, verifiedIn: 'session-0', notedOn: '2.1.296' })
  })

  test('a store record that does not read counts as none', async ($, on) => {
    const seen = await session($, on, { version: '2.1.292', store: { 'goal-path': 'garbled' } })
    expect(seen.logs).toEqual([LINE(VERIFIED_ON, '2.1.292')])
  })

  test('a store record with fields of the wrong kind counts as none', async ($, on) => {
    const seen = await session($, on, { version: '2.1.292', store: { 'goal-path': { verifiedOn: 7, verifiedAt: 'x' } } })
    expect(seen.logs).toEqual([LINE(VERIFIED_ON, '2.1.292')])
  })

  test('with no version to read, the trip-wire stays quiet', async ($, on) => {
    const seen = await session($, on, { version: null })
    expect(seen.logs).toEqual([])
    expect(await use($)).toBe('')
  })

  test("a subagent's tool call does not take the note", async ($, on) => {
    const seen = await session($, on, { version: '2.1.292' })
    const used = await $.tool.call({ tool: 'Read', file_path: '/projects/demo/README.md', ...SUBAGENT })
    expect(used.context ?? []).toEqual([])
    expect(await use($)).toContain('this session runs 2.1.292')
    expect(seen.store.get('goal-path')).toMatchObject({ notedOn: '2.1.292' })
  })
})
