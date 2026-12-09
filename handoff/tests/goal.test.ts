import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Seen } from './harness'
import {
  OWN, HINT, NEXT, ROOT, SESSION_ID, START, VERIFIED_ON, RECORD, GOAL, SET_ASIDE, TRANSCRIPT, offElsewhere, session, arm, begin,
  end, OPERATOR, command, typed, prompt, SUBAGENT, use, stop, HOLD, settle, flush, subagentBegins, goalRow, enclosed
} from './harness'

describe("the /goal's check at an armed turn end", () => {
  function records(seen: Seen): Record<string, unknown>[] {
    const text = seen.files.get(RECORD) ?? ''
    return text.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as Record<string, unknown>)
  }

  const WENT_ON = 'your turn went on after you armed the handoff'

  // a live /goal: its record in the transcript, and its check at each turn
  // end, the condition in brackets.
  function goalChecks(seen: Seen, block = GOAL) {
    seen.stopBlock = block
    seen.files.set(TRANSCRIPT, goalRow('set', /^\[(.*)\]: /.exec(block)?.[1] ?? ''))
  }

  test("another hook's block in the goal's shape passes when the transcript holds no live goal, and verifies nothing", async ($, on) => {
    const seen = await session($, on, { version: '2.1.292' })
    seen.stopBlock = '[tests]: 3 failing; fix them before stopping'
    const turnId = await begin($)
    await arm($)
    expect((await stop($)).block).toBe(seen.stopBlock)
    expect(seen.logs).not.toContain(SET_ASIDE)
    await end($, turnId)
    expect(seen.store.get('goal-path')).toBeUndefined()
  })

  test("a block in the goal's shape whose condition is not the live goal's passes", async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
    seen.stopBlock = '[tests]: 3 failing; fix them before stopping'
    await begin($)
    await arm($)
    expect((await stop($)).block).toBe(seen.stopBlock)
    expect(seen.logs).not.toContain(SET_ASIDE)
  })

  for (const [what, rows] of [
    ['met', [goalRow('set', 'a.txt and b.txt exist in this folder'), goalRow('achieved', 'a.txt and b.txt exist in this folder')]],
    ['cleared', [goalRow('set', 'a.txt and b.txt exist in this folder'), goalRow('cleared', 'a.txt and b.txt exist in this folder')]],
    ['of a shape the mod does not know', ['{"type":"attachment","attachment":{"type":"goal_status","met":false,"condition":"a.txt and b.txt exist in this folder","verdict":"x"}}']],
  ] as const) {
    test(`the goal's block passes when the latest goal record is ${what}`, async ($, on) => {
      const seen = await session($, on)
      seen.stopBlock = GOAL
      seen.files.set(TRANSCRIPT, rows.join('\n'))
      await begin($)
      await arm($)
      expect((await stop($)).block).toBe(GOAL)
      expect(seen.logs).not.toContain(SET_ASIDE)
    })
  }

  test("the goal's block passes when the transcript cannot be read", async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
    seen.isProcessBroken = true
    await begin($)
    await arm($)
    expect((await stop($)).block).toBe(GOAL)
  })

  test('set aside while a handoff is armed in the turn, so the turn ends and the handoff crosses', async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
    const turnId = await begin($)
    await arm($)
    const ended = await stop($)
    expect(ended.block).toBeUndefined()
    expect(ended.stopReason).toBe('not met')
    expect(seen.logs).toContain(SET_ASIDE)
    await end($, turnId)
    expect(seen.compacts).toEqual([OWN])
    expect(seen.submits.some(text => text.endsWith(enclosed(NEXT)))).toBe(true)
  })

  test("an arm after a subagent's turn started, in a turn the goal sent back, crosses at the turn's end", async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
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
    goalChecks(seen)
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
    // each block, with no live goal, then with a live goal whose condition is
    // what a looser pattern reads from it: a bracket anywhere, or one tag's
    // bracket on to another's. the block is still not the goal's check.
    for (const [block, readings] of [
      ['lint failed: 3 errors', []],
      ['[lint] 3 errors', ['lint']],
      ['see [the docs]: 3 errors', ['the docs']],
      ['[ci] 2 checks failed.\nFix [lint]: unused import', ['lint', 'ci] 2 checks failed.\nFix [lint']],
      ['[ci] 2 checks failed. Fix [lint]: unused import', ['lint', 'ci] 2 checks failed. Fix [lint']],
    ] as [string, string[]][]) {
      seen.files.delete(TRANSCRIPT)
      for (const condition of [null, ...readings]) {
        if (condition !== null) seen.files.set(TRANSCRIPT, goalRow('set', condition))
        seen.stopBlock = block
        expect((await stop($)).block).toBe(block)
      }
    }
    expect(seen.logs).not.toContain(SET_ASIDE)
  })

  test('a condition with brackets of its own is still the goal', async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen, '[tests pass [all of them]]: two fail.')
    await begin($)
    await arm($)
    expect((await stop($)).block).toBeUndefined()
  })

  test("claude's own handoff, with auto-handoff now off, leaves the check alone", async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
    await begin($)
    await arm($)
    // another session of the project turns it off.
    offElsewhere(seen)
    expect((await stop($)).block).toBe(GOAL)
  })

  test("the operator's handoff, with auto-handoff off, sets the check aside", async ($, on) => {
    const seen = await session($, on, { off: true })
    goalChecks(seen)
    await typed($)
    await begin($)
    await arm($)
    expect((await stop($)).block).toBeUndefined()
  })

  test("a subagent's turn end is left alone", async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
    await begin($)
    await arm($)
    expect((await stop($, false, 'agent-1')).block).toBe(GOAL)
  })

  test('a session with no person at the prompt leaves the check alone', async ($, on) => {
    const seen = await session($, on, { isInteractive: false })
    goalChecks(seen)
    await begin($)
    expect((await stop($)).block).toBe(GOAL)
  })

  test('each check in the armed turn is set aside, and the turn going on between them is noted', async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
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
    goalChecks(seen)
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
    goalChecks(seen)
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
    goalChecks(seen)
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
    goalChecks(seen)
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
    goalChecks(seen)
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
    goalChecks(seen)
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
    goalChecks(seen)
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

  // a live /goal whose condition is outside the shape the mod sets aside (a
  // bracket with no pair, a line break, brackets two deep): by design its
  // own check passes to claude at the arming turn's end, and the turn goes
  // on, so claude's next tool call is the turn going on. the note still says
  // so, and still points to the skill's /goal step; it does not say the mod
  // failed to do what it should, nor send the operator after a Claude Code
  // change, and neither does the transcript. a goal in the shape, whose check
  // the mod set aside and the turn went on anyway, is that case, and keeps
  // its note (above).
  async function ownCheckPassed($: Engine, on: On, condition: string) {
    const seen = await session($, on)
    seen.files.set(TRANSCRIPT, [goalRow('set', condition), goalRow('check', condition)].join('\n'))
    seen.stopBlock = `[${condition}]: not yet.`
    await begin($)
    await arm($)
    const result = await stop($)
    const note = await use($)
    return { seen, result, note }
  }

  const FALSE_CAUSE = /as it should|may have changed|has changed|Claude Code changed/

  for (const [shape, condition] of [
    ['a bracket with no pair', "the parser accepts '[' in names"],
    ['a line break', 'the build passes\nand the docs are updated'],
    ['brackets two deep', 'the list [a [b] c] is sorted'],
  ] as const) {
    test(`a live goal's own check that passes by design, its condition holding ${shape}: the note and the transcript name no Claude Code change`, async ($, on) => {
      const { seen, result, note } = await ownCheckPassed($, on, condition)
      expect(result.block).toBe(`[${condition}]: not yet.`)
      expect(seen.logs).not.toContain(SET_ASIDE)
      expect(note).toContain(WENT_ON)
      expect(note).toContain("follow the handoff skill's /goal step")
      expect(note).not.toMatch(FALSE_CAUSE)
      const wentOn = seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on after a turn end'))
      expect(wentOn).toHaveLength(1)
      expect(wentOn[0]).not.toMatch(FALSE_CAUSE)
    })
  }

  test("a live goal's own check that passes by design is not called another hook's block", async ($, on) => {
    const { seen } = await ownCheckPassed($, on, "the parser accepts '[' in names")
    const wentOn = seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on after a turn end'))
    expect(wentOn).toHaveLength(1)
    expect(wentOn[0]).not.toContain("another hook's block")
  })

  // a block in the goal's shape that passes because the mod could not tell
  // the /goal's state from the transcript: the read failed, or the last 20
  // rows that name the goal record's type all hold it inside other rows. by
  // design such a block passes (setGoalAside), and the turn goes on: nothing
  // in Claude Code changed, so neither the note nor the transcript says it
  // may have, nor that the mod failed to do what it should.
  for (const [what, unreadable] of [
    ['the transcript cannot be read', (seen: Seen) => seen.files.delete(TRANSCRIPT)],
    ['no command can run on the host', (seen: Seen) => (seen.isProcessBroken = true)],
    [
      'the last 20 rows that name the goal record all hold it nested',
      (seen: Seen) => {
        const nested = '{"type":"user","toolUseResult":{"attachment":{"type":"goal_status","met":false,"condition":"x"}}}'
        seen.files.set(TRANSCRIPT, [goalRow('set', 'a.txt and b.txt exist in this folder'), ...Array.from({ length: 20 }, () => nested)].join('\n'))
      },
    ],
  ] as const) {
    test(`a goal-shaped block that passes because ${what}: the note and the transcript name no Claude Code change`, async ($, on) => {
      const seen = await session($, on)
      goalChecks(seen)
      unreadable(seen)
      await begin($)
      await arm($)
      expect((await stop($)).block).toBe(GOAL)
      expect(seen.logs).not.toContain(SET_ASIDE)
      const note = await use($)
      expect(note).toContain(WENT_ON)
      expect(note).toContain("follow the handoff skill's /goal step")
      expect(note).not.toMatch(FALSE_CAUSE)
      const wentOn = seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on after a turn end'))
      expect(wentOn).toHaveLength(1)
      expect(wentOn[0]).not.toMatch(FALSE_CAUSE)
    })
  }

  // a latest goal record of a shape the mod does not know may mean the
  // record's format moved in Claude Code: there the note keeps its words.
  test("a goal-shaped block that passes because the latest goal record has a shape the mod does not know: the note keeps its alarm", async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
    seen.files.set(TRANSCRIPT, '{"type":"attachment","attachment":{"type":"goal_status","met":false,"condition":"a.txt and b.txt exist in this folder","verdict":"x"}}')
    await begin($)
    await arm($)
    expect((await stop($)).block).toBe(GOAL)
    const note = await use($)
    expect(note).toContain("the mod did not set it aside as it should.")
    expect(note).toContain('so Claude Code may have changed.')
  })

  // another hook's block that does not open with a bracket, as a goal's
  // check does, is not read for the goal's state: even where that state
  // cannot be read, the transcript calls it another hook's block.
  test("another hook's block with no bracket at its start keeps its words where the goal's state cannot be read", async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = 'lint failed: 3 errors'
    await begin($)
    await arm($)
    expect((await stop($)).block).toBe('lint failed: 3 errors')
    expect(await use($)).toContain(WENT_ON)
    const wentOn = seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on after a turn end'))
    expect(wentOn).toHaveLength(1)
    expect(wentOn[0]).toContain(`the mod let another hook's block through there: "lint failed: 3 errors". Another Stop hook may have sent Claude back.`)
  })

  // the live goal's own check is told apart from another hook's block in the
  // goal's shape by its condition: the transcript's live goal must be the
  // block's bracketed text. a block in that shape with another condition,
  // or one that opens with a bracket outside that shape, is another hook's.
  for (const [what, block] of [
    ['a block in the goal shape with another condition', '[tests]: 3 failing; fix them before stopping'],
    ['a block that opens with a bracket, outside the goal shape', '[ci] build failed on main'],
  ] as const) {
    test(`a live goal outside the shape the mod sets aside, and ${what}: the note and the transcript call it another hook's block`, async ($, on) => {
      const seen = await session($, on)
      const condition = "the parser accepts '[' in names"
      seen.files.set(TRANSCRIPT, [goalRow('set', condition), goalRow('check', condition)].join('\n'))
      seen.stopBlock = block
      await begin($)
      await arm($)
      expect((await stop($)).block).toBe(block)
      const note = await use($)
      expect(note).toContain(WENT_ON)
      expect(note).not.toContain('by design')
      const wentOn = seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on after a turn end'))
      expect(wentOn).toHaveLength(1)
      expect(wentOn[0]).toContain(`the mod let another hook's block through there: "${block}"`)
    })
  }

  // the reason a turn end passed a block is that turn end's own: within one
  // arming turn, the live goal's own check passed at one turn end (and the
  // operator's prompt into the turn explains that the turn went on), then
  // another hook's block at the next. the note and the transcript call the
  // second another hook's block, not the goal's own check.
  test("a later turn end's block in the same arming turn is not given the reason of the turn end before it", async ($, on) => {
    const seen = await session($, on)
    const condition = "the parser accepts '[' in names"
    seen.files.set(TRANSCRIPT, [goalRow('set', condition), goalRow('check', condition)].join('\n'))
    seen.stopBlock = `[${condition}]: not yet.`
    const turnId = await begin($)
    await arm($)
    expect((await stop($)).block).toBe(`[${condition}]: not yet.`)
    await prompt($, OPERATOR, 'one more thing', turnId)
    expect(await use($)).toBe('')
    seen.stopBlock = 'lint failed: 3 errors'
    expect((await stop($)).block).toBe('lint failed: 3 errors')
    const note = await use($)
    expect(note).toContain(WENT_ON)
    expect(note).not.toContain('by design')
    const wentOn = seen.logs.filter(line => line.startsWith('a turn with an armed handoff went on after a turn end'))
    expect(wentOn).toHaveLength(1)
    expect(wentOn[0]).toContain(`the mod let another hook's block through there: "lint failed: 3 errors"`)
  })

  // the true case: the mod set the goal's check aside, and the turn went on
  // anyway, so the check reached claude some other way. the note keeps its
  // alarm: the mod did not set it aside as it should, and claude tells the
  // operator that Claude Code may have changed.
  test('a tool call after the check was set aside: the note says the check was not set aside as it should, and that Claude Code may have changed', async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
    await begin($)
    await arm($)
    await stop($)
    const note = await use($)
    expect(note).toContain("If it was your /goal's message (\"Stop hook feedback:\" and the goal's condition in square brackets), the mod did not set it aside as it should.")
    expect(note).toContain("tell the operator in one line: auto-handoff did not set the /goal's check aside, so Claude Code may have changed.")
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

  // a character outside the basic plane is two UTF-16 units: one that
  // straddles the 160th unit is kept whole, and the quote is cut at 160
  // characters, never at half a character.
  test('a long block is quoted in part by character: a character that straddles the cut is kept whole', async ($, on) => {
    const seen = await session($, on)
    seen.stopBlock = `lint: ${'x'.repeat(153)}😀${'y'.repeat(20)}`
    await begin($)
    await arm($)
    await stop($)
    await use($)
    const block = String(records(seen)[0]?.block ?? '')
    expect(block).toBe(`lint: ${'x'.repeat(153)}😀`)
    expect([...block]).toHaveLength(160)
  })

  test('background work at the turn end: the turn may go on, and nothing is noted', async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
    await begin($)
    await arm($)
    await stop($, true)
    expect(await use($)).not.toContain(WENT_ON)
    expect(seen.files.has(RECORD)).toBe(false)
  })

  test('input delivered into the turn after its end explains the turn going on', async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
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
    goalChecks(seen)
    const turnId = await begin($)
    await arm($)
    await stop($)
    await prompt($, OPERATOR, 'DROP this one', turnId)
    expect(await use($)).toContain(WENT_ON)
  })

  test("the mod's own tools are not the turn going on, and a re-arm keeps the watch", async ($, on) => {
    const seen = await session($, on)
    goalChecks(seen)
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
    goalChecks(seen)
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
    goalChecks(seen)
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
    goalChecks(seen)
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
