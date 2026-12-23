// the continuation's record, at each pass that reads or writes it: the
// mod's prompt hook (the mod's own copy, the operator's prompt that takes
// the continuation, the operator's /handoff that does), the row hook, the
// crossing, the turn end that sends an idle handoff's continuation, the
// clear's send and a reload of the mod. each test pins the mod's calls on
// the session state the pass makes, in order, with the version each
// compare-and-set rests on, and the lines the transcript gets. the behavior
// tests elsewhere pin what reaches claude; these pin how the record gets
// there, on the paths those tests leave open.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On, PromptOrigin } from 'claude-code'
import type { OwedContinuation } from '../types'
import type { Seen } from './harness'
import {
  AFTER_CLEAR, AFTER_COMPACTION, ESC_DURING_COMPACTION, GOAL, GONE, HEADER, HOLD, IN_FLIGHT, LAST, NEXT, OPERATOR, QUEUE, ROOT, SESSION_ID,
  TRANSCRIPT, acrossReload, arm, attempt, begin, beside, drain, end, enclosed, flush, goalRow, handoffCommand, handoffPrompt, handoffTurnText,
  prompt, refuse, refusals, release, session, settle, stop,
} from './harness'
import { CLEARED, CLEARED_ID, NEW_ID_AT_CLEAR, armedClear, engineClears, start } from './clear-shared'
import { asked, idleSession } from './idle-shared'

// the continuation as the mod sends it after a compaction, with no subagent
// running; a later handoff's; and the one a clear sends.
const C = `${HEADER} ${AFTER_COMPACTION}\n\n${enclosed(NEXT)}`
const LATER = 'continue with module gamma'
const C2 = `${HEADER} ${AFTER_COMPACTION}\n\n${enclosed(LATER)}`
const CL = `${CLEARED} ${GONE} ${AFTER_CLEAR}\n\n${enclosed(NEXT)}`
// what the trace shows for each text the record can hold, and the safety copy.
const LABELS = new Map([[C, 'C'], [C2, 'C2'], [CL, 'CL'], [LAST, 'copy']])

// the reason the mod's spare copy is dropped with, as the queue above the
// mod logs it (the mod logs no line of its own).
const SPARE =
  'queue: the continuation did not enter: auto-handoff removed a spare copy of the continuation; the continuation was delivered once, as intended'
// the reason the mod's copy is dropped with when the operator's prompt that
// claimed the record is still on its way, as the queue above the mod logs it.
const LEFT_TO_CLAIM =
  'queue: the continuation did not enter: auto-handoff removed its copy of the continuation; the prompt on its way to Claude carries it'
// the reason the mod drops its copy with when the copy's hold misses, as
// other input took the record first.
const GAVE_WAY = 'auto-handoff removed its copy of the continuation; other input took it first'
// what the copy's send says after it gave way, when the continuation is
// still owed and no input is on its way: it is sent again.
const SENT_AFTER_GIVING_WAY = 'the continuation is still owed after its copy gave way to other input; sending it again now.'
// what a send says when it leaves the continuation to the input on its way.
const ON_ITS_WAY = 'the input on its way carries the continuation.'
// the lead a carrier gets ahead of the continuation.
const LEAD =
  'The auto-handoff plugin: this input started the first turn after the handoff, ahead of your continuation prompt, ' +
  'so the prompt comes with it, here. It will not arrive on its own. Act on it in this turn, as you would if it had ' +
  'started the turn.'
// what the transcript says when the operator's prompt that took the
// continuation does not reach claude, and the record is owed again.
const OWED_AGAIN = "the continuation is owed again: the next input carries it, unless the mod's own send gets there first."
// what it says when a send of the mod's copy stood down for that prompt's
// claim, so no send is on its way, and the record is owed again. the
// continuation follows in the transcript.
const HANDED_BACK = 'the continuation is owed again, and the next input carries it. Nothing sends it before that, so it is here.'
// what it says when the input that took the continuation is not the
// operator's, and the mod sends it in that input's place.
const GOES_ALONE = 'the continuation is owed again, and goes on its own.'
const GIVEN_AS_CONTEXT = 'the continuation came with the first input after the handoff (door prompt, as context, from composer).'
const TYPED = 'typed after the compaction'
const TYPED_DROPPED = 'DROP: typed after the compaction'
const NOTICE = '<task-notification>the helper finished</task-notification>'
const SECOND = '<task-notification>the second helper finished</task-notification>'
const TASK: PromptOrigin = { kind: 'task-notification' }
// a custom prompt command's record from the operator, in the form a live
// session stored it: its row carries the continuation.
const COMMAND = '<command-name>/say-hello</command-name>'
// the write a test refuses fails with this reason, beneath the mod.
const REFUSED = 'the write failed in the test'
// the kit's own words for a prompt no hook answered: what a prompt that
// fails on its way beneath the mod (seen.failing) rejects with.
const NO_HOOK = 'no implementation for prompt.submit'

// a value as the trace shows it: a text the test names by its label, a
// record by its fields in order of name, a nested record by its field's
// name alone.
function shown(value: unknown): string {
  if (typeof value === 'string') return LABELS.get(value) ?? JSON.stringify(value)
  if (typeof value !== 'object' || value === null) return String(value)
  const fields = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
  return `{ ${fields.map(([name, each]) => (typeof each === 'object' && each !== null ? name : `${name}: ${shown(each)}`)).join(', ')} }`
}

// the mod's calls on the session state under `keys`, in the order the mod
// made them, as they reach the engine's store: `get <key> @<version>`, and
// `set <key> <value>[ if <version>] @<version>`, with `missed` for a
// compare-and-set that lost, `refused` for a write the test refuses
// (refuse), and `denied` for a call the store beneath answered with no
// value (none here does). each key has versions of its own, and the number a version
// starts from is the test engine's, so a slice of the calls (since) names
// each key's versions by their order there: v1 is the first version of that
// key it shows, v2 the next, and 0 a key never written. a compare-and-set
// then shows which read or write of its key it rests on. the hooks are the
// test's own, beneath every plugin, so they are registered before the
// session starts: above the harness's kept state (acrossReload), which
// answers without passing a call on.
function stateCalls(on: On, keys: string[]) {
  // each call with its versions as #<number>, named at the slice.
  const calls: string[] = []
  let refusing: ((key: string, value: unknown) => boolean) | null = null
  on('state.get', { plugin: 'auto-handoff' }, async (_$, e, next) => {
    if (!keys.includes(e.key)) return next(e)
    const at = calls.push(`get ${e.key}`) - 1
    const read = await next(e)
    calls[at] += read.value === undefined ? ' denied' : ` @#${read.value.version}`
    return read
  })
  on('state.set', { plugin: 'auto-handoff' }, async (_$, e, next) => {
    if (!keys.includes(e.key)) return next(e)
    const call = `set ${e.key} ${shown(e.value)}${e.ifVersion === undefined ? '' : ` if #${e.ifVersion}`}`
    if (refusing?.(e.key, e.value) === true) {
      calls.push(`${call} refused`)
      return { deny: REFUSED } as never
    }
    const at = calls.push(call) - 1
    const set = await next(e)
    calls[at] += set.value === undefined ? ' denied' : `${set.value.isSet ? '' : ' missed'} @#${set.value.version}`
    return set
  })
  return {
    // the calls from `at` on (count() when the stimulus began), each
    // version named by its order in them.
    since: (at: number): string[] => {
      const names = new Map<string, Map<string, string>>()
      return calls.slice(at).map(call => {
        const key = call.split(' ')[1] ?? ''
        const ofKey = names.get(key) ?? new Map<string, string>([['0', '0']])
        names.set(key, ofKey)
        return call.replace(/#(\d+)/g, (_whole, version: string) => {
          if (!ofKey.has(version)) ofKey.set(version, `v${ofKey.size}`)
          return ofKey.get(version) ?? version
        })
      })
    },
    // how many calls there are so far: a slice's start.
    count: () => calls.length,
    // from now on, refuse the writes `when` names, as a store that fails.
    refuse: (when: (key: string, value: unknown) => boolean) => {
      refusing = when
    },
  }
}

// the arming turn ends and crosses; the continuation waits in the queue
// above the mod (QUEUE).
async function crossQueued($: Engine, seen: Seen) {
  const turnId = await begin($)
  await arm($)
  await end($, turnId)
  await flush($)
  expect(seen.submits).toEqual([])
}

// the operator's prompt command starts a turn: its row carries.
function commandRow($: Engine) {
  return $.session.append({
    message: { type: 'user', content: [{ type: 'text', text: COMMAND }] },
    door: 'command',
    origin: OPERATOR,
    uuid: 'row-command',
  } as Parameters<Engine['session']['append']>[0])
}

// the operator's prompt claims the record while a copy of the mod's is about
// to hold it: once armed, the mod's write that holds the record for a copy
// (it marks the record sent), after `pass` such writes have gone through,
// waits beneath the mod until that prompt's claim has landed, so the hold
// misses and the copy stands down. the prompt then waits in a slow hook
// beneath the mod until the test opens its gate; by default a hook there
// drops it (its text holds DROP). the hooks are the test's own, beneath
// every plugin, so they are registered before the session starts.
function claimAcrossHold($: Engine, on: On) {
  let left: number | null = null
  let typing = TYPED_DROPPED
  let sender: PromptOrigin = OPERATOR
  let typed: ReturnType<typeof prompt> | null = null
  let landed = () => {}
  const hasLanded = new Promise<void>(resolve => (landed = resolve))
  on('state.set', { plugin: 'auto-handoff', key: 'owed' }, async (_$, e, next) => {
    const value = e.value as OwedContinuation | null
    if (value?.isClaimed === true) {
      const set = await next(e)
      landed()
      return set
    }
    if (left !== null && value?.isSent === true) {
      if (left > 0) left -= 1
      else {
        left = null
        typed = prompt($, sender, typing)
        await hasLanded
      }
    }
    return next(e)
  })
  return {
    // arms it, for a prompt with `text`; the returned call opens its gate.
    arm: (seen: Seen, pass = 0, text = TYPED_DROPPED, origin: PromptOrigin = OPERATOR): (() => void) => {
      left = pass
      typing = text
      sender = origin
      let open = () => {}
      seen.gates.set(text, new Promise<void>(resolve => (open = resolve)))
      return () => open()
    },
    // the prompt the stand-down started, once it has.
    typed: () => typed,
  }
}

// a hook above the mod that drops the mod's first two copies of the
// continuation with the words the mod's own prompt hook drops a copy that
// gave way with: another plugin's refusal that reads as the mod's own. a
// plugin runs in a scope of its own, so the header's start and the words are
// spelled out here (GAVE_WAY).
const IMITATES: Plugin = {
  name: 'imitates',
  tier: 'prepend',
  register(on) {
    let left = 2
    on('prompt.submit', async (_$, e, next) => {
      const isCopy =
        e.origin.kind === 'plugin' &&
        e.origin.name === 'auto-handoff' &&
        e.text.startsWith('You are on the other side of a handoff: this session was just compacted.')
      if (!isCopy || left === 0) return next(e)
      left -= 1
      return { drop: 'auto-handoff removed its copy of the continuation; other input took it first' }
    })
  },
}

// the continuation, handed back in the transcript: its label, its text a
// line per row, and where its safety copy is.
function handedBack(lines: string[]) {
  expect(lines[0]).toBe('continuation prompt:')
  expect(lines).toContain(NEXT)
  expect(lines.at(-1)).toBe(`Both prompts are also in ${LAST}.`)
}

// a prompt whose submit is to fail on its way beneath the mod (seen.failing)
// rejects; its reason, the kit's own words, comes back.
async function failure(sent: Promise<unknown>): Promise<string> {
  const error = await sent.then(
    () => null,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(Error)
  const why = (error as Error).message
  expect(why).toContain(NO_HOOK)
  return why
}

describe("the prompt pass: the mod's own copy", () => {
  // the copy that enters and the copy dropped beneath the mod are pinned by
  // the tests of the copy that entered as its own prompt and is owed no more
  // (idle-continuation.test.ts), and of a refused continuation that is sent
  // again (crossing.test.ts): the end of its hold, and the give-back.
  test("the mod's own copy of a record that other input carried is a spare: the record is ended at the version read, and the copy dropped with no line of the mod's own", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed'])
    const seen = await session($, on)
    await crossQueued($, seen)
    await commandRow($)
    expect(seen.rows.at(-1)).toContain(C)
    const at = state.count()
    const logged = seen.logs.length
    await release($)
    await flush($)
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed null if v1 @v2',
      // the crossing's send, told the copy did not enter, finds nothing owed.
      'get owed @v2',
    ])
    expect(seen.logs.slice(logged)).toEqual([SPARE])
    expect(seen.submits).toEqual([])
  })

  test("the mod's own copy whose submit fails on its way beneath the mod gives its hold back, and the continuation is sent again, once", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'failures'])
    const seen = await session($, on)
    await crossQueued($, seen)
    seen.failing.add(C)
    const at = state.count()
    const logged = seen.logs.length
    await release($)
    await flush($)
    // the copy sent again from the failed submit's callback skips the mod's
    // prompt hook, and the queue above the mod holds it too.
    await release($)
    await flush($)
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, isSent: true, text: C } if v1 @v2',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 @v3',
      // the crossing's send, told the copy failed: still owed, so it goes again.
      'get owed @v3',
      'set failures 1 @v1',
      'get owed @v3',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, isSent: true, text: C } if v3 @v4',
      // the copy's own row, which carries nothing more.
      'get owed @v4',
      'set failures null @v2',
    ])
    expect(seen.logs.slice(logged)).toEqual([`the continuation failed: ${NO_HOOK}; sending it again now (1 of 10).`])
    expect(seen.submits).toEqual([C])
  })
})

describe("the prompt pass: the operator's prompt that takes the continuation", () => {
  test("the operator's prompt that starts the first turn after the compaction claims the record at the version read, and once it entered ends the run, commits the claim at its version and says it came", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'run', 'failures'])
    const seen = await session($, on)
    await crossQueued($, seen)
    const at = state.count()
    const logged = seen.logs.length
    await prompt($, OPERATOR, TYPED)
    expect(beside(seen, TYPED)).toContain(`${LEAD}\n\n${C}`)
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      // the prompt's own row, stored on its way, carries nothing more.
      'get owed @v2',
      'set run null @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, text: C } if v2 @v3',
      'set failures null @v1',
    ])
    expect(seen.logs.slice(logged)).toEqual([GIVEN_AS_CONTEXT])
    await release($)
    await flush($)
  })

  test("the operator's prompt that took the continuation and is dropped beneath the mod ends the run, then gives the claim back at its version, and says so", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'run'])
    const seen = await session($, on)
    await crossQueued($, seen)
    const at = state.count()
    const logged = seen.logs.length
    expect((await prompt($, OPERATOR, TYPED_DROPPED)).drop).toBe('blocked in the test')
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set run null @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 @v3',
    ])
    expect(seen.logs.slice(logged)).toEqual([
      `the operator's prompt that was to carry the continuation did not enter (blocked in the test); ${OWED_AGAIN}`,
    ])
    await commandRow($)
    expect(seen.rows.at(-1)).toContain(C)
    await release($)
    await flush($)
  })

  test("the operator's prompt that took the continuation and fails on its way beneath the mod gives the claim back, says so, and does not end the run", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'run'])
    const seen = await session($, on)
    await crossQueued($, seen)
    seen.failing.add(TYPED)
    const at = state.count()
    const logged = seen.logs.length
    const why = await failure(prompt($, OPERATOR, TYPED))
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 @v3',
    ])
    expect(seen.logs.slice(logged)).toEqual([`the operator's prompt that was to carry the continuation failed: ${why}; ${OWED_AGAIN}`])
    await commandRow($)
    expect(seen.rows.at(-1)).toContain(C)
    await release($)
    await flush($)
  })

  // the give-back is a compare-and-set on the claim's version: a later
  // crossing's record, written while the prompt was on its way, stays.
  test("the operator's prompt that took the continuation and is dropped after a later handoff crossed gives nothing back: the later continuation stays owed, and goes on its own", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed'])
    const seen = await session($, on)
    await crossQueued($, seen)
    let open = () => {}
    seen.gates.set(TYPED_DROPPED, new Promise<void>(resolve => (open = resolve)))
    const at = state.count()
    const typed = prompt($, OPERATOR, TYPED_DROPPED)
    await flush($)
    const turnId = await begin($, 'the later turn')
    await arm($, { continuation_prompt: LATER })
    await end($, turnId)
    await flush($)
    expect(seen.logs.at(-1)).toBe('compacted 700000 → 90000 tokens; the input that came in first carries the continuation.')
    const logged = seen.logs.length
    open()
    expect((await typed).drop).toBe('blocked in the test')
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      // the later turn's start, and its crossing, which owes the later
      // continuation; the compaction's SessionStart hook marks it compacted,
      // and the turn end's own mark, on the version its dispatch read, misses.
      'get owed @v2',
      // the crossing reads the record it is about to replace.
      'get owed @v2',
      'set owed { copy: copy, held, isCompacted: false, isGiven: false, text: C2 } @v3',
      'get owed @v3',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C2 } if v3 @v4',
      'get owed @v3',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C2 } if v3 missed @v4',
      'get owed @v4',
      // the give-back, on the claim's version, misses.
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 missed @v4',
    ])
    expect(seen.logs.slice(logged)).toEqual([
      "the operator's prompt that was to carry the continuation did not enter (blocked in the test); a later handoff's continuation is owed instead.",
      'the input that came in first did not enter, or may not carry it, so the continuation goes on its own.',
    ])
    await seen.clock.advance(1)
    await flush($)
    await release($)
    await flush($)
    expect(seen.submits).toEqual([C2])
  })

  // the commit is a compare-and-set on the claim's version too: the later
  // crossing's record, written while the prompt was held beneath the mod,
  // stays (its row, stored on its way, carried the later continuation and
  // marked it given). the claim's carry is still said, and the failures
  // ended, once the prompt entered. the later crossing left its continuation
  // to this prompt, and the carry the prompt hook last saw is the earlier
  // one, so the later one is let go on its own: the resend finds it given.
  test("the operator's prompt that took the continuation and enters after a later handoff crossed: its commit misses, the later record stays, and the carry is still said", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'failures'])
    const seen = await session($, on)
    await crossQueued($, seen)
    let open = () => {}
    seen.gates.set(TYPED, new Promise<void>(resolve => (open = resolve)))
    const at = state.count()
    const typed = prompt($, OPERATOR, TYPED)
    await flush($)
    const turnId = await begin($, 'the later turn')
    await arm($, { continuation_prompt: LATER })
    await end($, turnId)
    await flush($)
    expect(seen.logs.at(-1)).toBe('compacted 700000 → 90000 tokens; the input that came in first carries the continuation.')
    const logged = seen.logs.length
    open()
    await typed
    expect(beside(seen, TYPED)).toContain(`${LEAD}\n\n${C}`)
    expect(seen.rows.find(row => row.startsWith(TYPED))).toBe(`${TYPED}\n${LEAD}\n\n${C2}`)
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      // the later turn's start, and its crossing: owed, marked compacted by
      // the SessionStart hook (the turn end's own mark misses), and left to
      // the prompt on its way.
      'get owed @v2',
      // the crossing reads the record it is about to replace.
      'get owed @v2',
      'set owed { copy: copy, held, isCompacted: false, isGiven: false, text: C2 } @v3',
      'get owed @v3',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C2 } if v3 @v4',
      'get owed @v3',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C2 } if v3 missed @v4',
      'get owed @v4',
      // the prompt's row, once through the hooks beneath.
      'get owed @v4',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, text: C2 } if v4 @v5',
      'set failures null @v1',
      // the commit, on the claim's version, misses; the carry is said.
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, text: C } if v2 missed @v5',
      'set failures null @v2',
      'get failures @v2',
    ])
    expect(seen.logs.slice(logged)).toEqual([
      'the continuation came with the first input after the handoff (door prompt, from composer).',
      GIVEN_AS_CONTEXT,
      'the input that came in first did not enter, or may not carry it, so the continuation goes on its own.',
    ])
    await seen.clock.advance(1)
    await flush($)
    await release($)
    await flush($)
    expect(seen.submits).toEqual([])
  })
})

// a send of the mod's copy that stood down for the operator's prompt's
// claim sends nothing later. when that prompt then does not enter, its claim
// is given back, and no send is on its way: the continuation goes in the
// transcript, as the row's give-back hands it back (unclaim), and the record,
// owed again, goes with the next input.
describe("the prompt pass: a claim given back after a send stood down for it", () => {
  // the copy refused once is sent again at once; that resend holds the
  // record before its submit, and misses.
  test("a resend at once whose hold misses for the operator's prompt's claim, then that prompt dropped beneath the mod: the continuation is handed back, nothing sends it, and the next prompt carries it once", async ($, on) => {
    const across = claimAcrossHold($, on)
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 1
    // the copy's own hold, made as it passes the mod's prompt hook, goes
    // through; the resend's is the next.
    const open = across.arm(seen, 1)
    await end($, turnId)
    await flush($)
    expect(seen.drops).toEqual([C])
    expect(seen.logs).toContain('the continuation was refused: blocked in the test; sending it again now (1 of 10).')
    const typed = across.typed()
    expect(typed).not.toBe(null)
    const logged = seen.logs.length
    open()
    expect((await typed)?.drop).toBe('blocked in the test')
    const after = seen.logs.slice(logged)
    expect(after[0]).toBe(`the operator's prompt that was to carry the continuation did not enter (blocked in the test); ${HANDED_BACK}`)
    handedBack(after.slice(1))
    await drain(seen)
    expect(seen.submits).toEqual([])
    await prompt($, OPERATOR, TYPED)
    expect(beside(seen, TYPED)).toContain(`${LEAD}\n\n${C}`)
    expect(seen.entered.filter(one => one.text === C || one.context.some(text => text.includes(C)))).toHaveLength(1)
  })

  // the handoff held over for a turn that never started crosses from the
  // hold timer; that crossing holds the record before its submit, and
  // misses.
  test("the hold timer's crossing whose hold misses for the operator's prompt's claim, then that prompt dropped beneath the mod: the continuation is handed back, nothing sends it, and the next prompt carries it once", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const across = claimAcrossHold($, on)
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    const open = across.arm(seen)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.logs.some(line => line.startsWith('compacted ')))
    expect(seen.logs.filter(line => line.startsWith('compacted '))).toEqual([
      'compacted 700000 → 90000 tokens; the continuation already went with other input, so it is not sent.',
    ])
    const typed = across.typed()
    expect(typed).not.toBe(null)
    const logged = seen.logs.length
    open()
    expect((await typed)?.drop).toBe('blocked in the test')
    const after = seen.logs.slice(logged)
    expect(after[0]).toBe(`the operator's prompt that was to carry the continuation did not enter (blocked in the test); ${HANDED_BACK}`)
    handedBack(after.slice(1))
    await drain(seen)
    expect(seen.submits).toEqual([])
    await prompt($, OPERATOR, TYPED)
    expect(beside(seen, TYPED)).toContain(`${LEAD}\n\n${C}`)
    expect(seen.entered.filter(one => one.text === C || one.context.some(text => text.includes(C)))).toHaveLength(1)
  })

  // the crossing's copy, queued, passes the mod's prompt hook while the
  // operator's prompt that claimed the record waits beneath the mod: the copy
  // is dropped, and the record is left to that claim, as the claim left it.
  // the copy's own send stands down for it, so no failure is counted and
  // nothing is sent again. the claim's give-back then finds the record on its
  // version: owed again, and no send on its way, so the continuation is
  // handed back too, and the next input carries it.
  test("the queued copy dropped while the operator's prompt that claimed the record is on its way, then that prompt dropped beneath the mod: the record is owed again, the continuation is handed back, nothing sends it, and the next prompt carries it once", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'failures'])
    const seen = await session($, on)
    await crossQueued($, seen)
    let open = () => {}
    seen.gates.set(TYPED_DROPPED, new Promise<void>(resolve => (open = resolve)))
    const at = state.count()
    const typed = prompt($, OPERATOR, TYPED_DROPPED)
    await flush($)
    await release($)
    await flush($)
    expect(seen.logs.at(-1)).toBe(LEFT_TO_CLAIM)
    const logged = seen.logs.length
    open()
    expect((await typed).drop).toBe('blocked in the test')
    const after = seen.logs.slice(logged)
    expect(after[0]).toBe(`the operator's prompt that was to carry the continuation did not enter (blocked in the test); ${HANDED_BACK}`)
    handedBack(after.slice(1))
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      // the copy's pass reads the claim, and leaves the record as it is.
      'get owed @v2',
      // the claim's give-back, on the claim's version.
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 @v3',
    ])
    await drain(seen)
    expect(seen.submits).toEqual([])
    await prompt($, OPERATOR, TYPED)
    expect(beside(seen, TYPED)).toContain(`${LEAD}\n\n${C}`)
    expect(seen.entered.filter(one => one.text === C || one.context.some(text => text.includes(C)))).toHaveLength(1)
  })

  // the same copy, and that prompt enters: it carried the continuation
  // beside it, so its commit settles the record, given, on the claim's
  // version, and the carry is said. the copy is not sent again.
  test("the queued copy dropped while the operator's prompt that claimed the record is on its way, then that prompt enters: the continuation came once, beside that prompt, its claim is committed at its version, and nothing is sent again", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'failures'])
    const seen = await session($, on)
    await crossQueued($, seen)
    let open = () => {}
    seen.gates.set(TYPED, new Promise<void>(resolve => (open = resolve)))
    const at = state.count()
    const typed = prompt($, OPERATOR, TYPED)
    await flush($)
    await release($)
    await flush($)
    expect(seen.logs.at(-1)).toBe(LEFT_TO_CLAIM)
    const logged = seen.logs.length
    open()
    await typed
    expect(beside(seen, TYPED)).toContain(`${LEAD}\n\n${C}`)
    expect(seen.logs.slice(logged)).toEqual([GIVEN_AS_CONTEXT])
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      // the copy's pass reads the claim, and leaves the record as it is.
      'get owed @v2',
      // the prompt's own row, stored on its way, carries nothing more.
      'get owed @v2',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, text: C } if v2 @v3',
      'set failures null @v1',
    ])
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.entered.filter(one => one.text === C || one.context.some(text => text.includes(C)))).toHaveLength(1)
  })
})

// the mod's own copy whose hold in the mod's prompt hook misses: other input
// took the record after the copy's pass read it. nothing refused the copy,
// and nothing may have reached claude yet: its send counts no failure, reads
// the record again, and says where the continuation goes.
describe("the prompt pass: the mod's copy that gave way to other input", () => {
  // the crossing's copy passes the mod's prompt hook, and its hold there
  // waits beneath the mod until the operator's prompt has claimed the
  // record: the hold misses.
  test("the crossing's copy whose hold misses for the operator's prompt's claim on its way gives way: no failure is counted, the input on its way carries the continuation, and that prompt carries it once", async ($, on) => {
    const across = claimAcrossHold($, on)
    const state = stateCalls(on, ['failures'])
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const open = across.arm(seen, 0, TYPED)
    const at = state.count()
    const logged = seen.logs.length
    await end($, turnId)
    await flush($)
    const typed = across.typed()
    expect(typed).not.toBe(null)
    expect(seen.logs.slice(logged)).toEqual(['compacted 700000 → 90000 tokens; sending the continuation.', ON_ITS_WAY])
    open()
    await typed
    expect(beside(seen, TYPED)).toContain(`${LEAD}\n\n${C}`)
    expect(seen.logs.slice(logged + 2)).toEqual([GIVEN_AS_CONTEXT])
    expect(state.since(at)).toEqual([
      // the crossing's send reads the failures so far; the carry ends them.
      'get failures @0',
      'set failures null @v1',
    ])
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.entered.filter(one => one.text === C || one.context.some(text => text.includes(C)))).toHaveLength(1)
  })

  // the same, and that prompt is dropped beneath the mod: its claim is given
  // back, with the line that the mod's own send may get there first, and it
  // does: the continuation goes on its own, once, with the count as it was.
  test("the crossing's copy whose hold misses for the operator's prompt's claim on its way, then that prompt dropped beneath the mod: no failure is counted, and the continuation goes on its own, once, with the count as it was", async ($, on) => {
    const across = claimAcrossHold($, on)
    const state = stateCalls(on, ['failures', 'resend'])
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const open = across.arm(seen)
    const at = state.count()
    const logged = seen.logs.length
    await end($, turnId)
    await flush($)
    const typed = across.typed()
    expect(typed).not.toBe(null)
    open()
    expect((await typed)?.drop).toBe('blocked in the test')
    await seen.clock.advance(1)
    await settle($, () => seen.submits.includes(C))
    expect(seen.logs.slice(logged)).toEqual([
      'compacted 700000 → 90000 tokens; sending the continuation.',
      ON_ITS_WAY,
      `the operator's prompt that was to carry the continuation did not enter (blocked in the test); ${OWED_AGAIN}`,
      'the input that came in first did not enter, or may not carry it, so the continuation goes on its own.',
    ])
    expect(state.since(at)).toEqual([
      // the crossing's send reads the failures so far: none.
      'get failures @0',
      // the send on its own reads them again, still none, and its resend
      // carries that count.
      'get failures @0',
      'set resend { count: 0, due: 1000000, held, text: C } @v1',
      'get resend @v1',
      'set resend null if v1 @v2',
      // the copy that went on its own entered.
      'set failures null @v1',
    ])
    await drain(seen)
    expect(seen.submits).toEqual([C])
  })

  // the crossing's copy, sent from inside its hook, comes back with the
  // words of a copy that gave way, and is taken at its word: no failure is
  // counted, and it is sent again at once. that copy holds the record and
  // skips the mod's prompt hook, so the same words on it are another hook's:
  // a refusal, counted, and the copy after it enters.
  test("another hook that drops the copies with the words of a copy that gave way: the crossing's copy is sent again uncounted, the copy sent again is counted as refused, and the next enters", { plugins: [IMITATES] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const logged = seen.logs.length
    await end($, turnId)
    await settle($, () => seen.submits.includes(C))
    expect(seen.logs.slice(logged)).toEqual([
      'compacted 700000 → 90000 tokens; sending the continuation.',
      SENT_AFTER_GIVING_WAY,
      `the continuation was refused: ${GAVE_WAY}; sending it again now (1 of 10).`,
    ])
    await drain(seen)
    expect(seen.submits).toEqual([C])
  })
})

describe("the prompt pass: the operator's /handoff that takes the continuation", () => {
  test("the operator's /handoff that starts the first turn after the compaction claims the record, marks its grant, and once it entered ends the run and commits the claim; its own turn gets the grant", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'grant', 'run', 'failures'])
    const seen = await session($, on)
    await crossQueued($, seen)
    await handoffCommand($, OPERATOR, 'compact')
    const at = state.count()
    const logged = seen.logs.length
    await handoffPrompt($, OPERATOR, 'compact')
    expect(beside(seen, '/handoff compact')).toContain(`${LEAD}\n\n${C}`)
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'get grant @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set grant { isEntering: true, shape: "compact", turnId: null } if v1 @v2',
      'get owed @v2',
      'set run null @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, text: C } if v2 @v3',
      'set failures null @v1',
    ])
    expect(seen.logs.slice(logged)).toEqual([GIVEN_AS_CONTEXT])
    const started = state.count()
    const turnId = await begin($, handoffTurnText('compact'))
    expect(state.since(started)).toEqual([
      'get grant @v1',
      `set grant { shape: "compact", turnId: ${JSON.stringify(turnId)} } if v1 @v2`,
      // the record, given, is left as it is.
      'get owed @v1',
    ])
    await release($)
    await flush($)
  })

  // on a drop, the run ends first, then the /handoff is lost, then the claim
  // is given back.
  test("the operator's /handoff that took the continuation and is dropped beneath the mod ends the run, withdraws its grant and tells the operator, then gives the claim back", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'grant', 'run'])
    const seen = await session($, on)
    await crossQueued($, seen)
    await handoffCommand($, OPERATOR, 'compact')
    const at = state.count()
    const logged = seen.logs.length
    const toasted = seen.toasts.length
    const dropped = await handoffPrompt($, OPERATOR, 'compact', 'handoff', { text: '/handoff compact DROP' })
    expect(dropped.drop).toBe('blocked in the test')
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'get grant @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set grant { isEntering: true, shape: "compact", turnId: null } if v1 @v2',
      'set run null @v1',
      'set grant null if v2 @v3',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 @v3',
    ])
    expect(seen.logs.slice(logged)).toEqual([
      'Your /handoff compact did not reach Claude (blocked in the test), so it does not hand off. Type /handoff compact again.',
      `the operator's prompt that was to carry the continuation did not enter (blocked in the test); ${OWED_AGAIN}`,
    ])
    expect(seen.toasts.slice(toasted)).toEqual(['/handoff compact did not go through: type it again'])
    await release($)
    await flush($)
  })

  // on a throw, the claim is given back first, then the /handoff is lost;
  // the run is not ended.
  test("the operator's /handoff that took the continuation and fails on its way beneath the mod gives the claim back, then withdraws its grant and tells the operator, and does not end the run", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'grant', 'run'])
    const seen = await session($, on)
    await crossQueued($, seen)
    await handoffCommand($, OPERATOR, 'compact')
    seen.failing.add('/handoff compact')
    const at = state.count()
    const logged = seen.logs.length
    const toasted = seen.toasts.length
    const why = await failure(handoffPrompt($, OPERATOR, 'compact'))
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'get grant @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set grant { isEntering: true, shape: "compact", turnId: null } if v1 @v2',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 @v3',
      'set grant null if v2 @v3',
    ])
    expect(seen.logs.slice(logged)).toEqual([
      `the operator's prompt that was to carry the continuation failed: ${why}; ${OWED_AGAIN}`,
      `Your /handoff compact failed on its way to Claude (${why}), so it does not hand off. Type /handoff compact again.`,
    ])
    expect(seen.toasts.slice(toasted)).toEqual(['/handoff compact did not go through: type it again'])
    await release($)
    await flush($)
  })

  // the /handoff is lost only after both give-backs returned: a give-back
  // whose write fails is thrown on, and nothing else runs.
  test("the operator's /handoff that took the continuation and fails on its way, whose claim's give-back fails too: the grant is not withdrawn, and the operator is told nothing", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'grant', 'run'])
    const seen = await session($, on)
    await crossQueued($, seen)
    await handoffCommand($, OPERATOR, 'compact')
    seen.failing.add('/handoff compact')
    state.refuse((key, value) => key === 'owed' && (value as OwedContinuation | null)?.isGiven === false)
    const at = state.count()
    const logged = seen.logs.length
    const toasted = seen.toasts.length
    await failure(handoffPrompt($, OPERATOR, 'compact'))
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'get grant @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set grant { isEntering: true, shape: "compact", turnId: null } if v1 @v2',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 refused',
    ])
    expect(seen.logs.slice(logged)).toEqual([])
    expect(seen.toasts.slice(toasted)).toEqual([])
    state.refuse(() => false)
    await release($)
    await flush($)
  })

  // the grant's mark comes after the claim and before the hooks beneath. when
  // it fails, the engine skips the mod's prompt hook that threw, and the hooks
  // beneath take the prompt as it came, with no continuation beside it: the
  // claim is given back, and says so, so the prompt's own row carries the
  // continuation. the prompt goes on, so nothing is withdrawn; but its turn
  // will not take the grant, so the operator is told first, with the line to
  // type the /handoff again (no toast).
  test("the grant's mark of the operator's /handoff that took the continuation fails: the operator is told to type it again, the claim is given back and that is said, nothing is withdrawn, and the /handoff's own row carries the continuation, once", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'grant', 'run'])
    const seen = await session($, on)
    await crossQueued($, seen)
    await handoffCommand($, OPERATOR, 'compact')
    state.refuse((key, value) => key === 'grant' && (value as { isEntering?: boolean } | null)?.isEntering === true)
    const at = state.count()
    const logged = seen.logs.length
    const toasted = seen.toasts.length
    await handoffPrompt($, OPERATOR, 'compact')
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'get grant @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set grant { isEntering: true, shape: "compact", turnId: null } if v1 refused',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 @v3',
      // the prompt's own row, as it came: it carries the continuation.
      'get owed @v3',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, text: C } if v3 @v4',
    ])
    expect(seen.logs.slice(logged)).toEqual([
      // the refused write rejects with the engine's words around the test's.
      `Your /handoff compact could not take your permission (auto-handoff: $.state.set: ${REFUSED}), so it does not hand off as yours. Type /handoff compact again.`,
      `the operator's prompt that was to carry the continuation could not take it: auto-handoff: $.state.set: ${REFUSED}; ${OWED_AGAIN}`,
      'the continuation came with the first input after the handoff (door prompt, from composer).',
    ])
    expect(seen.toasts.slice(toasted)).toEqual([])
    expect(seen.rows.find(row => row.startsWith('/handoff compact'))).toBe(`/handoff compact\n${LEAD}\n\n${C}`)
    // the queued copy is a spare now, and nothing is sent again.
    state.refuse(() => false)
    await release($)
    await flush($)
    await drain(seen)
    expect(seen.submits).toEqual([])
    expect(seen.rows.filter(row => row.includes(C))).toHaveLength(1)
    expect(seen.entered.filter(one => one.context.some(text => text.includes(C)))).toEqual([])
  })
})

// the prompt hook's own work after the engine call: the run's end. when the
// prompt entered, a failure there is thrown on with nothing settled: no
// claim given back or committed (the continuation went with the prompt). a
// prompt that was dropped is the next describe's. (a failure of its work
// before the engine call, the grant's mark, gives the claim back: the
// /handoff tests above.)
describe('the prompt pass: a failure of its own work after the engine call settles nothing', () => {
  test("the run's end after the operator's prompt that took the continuation entered fails: the claim is neither committed nor given back, and nothing is said", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'run', 'failures'])
    const seen = await session($, on)
    await crossQueued($, seen)
    state.refuse((key, value) => key === 'run' && value === null)
    const at = state.count()
    const logged = seen.logs.length
    await prompt($, OPERATOR, TYPED)
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'get owed @v2',
      'set run null refused',
    ])
    expect(seen.logs.slice(logged)).toEqual([])
    await release($)
    await flush($)
  })
})

// says how the mod's prompt hook settled, as the engine's trace names it,
// when it did not run through: a hook that throws after its next() reads
// `kept`, and the drop its next() resolved to stands, so the drop alone does
// not show the throw. a plugin runs in a scope of its own, so it says it in
// the transcript.
const PROMPT_OUTCOME: Plugin = {
  name: 'prompt-outcome',
  tier: 'prepend',
  register(on) {
    on('prompt.submit', async ($, e, next) => {
      try {
        return await next(e)
      } finally {
        const link = next.trace.find(one => one.plugin === 'auto-handoff')
        if (link?.outcome !== 'passed' && link?.outcome !== 'returned') {
          await $.ui.log(`prompt-outcome: the mod's prompt hook ${link?.outcome ?? 'never ran'}`)
        }
      }
    })
  },
}
const THROWN_ON = "prompt-outcome: the mod's prompt hook kept"

// a prompt that took the continuation and was dropped beneath the mod: its
// claim is given back whatever the pass's own steps after the engine call do
// (the run's end, the /handoff's withdraw), so the continuation is never
// left claimed with nothing to send it. the failure is said and thrown on.
describe("the prompt pass: a dropped prompt's claim is given back whatever its own steps do", () => {
  test("the run's end after the operator's /handoff that took the continuation was dropped fails: the grant is still withdrawn and the claim given back, the failure is said, and the continuation goes", { plugins: [QUEUE, PROMPT_OUTCOME] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'grant', 'run'])
    const seen = await session($, on)
    await crossQueued($, seen)
    await handoffCommand($, OPERATOR, 'compact')
    state.refuse((key, value) => key === 'run' && value === null)
    const at = state.count()
    const logged = seen.logs.length
    const toasted = seen.toasts.length
    await handoffPrompt($, OPERATOR, 'compact', 'handoff', { text: '/handoff compact DROP' })
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'get grant @v1',
      'set owed { copy: copy, held, isClaimed: true, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set grant { isEntering: true, shape: "compact", turnId: null } if v1 @v2',
      'set run null refused',
      'set grant null if v2 @v3',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v2 @v3',
    ])
    expect(seen.logs.slice(logged)).toEqual([
      'Your /handoff compact did not reach Claude (blocked in the test), so it does not hand off. Type /handoff compact again.',
      `the operator's prompt that was to carry the continuation did not enter (blocked in the test); ${OWED_AGAIN}`,
      `the run's end could not be saved: auto-handoff: $.state.set: ${REFUSED}`,
      // the failure is thrown on: the hook failed after its next(), and the
      // drop stands.
      THROWN_ON,
    ])
    expect(seen.toasts.slice(toasted)).toEqual(['/handoff compact did not go through: type it again'])
    // the mod's queued copy, still on its way, carries the continuation.
    state.refuse(() => false)
    await release($)
    await flush($)
    await drain(seen)
    expect(seen.entered.filter(one => one.text === C || one.context.some(text => text.includes(C)))).toHaveLength(1)
  })

  test("the operator's /handoff that took the continuation is dropped and its grant's withdraw fails: the claim is still given back, the failure is said, and the waiting resend sends the continuation", { plugins: [PROMPT_OUTCOME] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'grant'])
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    // the crossing's copy and its first resend are refused; the next waits 30 s.
    seen.refuse = 2
    await end($, turnId)
    const waits = 'the continuation was refused: blocked in the test; sending it again in 30 seconds (2 of 10).'
    await settle($, () => seen.logs.includes(waits))
    expect(seen.drops).toHaveLength(2)
    // the operator's /handoff: its prompt claims the continuation as context
    // (the first input after the compaction) and is dropped beneath the mod.
    await handoffCommand($, OPERATOR)
    state.refuse((key, value) => key === 'grant' && value === null)
    const logged = seen.logs.length
    const dropped = await handoffPrompt($, OPERATOR, '', 'handoff', { text: '/handoff DROP' })
    expect(dropped.drop).toBeDefined()
    const after = seen.logs.slice(logged)
    expect(after).toContain(`the operator's prompt that was to carry the continuation did not enter (blocked in the test); ${OWED_AGAIN}`)
    expect(after).toContain(`the /handoff's grant could not be withdrawn: auto-handoff: $.state.set: ${REFUSED}`)
    expect(after).toContain(THROWN_ON)
    expect(seen.submits).not.toContain(C)
    state.refuse(() => false)
    await drain(seen)
    expect(seen.submits).toEqual([C])
  })
})

// a prompt delivered into a running turn claims nothing and marks no grant.
// once the pass is through (its row stored, or the prompt dropped), the
// operator's run ends; then, only for a prompt that entered, the turn's tail:
// that turn was typed over, and its watch learns it went on.
describe('the prompt pass: input into a running turn', () => {
  // a running turn whose end, with a live /goal, the watch saw.
  async function watched($: Engine, seen: Seen): Promise<string> {
    seen.stopBlock = GOAL
    seen.files.set(TRANSCRIPT, goalRow('set', /^\[(.*)\]: /.exec(GOAL)?.[1] ?? ''))
    const turnId = await begin($)
    await arm($)
    await stop($)
    return turnId
  }

  test("the operator's prompt delivered into a running turn: its row is stored, then the run ends, then the turn's watch is marked", async ($, on) => {
    const state = stateCalls(on, ['owed', 'run', 'watch'])
    const seen = await session($, on)
    const turnId = await watched($, seen)
    const at = state.count()
    await prompt($, OPERATOR, 'typed over it', turnId)
    expect(seen.rows.at(-1)).toBe('typed over it')
    expect(state.since(at)).toEqual([
      'get owed @0',
      // its row, stored by door delivery: no record to carry.
      'get owed @0',
      'set run null @v1',
      'get watch @v1',
      `set watch { dropped: 1, isAlerted: false, isInterjected: true, isQuiet: true, last: "dropped", passed: null, stops: 1, turnId: ${JSON.stringify(turnId)} } if v1 @v2`,
    ])
  })

  test("the operator's prompt delivered into a running turn and dropped beneath the mod: the run ends, and the turn's watch is not touched", async ($, on) => {
    const state = stateCalls(on, ['owed', 'run', 'watch'])
    const seen = await session($, on)
    const turnId = await watched($, seen)
    const at = state.count()
    expect((await prompt($, OPERATOR, 'DROP typed over it', turnId)).drop).toBe('blocked in the test')
    expect(state.since(at)).toEqual([
      'get owed @0',
      'set run null @v1',
    ])
  })

  // not seen live: a /handoff waits for the running turn to end, and the
  // send-now key ends that turn first. the mod still answers it.
  test("the operator's /handoff delivered into a running turn and dropped beneath the mod (not seen live): the run ends, the grant is withdrawn and the operator told once, and the turn's watch is not touched", async ($, on) => {
    const state = stateCalls(on, ['owed', 'grant', 'run', 'watch'])
    const seen = await session($, on)
    const turnId = await watched($, seen)
    await handoffCommand($, OPERATOR, 'compact')
    const at = state.count()
    const logged = seen.logs.length
    const toasted = seen.toasts.length
    const dropped = await handoffPrompt($, OPERATOR, 'compact', 'handoff', { turnId, text: '/handoff compact DROP' })
    expect(dropped.drop).toBe('blocked in the test')
    expect(state.since(at)).toEqual([
      'get owed @0',
      'get grant @v1',
      'set run null @v1',
      'set grant null if v1 @v2',
    ])
    expect(seen.logs.slice(logged)).toEqual([
      'Your /handoff compact did not reach Claude (blocked in the test), so it does not hand off. Type /handoff compact again.',
    ])
    expect(seen.toasts.slice(toasted)).toEqual(['/handoff compact did not go through: type it again'])
  })
})

describe('the row pass', () => {
  // a row's store that rejects (unclaim) is reached by no test: the engine
  // skips a hook beneath that fails and stores the row itself.
  test("the operator's row delivered into a running turn after the compaction claims the record at the version read, takes the continuation after its content, and once stored says it came", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'failures'])
    const seen = await session($, on)
    await crossQueued($, seen)
    const running = await begin($, 'a turn the mod did not start')
    const at = state.count()
    const logged = seen.logs.length
    await prompt($, OPERATOR, 'typed over it', running)
    expect(seen.rows.at(-1)).toBe(`typed over it\n${LEAD}\n\n${C}`)
    expect(state.since(at)).toEqual([
      // the prompt hook's read: a prompt into a running turn claims nothing.
      'get owed @v1',
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, text: C } if v1 @v2',
      'set failures null @v1',
    ])
    expect(seen.logs.slice(logged)).toEqual(['the continuation came with the first input after the handoff (door delivery, from composer).'])
    await release($)
    await flush($)
  })

  test('a row from a sender that may not carry the continuation reads nothing of the record, and is stored as it came', { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed'])
    const seen = await session($, on)
    await crossQueued($, seen)
    const at = state.count()
    await $.session.append({
      message: { type: 'user', content: [{ type: 'text', text: NOTICE }] },
      door: 'prompt',
      origin: TASK,
      uuid: 'row-notice',
    } as Parameters<Engine['session']['append']>[0])
    expect(seen.rows.at(-1)).toBe(NOTICE)
    expect(state.since(at)).toEqual([])
    await release($)
    await flush($)
  })
})

// the outcomes of the crossing's send that only its line tells apart are
// pinned by their lines elsewhere: sent (crossing.test.ts), already carried
// (first-turn.test.ts), an idle handoff's that waits (idle.test.ts).
describe("the crossing's record", () => {
  // the record is owed before the compaction, and on a compaction that does
  // not happen it is dropped after the compaction's own mark is given back.
  for (const answer of ['reject', 'skip'] as const) {
    test(`a crossing whose compaction ${answer === 'reject' ? 'fails' : 'is skipped'} owes the record before it, and drops it after the compaction's mark is given back`, async ($, on) => {
      const state = stateCalls(on, ['owed', 'unread'])
      const seen = await session($, on, { compact: answer })
      const turnId = await begin($)
      await arm($)
      const at = state.count()
      await end($, turnId)
      await flush($)
      expect(state.since(at)).toEqual([
        // the turn end's reading.
        'get unread @0',
        // the crossing reads the record it is about to replace.
        'get owed @0',
        'set owed { copy: copy, held, isCompacted: false, isGiven: false, text: C } @v1',
        // the compaction's mark, which the mod's compaction hook reads too.
        'get unread @0',
        'set unread true @v1',
        'get unread @v1',
        'get unread @v1',
        'set unread null if v1 @v2',
        'set owed null @v2',
      ])
      expect(seen.compacts).toHaveLength(1)
    })

    // a throw on the crossing's way leaves what it leaves: the record is not
    // dropped when the give-back before that drop fails.
    test(`a crossing whose compaction ${answer === 'reject' ? 'fails' : 'is skipped'} and whose mark's give-back fails: the throw drops nothing, and the record stays as owed`, async ($, on) => {
      const state = stateCalls(on, ['owed', 'unread'])
      const seen = await session($, on, { compact: answer })
      const turnId = await begin($)
      await arm($)
      state.refuse((key, value) => key === 'unread' && value === null)
      const at = state.count()
      await end($, turnId)
      await flush($)
      expect(state.since(at)).toEqual([
        'get unread @0',
        // the crossing reads the record it is about to replace.
        'get owed @0',
        'set owed { copy: copy, held, isCompacted: false, isGiven: false, text: C } @v1',
        'get unread @0',
        'set unread true @v1',
        'get unread @v1',
        'get unread @v1',
        'set unread null if v1 refused',
      ])
      expect(seen.compacts).toHaveLength(1)
    })
  }

  // a step after the compaction that fails leaves the record as it is,
  // compacted and owed: the next input carries it.
  test("a crossing whose work after the compaction fails: the throw drops nothing, and the operator's next prompt carries the continuation", async ($, on) => {
    const state = stateCalls(on, ['owed', 'reminded'])
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    state.refuse((key, value) => key === 'reminded' && value === null)
    const at = state.count()
    await end($, turnId)
    await flush($)
    expect(state.since(at)).toEqual([
      // the crossing reads the record it is about to replace.
      'get owed @0',
      'set owed { copy: copy, held, isCompacted: false, isGiven: false, text: C } @v1',
      // the compaction's SessionStart hook marks it, and the turn end's own
      // mark, on the version its dispatch read, misses.
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v1 @v2',
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v1 missed @v2',
      // the compaction's own bookkeeping fails, and the turn end with it.
      'set reminded null refused',
    ])
    expect(seen.submits).toEqual([])
    state.refuse(() => false)
    await prompt($, OPERATOR, TYPED)
    expect(beside(seen, TYPED)).toContain(`${LEAD}\n\n${C}`)
  })

  test('Esc during the compaction: the record, marked compacted, is dropped after the compaction', { plugins: [ESC_DURING_COMPACTION] }, async ($, on) => {
    const state = stateCalls(on, ['owed'])
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const at = state.count()
    await end($, turnId)
    await flush($)
    expect(state.since(at)).toEqual([
      // the crossing reads the record it is about to replace.
      'get owed @0',
      'set owed { copy: copy, held, isCompacted: false, isGiven: false, text: C } @v1',
      // the compaction's SessionStart hook marks it, and the turn end looks again.
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v1 @v2',
      'get owed @v2',
      'set owed null @v3',
    ])
    expect(seen.submits).toEqual([])
  })

  // the operator's prompt was typed while the compaction ran: its prompt hook
  // is through before the compaction ends, with nothing to claim, and the
  // slow hooks beneath hold it past the crossing's check. its row carries.
  test("a crossing that leaves the continuation to the operator's prompt on its way keeps it for a reload, and lets it go once that prompt's row carried it", async ($, on) => {
    const state = stateCalls(on, ['owed', 'carrying', 'failures'])
    const seen = await session($, on)
    let open = () => {}
    seen.gates.set(TYPED, new Promise<void>(resolve => (open = resolve)))
    let typed: Promise<unknown> = Promise.resolve()
    seen.during = async () => {
      typed = prompt($, OPERATOR, TYPED)
      await flush($)
    }
    const turnId = await begin($)
    await arm($)
    const at = state.count()
    await end($, turnId)
    await flush($)
    expect(seen.logs.at(-1)).toBe('compacted 700000 → 90000 tokens; the input that came in first carries the continuation.')
    open()
    await typed
    expect(seen.rows.at(-1)).toBe(`${TYPED}\n${LEAD}\n\n${C}`)
    expect(state.since(at)).toEqual([
      'set carrying null @v1',
      // the crossing reads the record it is about to replace.
      'get owed @0',
      'set owed { copy: copy, held, isCompacted: false, isGiven: false, text: C } @v1',
      // the operator's prompt hook, while the compaction runs: nothing to claim.
      'get owed @v1',
      // the compaction's SessionStart hook marks it compacted, and the turn
      // end's own mark, on the version its dispatch read, misses.
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v1 @v2',
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v1 missed @v2',
      // the crossing's check, then the continuation kept for a reload.
      'get owed @v2',
      'set carrying { held, text: C } @v2',
      // the prompt's row, once through the hooks beneath, claims and gives it.
      'get owed @v2',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, text: C } if v2 @v3',
      'set failures null @v1',
      'set carrying null @v3',
    ])
    expect(seen.submits).toEqual([])
  })

  // the crossing's send counts on from the failures before it; a clear's
  // starts at none (below).
  test("a crossing after a failed try sends the continuation with that failure counted: its refusal is the second in a row", async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    seen.compact = 'compacted'
    const turnId = await begin($)
    await arm($)
    seen.refuse = 1
    await end($, turnId)
    await settle($, () => seen.logs.some(line => line.startsWith('the continuation was refused')))
    expect(seen.logs.filter(line => line.startsWith('the continuation was refused'))).toEqual([
      'the continuation was refused: blocked in the test; sending it again in 30 seconds (2 of 10).',
    ])
  })
})

describe("the send at the end of a turn that other input started, after an idle handoff", () => {
  // a notice's row alone: its prompt passed the mod's prompt hook before the
  // compaction was done, so the turn it starts carries nothing.
  function noticeRow($: Engine) {
    return $.session.append({
      message: { type: 'user', content: [{ type: 'text', text: NOTICE }] },
      door: 'prompt',
      origin: TASK,
      uuid: 'row-notice',
    } as Parameters<Engine['session']['append']>[0])
  }

  // the idle crossing, then a notice's turn, which carries nothing. `before`:
  // what a test sets before the crossing.
  async function idleThenNotice($: Engine, on: On, keys: string[], before?: (seen: Seen) => void) {
    const state = stateCalls(on, keys)
    const seen = await idleSession($, on)
    const asking = await asked($, seen)
    await arm($)
    before?.(seen)
    await end($, asking)
    await flush($)
    await noticeRow($)
    const turnId = await begin($, NOTICE)
    return { state, seen, turnId }
  }

  test("the end of a notice's turn takes the idle handoff from the record at the version read and sends the continuation, with the failures so far", async ($, on) => {
    const { state, seen, turnId } = await idleThenNotice($, on, ['owed', 'failures'])
    const at = state.count()
    const logged = seen.logs.length
    await end($, turnId)
    await flush($)
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v1 @v2',
      'get failures @0',
      // the copy passes the mod's prompt hook: held, its own row carries
      // nothing more, and the record is ended once it entered.
      'get owed @v2',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, isSent: true, text: C } if v2 @v3',
      'get owed @v3',
      'set owed null if v3 @v4',
      'set failures null @v1',
    ])
    expect(seen.logs.slice(logged)).toEqual(['a turn that other input started ended; sending the continuation.'])
    expect(seen.submits.filter(text => text === C)).toHaveLength(1)
  })

  test("the end of a notice's turn with a second notice on its way leaves the continuation to it, and once that notice entered carrying nothing, the continuation goes on its own", async ($, on) => {
    let open = () => {}
    let second: Promise<unknown> = Promise.resolve()
    // held in the hooks beneath the mod since before the compaction was done.
    const { state, seen, turnId } = await idleThenNotice($, on, ['owed', 'carrying'], seen => {
      seen.gates.set(SECOND, new Promise<void>(resolve => (open = resolve)))
      seen.during = async () => {
        second = prompt($, TASK, SECOND)
        await flush($)
      }
    })
    const at = state.count()
    const logged = seen.logs.length
    await end($, turnId)
    await flush($)
    expect(seen.logs.slice(logged)).toEqual(['a turn that other input started ended; the input on its way carries the continuation.'])
    open()
    await second
    expect(seen.logs.slice(logged)).toEqual([
      'a turn that other input started ended; the input on its way carries the continuation.',
      'the input that came in first did not enter, or may not carry it, so the continuation goes on its own.',
    ])
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v1 @v2',
      'set carrying { held, text: C } @v1',
      'set carrying null @v2',
    ])
    await seen.clock.advance(1)
    await settle($, () => seen.submits.includes(C))
    expect(seen.submits.filter(text => text === C)).toHaveLength(1)
  })

  // the take tests the idle handoff and the given mark, not the compaction:
  // a record whose compaction ran but whose marks both failed (the
  // SessionStart hook's and the crossing's own) is taken and sent all the
  // same.
  test("the end of a notice's turn takes the idle handoff from a record whose compaction marks both failed, and sends the continuation", async ($, on) => {
    const state = stateCalls(on, ['owed'])
    const seen = await idleSession($, on)
    const asking = await asked($, seen)
    await arm($)
    state.refuse((key, value) => key === 'owed' && (value as OwedContinuation | null)?.isCompacted === true)
    await end($, asking)
    await flush($)
    state.refuse(() => false)
    await noticeRow($)
    const turnId = await begin($, NOTICE)
    const at = state.count()
    const logged = seen.logs.length
    await end($, turnId)
    await flush($)
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: false, isGiven: false, text: C } if v1 @v2',
      // the copy passes the mod's prompt hook: held, its own row carries
      // nothing more, and the record is ended once it entered.
      'get owed @v2',
      'set owed { copy: copy, held, isCompacted: false, isGiven: true, isSent: true, text: C } if v2 @v3',
      'get owed @v3',
      'set owed null if v3 @v4',
    ])
    expect(seen.logs.slice(logged)).toEqual(['a turn that other input started ended; sending the continuation.'])
    expect(seen.submits.filter(text => text === C)).toHaveLength(1)
  })
})

describe("the clear's send", () => {
  test('the cleared conversation owes the continuation compacted, and sends it with no failure counted', { plugins: [NEW_ID_AT_CLEAR] }, async ($, on) => {
    const state = stateCalls(on, ['owed', 'failures'])
    const seen = await start($, on)
    await armedClear($)
    await $.session.end({ reason: 'clear', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    const at = state.count()
    await $.classic.SessionStart({
      source: 'clear',
      session_id: CLEARED_ID,
      transcript_path: `${TRANSCRIPT}.cleared`,
      cwd: ROOT,
    } as Parameters<Engine['classic']['SessionStart']>[0])
    await flush($)
    expect(state.since(at)).toEqual([
      'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: CL } @v1',
      // the copy passes the mod's prompt hook, as the crossing's does.
      'get owed @v1',
      'set owed { copy: copy, held, isCompacted: true, isGiven: true, isSent: true, text: CL } if v1 @v2',
      'get owed @v2',
      'set owed null if v2 @v3',
      'set failures null @v1',
    ])
    expect(seen.submits).toEqual([CL])
  })
})

describe("the send's outcome, on its own chain", () => {
  test("a failure in the send's work after the continuation entered is logged as the crossing's, and nothing throws", async ($, on) => {
    const state = stateCalls(on, ['failures'])
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    state.refuse((key, value) => key === 'failures' && value === null)
    await end($, turnId)
    await flush($)
    expect(seen.submits).toEqual([C])
    const lines = seen.logs.filter(line => line.startsWith('the handoff could not finish the crossing: '))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(REFUSED)
  })

  // a resend that leaves the continuation to a prompt on its way keeps it for
  // a reload without waiting on that write: its failure has a line of its own,
  // and the resend goes on.
  test("a resend left to the operator's prompt on its way, whose keeping for a reload fails, says so, and that prompt's row still carries the continuation", async ($, on) => {
    const state = stateCalls(on, ['carrying'])
    const seen = await session($, on)
    // the hook beneath that refuses the crossing's copy answers late.
    let refuse = () => {}
    seen.gates.set(C, new Promise<void>(resolve => (refuse = resolve)))
    seen.refuse = 1
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    let open = () => {}
    seen.gates.set(TYPED, new Promise<void>(resolve => (open = resolve)))
    const typed = prompt($, OPERATOR, TYPED)
    await flush($)
    state.refuse((key, value) => key === 'carrying' && value !== null)
    const logged = seen.logs.length
    refuse()
    await flush($)
    const lines = seen.logs.slice(logged)
    expect(lines.slice(0, 2)).toEqual([
      'the continuation was refused: blocked in the test; sending it again now (1 of 10).',
      'the input on its way carries the continuation.',
    ])
    expect(lines).toHaveLength(3)
    expect(lines[2]?.startsWith('the continuation left to the input on its way could not be kept: ')).toBe(true)
    expect(lines[2]).toContain(REFUSED)
    open()
    await typed
    expect(seen.rows.find(row => row.startsWith(TYPED))).toBe(`${TYPED}\n${LEAD}\n\n${C}`)
    expect(seen.submits).toEqual([])
  })
})

describe("the session's end", () => {
  // a claim made by the operator's prompt still on its way is not shown as
  // owed: that prompt carries it if it enters.
  test("the session ends while the operator's prompt that took the continuation is still on its way: the claimed continuation is not handed back", { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['owed'])
    const seen = await session($, on)
    await crossQueued($, seen)
    let open = () => {}
    seen.gates.set(TYPED, new Promise<void>(resolve => (open = resolve)))
    const typed = prompt($, OPERATOR, TYPED)
    await flush($)
    const at = state.count()
    const logged = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(state.since(at)).toEqual([
      'get owed @v1',
      'set owed null @v2',
    ])
    expect(seen.logs.slice(logged)).toEqual([])
    open()
    await typed
    await release($)
    await flush($)
  })

  // the timers stop first: a resend that comes due while the session's end
  // waits on its read of the record never fires.
  test("the session's end stops a waiting resend before it reads the record: a resend that comes due while that read is held sends nothing", async ($, on) => {
    let hold: Promise<void> | null = null
    on('state.get', { plugin: 'auto-handoff', key: 'owed' }, async (_$, e, next) => {
      const held = hold
      hold = null
      if (held !== null) await held
      return next(e)
    })
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length === 2)
    expect(seen.logs.some(line => line.includes('sending it again in 30 seconds (2 of 10).'))).toBe(true)
    let open = () => {}
    hold = new Promise<void>(resolve => (open = resolve))
    const ended = $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await flush($)
    // the session's end is held at its read of the record.
    expect(hold).toBe(null)
    expect(seen.ends).toEqual([])
    await seen.clock.advance(30_000)
    await flush($)
    open()
    await ended
    await flush($)
    expect(seen.drops).toHaveLength(2)
    expect(seen.submits).toEqual([])
  })
})

describe('a reload of the mod: the session start that follows', () => {
  // a refused copy waits 30 s to go again; the operator's prompt claims the
  // record and stays in the slow hooks beneath; the resend that comes due
  // leaves the continuation to it. then the mod reloads. the prompt's
  // dispatch outlives the test, and past a hook's budget the kit runs on
  // beneath the held hook, where the test engine has no implementation:
  // that rejection is let go.
  acrossReload(
    'the session start after a reload reads the resend wait first, then gives a claim in flight back and sends the continuation left to the input on its way',
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      const turnId = await begin($)
      await arm($)
      seen.refuse = 2
      await end($, turnId)
      await settle($, () => seen.drops.length === 2)
      seen.gates.set(TYPED, new Promise<void>(() => {}))
      void prompt($, OPERATOR, TYPED).catch((error: unknown) => {
        if (!String(error).includes(NO_HOOK)) throw error
      })
      await flush($)
      await seen.clock.advance(30_000)
      await flush($)
      expect(seen.logs).toContain('the input on its way carries the continuation.')
      return seen
    },
    async ($, on, kept) => {
      const state = stateCalls(on, ['resend', 'pending', 'message', 'clearWait', 'carrying', 'owed', 'failures'])
      const seen = await session($, on, { kept })
      expect(state.since(0)).toEqual([
        // the resend's wait, read first: the resend that came due cleared it.
        'get resend @v1',
        'get pending @v1',
        'get message @0',
        'get clearWait @0',
        // then, last: the continuation left to the input on its way, and the
        // claim that input made, given back.
        'get carrying @v1',
        'get owed @v1',
        'set owed { copy: copy, held, isCompacted: true, isGiven: false, text: C } if v1 @v2',
        'set carrying null @v2',
        'get failures @v1',
        `set resend { count: 2, due: ${(kept.now ?? 0) + 5_000}, held, text: C } @v2`,
      ])
      await seen.clock.advance(5_000)
      await settle($, () => seen.submits.length > 0)
      expect(seen.submits).toEqual([C])
    },
  )
})

// input that is not the operator's takes the continuation too, and nobody is
// there to send it again when it does not enter: a send that stood down for
// its claim, or was left to it, is made again, from a timer, once.
describe("the prompt pass: a claim by input that is not the operator's, given back", () => {
  const NOTICE_DROPPED = '<task-notification>DROP the helper finished</task-notification>'
  const notEntered = `the input from task-notification that was to carry the continuation did not enter (blocked in the test); ${GOES_ALONE}`

  // each prompt that entered with the continuation, as itself or beside it.
  const deliveries = (seen: Seen, text = C) =>
    seen.entered.filter(one => one.text === text || one.context.some(each => each.includes(text))).map(one => one.text)

  // a prompt claims and waits in a slow hook beneath the mod, until `open`.
  async function held($: Engine, seen: Seen, text = NOTICE_DROPPED, origin: PromptOrigin = TASK) {
    let open = () => {}
    seen.gates.set(text, new Promise<void>(resolve => (open = resolve)))
    const sent = prompt($, origin, text)
    await flush($)
    return { sent, open: () => open() }
  }

  // the copy the mod sends from its timer waits in the queue above it too.
  async function releaseSent($: Engine, seen: Seen) {
    await seen.clock.advance(1)
    await flush($)
    await release($)
    await flush($)
  }

  // once every wait is past, the continuation reached claude once, alone.
  async function wentAloneOnce(seen: Seen, text = C) {
    await drain(seen)
    expect(deliveries(seen, text)).toEqual([text])
  }

  test('the queued copy is dropped while a notice holds the claim, then that notice is dropped beneath the mod: the continuation goes on its own, once, and the next prompt carries nothing', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    const notice = await held($, seen)
    await release($)
    await flush($)
    expect(seen.logs.at(-1)).toBe(LEFT_TO_CLAIM)
    const logged = seen.logs.length
    notice.open()
    expect((await notice.sent).drop).toBe('blocked in the test')
    expect(seen.logs.slice(logged)).toEqual([notEntered])
    await releaseSent($, seen)
    await wentAloneOnce(seen)
    await prompt($, OPERATOR, TYPED)
    expect(beside(seen, TYPED)).not.toContain(NEXT)
    expect(deliveries(seen)).toEqual([C])
  })

  test('the same when the notice fails on its way beneath the mod', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    seen.failing.add(NOTICE)
    const notice = await held($, seen, NOTICE)
    const failed = failure(notice.sent)
    await release($)
    await flush($)
    expect(seen.logs.at(-1)).toBe(LEFT_TO_CLAIM)
    const logged = seen.logs.length
    notice.open()
    const why = await failed
    expect(seen.logs.slice(logged)).toEqual([`the input from task-notification that was to carry the continuation failed: ${why}; ${GOES_ALONE}`])
    await releaseSent($, seen)
    await wentAloneOnce(seen)
  })

  // the prompt of another plugin that names the command: the grant's mark is
  // the mod's own step before the hooks beneath.
  test("the same when the mod's own work before the hooks beneath fails: the input goes on without it, and the continuation goes on its own, once", { plugins: [QUEUE] }, async ($, on) => {
    on('state.set', { plugin: 'auto-handoff', key: 'grant' }, async (_$, e, next) => {
      if ((e.value as { isEntering?: boolean } | null)?.isEntering !== true) return next(e)
      await release($)
      await flush($)
      return { deny: REFUSED } as never
    })
    const seen = await session($, on)
    await crossQueued($, seen)
    await handoffCommand($, OPERATOR)
    const text = '/handoff sent by another plugin'
    await handoffPrompt($, { kind: 'plugin', name: 'other' }, '', 'handoff', { text })
    expect(seen.logs).toContain(LEFT_TO_CLAIM)
    expect(beside(seen, text)).not.toContain(NEXT)
    await releaseSent($, seen)
    await wentAloneOnce(seen)
  })

  // after a clear no summary holds the work, so a continuation that is not
  // sent leaves claude with nothing.
  const HOLD_CLEARED: Plugin = {
    name: 'hold-cleared',
    tier: 'prepend',
    register(on) {
      const waiting: (() => void)[] = []
      on('prompt.submit', async (_$, e, next) => {
        const isCopy =
          e.origin.kind === 'plugin' &&
          e.origin.name === 'auto-handoff' &&
          e.text.startsWith('You are on the other side of a handoff: this session was just cleared.')
        if (isCopy) await new Promise<void>(resolve => waiting.push(resolve))
        return next(e)
      })
      on('command.run', { command: 'let-go' }, () => {
        for (const resolve of waiting.splice(0)) resolve()
        return { text: '' }
      })
    },
  }
  test("after a clear, the queued copy is dropped while another session's message holds the claim, then that message is dropped beneath the mod: the continuation goes on its own, once", { plugins: [NEW_ID_AT_CLEAR, HOLD_CLEARED] }, async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    await flush($)
    await engineClears($)
    const peer = await held($, seen, 'DROP a message from another session', { kind: 'peer' })
    const letGo = () => $.command.run({ command: 'let-go', args: '', origin: OPERATOR, presentation: { isFullscreen: false, columns: 80 } })
    await letGo()
    await flush($)
    const logged = seen.logs.length
    peer.open()
    expect((await peer.sent).drop).toBe('blocked in the test')
    expect(seen.logs.slice(logged)).toEqual([
      `the input from peer that was to carry the continuation did not enter (blocked in the test); ${GOES_ALONE}`,
    ])
    await seen.clock.advance(1)
    await flush($)
    await letGo()
    await flush($)
    await wentAloneOnce(seen, CL)
  })

  test("a resend at once whose hold misses for a notice's claim, then that notice dropped beneath the mod: the continuation goes on its own, once", async ($, on) => {
    const across = claimAcrossHold($, on)
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 1
    const open = across.arm(seen, 1, NOTICE_DROPPED, TASK)
    await end($, turnId)
    await flush($)
    const notice = across.typed()
    expect(notice).not.toBe(null)
    const logged = seen.logs.length
    open()
    expect((await notice)?.drop).toBe('blocked in the test')
    expect(seen.logs.slice(logged)).toEqual([notEntered])
    await wentAloneOnce(seen)
  })

  test("the hold timer's crossing whose hold misses for a notice's claim, then that notice dropped beneath the mod: the continuation goes on its own, once", { plugins: [IN_FLIGHT] }, async ($, on) => {
    const across = claimAcrossHold($, on)
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    const open = across.arm(seen, 0, NOTICE_DROPPED, TASK)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.logs.some(line => line.startsWith('compacted ')))
    const notice = across.typed()
    expect(notice).not.toBe(null)
    const logged = seen.logs.length
    open()
    expect((await notice)?.drop).toBe('blocked in the test')
    expect(seen.logs.slice(logged)).toEqual([notEntered])
    await wentAloneOnce(seen)
  })

  // the copy is still in the queue: it is on its way, and nothing more is sent.
  test('a notice dropped beneath the mod while the copy still waits in the queue: nothing more is sent, and that copy enters, once', { plugins: [QUEUE] }, async ($, on) => {
    const state = stateCalls(on, ['resend'])
    const seen = await session($, on)
    await crossQueued($, seen)
    const at = state.count()
    const logged = seen.logs.length
    expect((await prompt($, TASK, NOTICE_DROPPED)).drop).toBe('blocked in the test')
    await seen.clock.advance(1)
    await flush($)
    expect(seen.logs.slice(logged)).toEqual([
      `the input from task-notification that was to carry the continuation did not enter (blocked in the test); ${OWED_AGAIN}`,
    ])
    expect(state.since(at)).toEqual([])
    await release($)
    await flush($)
    await wentAloneOnce(seen)
    expect(seen.logs.slice(logged + 1)).toEqual([])
  })
})

// the session's end, and a later handoff's crossing, take a claim by input
// that is not the operator's for what it is: nothing has reached claude.
describe("a claim by input that is not the operator's, before that input has entered", () => {
  const NOTICE_DROPPED = '<task-notification>DROP the helper finished</task-notification>'
  const ENDED = 'the session had ended, with the continuation in its transcript.'

  async function held($: Engine, seen: Seen, text = NOTICE_DROPPED) {
    let open = () => {}
    seen.gates.set(text, new Promise<void>(resolve => (open = resolve)))
    const sent = prompt($, TASK, text)
    await flush($)
    return { sent, open: () => open() }
  }

  test("the session ends while a notice that took the continuation is still on its way: the continuation goes in the transcript, and the notice's refusal says the session had ended", { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    const notice = await held($, seen)
    const logged = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    const shownAtEnd = seen.logs.slice(logged)
    expect(shownAtEnd[0]).toBe('the session ended (prompt_input_exit) before the continuation prompt reached Claude.')
    handedBack(shownAtEnd.slice(1))
    notice.open()
    expect((await notice.sent).drop).toBe('blocked in the test')
    expect(seen.logs.slice(logged + shownAtEnd.length)).toEqual([
      `the input from task-notification that was to carry the continuation did not enter (blocked in the test); ${ENDED}`,
    ])
    await release($)
    await flush($)
  })

  test('once that notice entered, a session end hands nothing back', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    expect((await prompt($, TASK, NOTICE)).drop).toBeUndefined()
    const logged = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.logs.slice(logged)).toEqual([])
    await release($)
    await flush($)
  })

  // the end stops the timers first: a send armed for a notice refused while
  // the end reads the record would fire in the conversation that follows.
  test("an idle handoff's notice refused while the session's end reads the record: nothing is sent, and the end hands the continuation back", async ($, on) => {
    let hold: Promise<void> | null = null
    on('state.get', { plugin: 'auto-handoff', key: 'owed' }, async (_$, e, next) => {
      const waits = hold
      hold = null
      if (waits !== null) await waits
      return next(e)
    })
    const seen = await idleSession($, on)
    const asking = await asked($, seen)
    await arm($)
    await end($, asking)
    await flush($)
    const notice = await held($, seen)
    const logged = seen.logs.length
    let open = () => {}
    hold = new Promise<void>(resolve => (open = resolve))
    const ended = $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    await flush($)
    expect(hold).toBe(null)
    notice.open()
    await notice.sent
    await seen.clock.advance(1)
    await flush($)
    open()
    await ended
    await drain(seen)
    expect(seen.submits.filter(text => text.includes(NEXT))).toEqual([])
    expect(seen.logs.slice(logged)).toContain('the session ended (prompt_input_exit) before the continuation prompt reached Claude.')
    expect(seen.logs.slice(logged)).toContain(NEXT)
  })

  test("the session ends while the operator's prompt that took the continuation is still on its way, and that prompt is then dropped: no line says the transcript has the continuation", { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    let open = () => {}
    seen.gates.set(TYPED_DROPPED, new Promise<void>(resolve => (open = resolve)))
    const typed = prompt($, OPERATOR, TYPED_DROPPED)
    await flush($)
    const logged = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    open()
    expect((await typed).drop).toBe('blocked in the test')
    expect(seen.logs.slice(logged).filter(line => line.includes('transcript') || line.includes(NEXT))).toEqual([])
    await release($)
    await flush($)
  })

  test('once a notice carried the continuation, a later handoff shows nothing of it', { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    expect((await prompt($, TASK, NOTICE)).drop).toBeUndefined()
    const turnId = await begin($, NOTICE)
    await arm($, { continuation_prompt: LATER })
    const logged = seen.logs.length
    await end($, turnId)
    await flush($)
    expect(seen.logs.slice(logged)).not.toContain('a later handoff replaced a continuation that had not reached Claude.')
    await releaseSent($, seen)
    await drain(seen)
    expect(seen.submits).toEqual([C2])
  })

  // the record is the later handoff's by the time the notice is refused: the
  // earlier continuation is in the transcript, and nothing sends it.
  test("after an idle handoff, a later handoff crosses while a notice that took the waiting continuation is still on its way, then that notice is dropped: the earlier one is not sent", async ($, on) => {
    const seen = await idleSession($, on)
    const asking = await asked($, seen)
    await arm($)
    await end($, asking)
    await flush($)
    const notice = await held($, seen)
    const turnId = await begin($, 'the later turn')
    await arm($, { continuation_prompt: LATER })
    await end($, turnId)
    await flush($)
    const after = seen.logs.length
    notice.open()
    expect((await notice.sent).drop).toBe('blocked in the test')
    expect(seen.logs.slice(after)[0]).toBe(
      "the input from task-notification that was to carry the continuation did not enter (blocked in the test); a later handoff's continuation is owed instead.",
    )
    await drain(seen)
    expect(seen.submits.filter(text => text.startsWith(HEADER))).toEqual([C2])
  })

  test("a later handoff that crosses while a notice that took the continuation is still on its way shows that continuation: nothing had reached Claude", { plugins: [QUEUE] }, async ($, on) => {
    const seen = await session($, on)
    await crossQueued($, seen)
    const notice = await held($, seen)
    const turnId = await begin($, 'the later turn')
    await arm($, { continuation_prompt: LATER })
    const logged = seen.logs.length
    await end($, turnId)
    await flush($)
    expect(seen.logs.slice(logged)).toContain('a later handoff replaced a continuation that had not reached Claude.')
    expect(seen.logs.slice(logged)).toContain(NEXT)
    const after = seen.logs.length
    notice.open()
    expect((await notice.sent).drop).toBe('blocked in the test')
    expect(seen.logs.slice(after)[0]).toBe(
      "the input from task-notification that was to carry the continuation did not enter (blocked in the test); a later handoff's continuation is owed instead.",
    )
    await releaseSent($, seen)
    await drain(seen)
    expect(seen.submits).toEqual([C2])
  })

  async function releaseSent($: Engine, seen: Seen) {
    await seen.clock.advance(1)
    await flush($)
    await release($)
    await flush($)
  }
})
