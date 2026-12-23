// after an idle handoff, the continuation waits for input. the first input
// that starts a turn has it beside it, whoever sent it (the operator, a
// background task's notice, another session's message, a schedule). a turn can
// still start without it: its input passed the mod's prompt hook before the
// compaction was done. once such a turn ends, however it ended, claude is
// awake and the operator is still away, so the plugin sends the continuation
// as a prompt of its own, as a crossing does. with no input at all, nothing is
// sent. whatever the order of input and send, the continuation reaches claude
// once. the one exception: where input that is not the operator's had it
// beside it, and the turn it started ended in an error or a refusal, it is
// sent once more.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { On, PromptOrigin } from 'claude-code'
import { OWED, takes } from '../hooks/register'
import type { OwedContinuation, PendingHandoff } from '../types'
import type { Options, Seen } from './harness'
import {
  AFTER_COMPACTION, HEADER, HINT, HOLD, IN_FLIGHT, NEXT, OPERATOR, OWN, PRESENTATION, SESSION_ID, STATE, acrossReload, arm, begin, beside, command, drain,
  enclosed, end, flush, offElsewhere, prompt, refusals, refuse, session, settle,
} from './harness'
import { armedClear, start } from './clear-shared'
import { ASK, asked, idleSession } from './idle-shared'

// a background task's notice, dequeued while the session is idle: it starts
// a turn, so it carries no turn id.
const NOTICE = '<task-notification>the helper finished</task-notification>'
const SECOND = '<task-notification>the second helper finished</task-notification>'
const TASK: PromptOrigin = { kind: 'task-notification' }
const BACK = 'back again'
// the continuation as the mod sends it, with no subagent running, and the
// block of claude's own prompt in it, which every delivery holds.
const CONTINUATION = `${HEADER} ${AFTER_COMPACTION}\n\n${enclosed(NEXT)}`
const BLOCK = enclosed(NEXT)
// senders other than the operator.
const OTHERS: PromptOrigin[] = [
  TASK,
  { kind: 'peer' },
  { kind: 'channel', server: 'slack' },
  { kind: 'scheduled-trigger' },
  { kind: 'plugin', name: 'other' },
]

// above the mod: counts each copy of the continuation the mod submits, and,
// after /copies hold, holds each in the engine's queue until /copies release,
// as a prompt queued behind a running turn waits. a copy the mod's timer
// raised skips the mod's own prompt hook, not this one (re-entry is per
// plugin). a plugin runs in a scope of its own, so the header is spelled
// out here.
const COPIES: Plugin = {
  name: 'copies',
  tier: 'prepend',
  register(on) {
    let isHolding = false
    const held: (() => void)[] = []
    on('prompt.submit', async ($, e, next) => {
      const isCopy =
        e.origin.kind === 'plugin' &&
        e.origin.name === 'auto-handoff' &&
        e.text.startsWith('You are on the other side of a handoff: this session was just compacted.')
      if (!isCopy) return next(e)
      await $.ui.log('copies: one submitted')
      if (isHolding) await new Promise<void>(resolve => held.push(resolve))
      return next(e)
    })
    on('command.run', { command: 'copies' }, (_$, e) => {
      isHolding = e.args === 'hold'
      if (!isHolding) for (const resolve of held.splice(0)) resolve()
      return { text: '' }
    })
  },
}

function copies($: Engine, args: 'hold' | 'release') {
  return $.command.run({ command: 'copies', args, origin: OPERATOR, presentation: PRESENTATION })
}

// how many copies of the continuation the mod submitted (COPIES).
function sent(seen: Seen): number {
  return seen.logs.filter(line => line === 'copies: one submitted').length
}

// how many times the continuation reached claude: rows that hold it (a
// prompt of its own, or another input's row that carried it), and prompts
// that took it beside them as context.
function deliveries(seen: Seen): number {
  return (
    seen.rows.filter(row => row.includes(BLOCK)).length +
    seen.entered.filter(one => one.context.some(text => text.includes(BLOCK))).length
  )
}

// the continuations of the mod's own that entered, each as a prompt of its own.
function ownPrompts(seen: Seen): string[] {
  return seen.submits.filter(text => text.startsWith(HEADER))
}

// the idle request's turn hands off; the crossing compacts with claude's
// hint, and nothing of the continuation has reached claude. `before`: what a
// test sets before that turn ends.
async function idleHandoff($: Engine, on: On, options: Options = {}, before?: (seen: Seen) => void): Promise<Seen> {
  const seen = await idleSession($, on, options)
  const turnId = await asked($, seen)
  before?.(seen)
  await arm($)
  await end($, turnId)
  await flush($)
  expect(seen.compacts).toEqual([OWN])
  expect(deliveries(seen)).toBe(0)
  return seen
}

// a turn that input from `origin` starts without the continuation, in its row
// or beside it: the input passed the mod's prompt hook before the compaction
// was done, so only its row comes here. the turn's id comes back.
async function otherTurn($: Engine, seen: Seen, origin: PromptOrigin = TASK, text = NOTICE): Promise<string> {
  await $.session.append({
    message: { type: 'user', content: [{ type: 'text', text }] },
    door: 'prompt',
    origin,
    uuid: `row-${text}`,
  } as Parameters<Engine['session']['append']>[0])
  expect(seen.rows.at(-1)).toBe(text)
  expect(beside(seen, text)).not.toContain(NEXT)
  return begin($, text)
}

// the operator types a prompt over the running turn `turnId`: as measured
// live, its prompt hook runs now, with that turn's id, and its row waits in
// the queue until the turn ends (queuedRow).
async function typedOver($: Engine, seen: Seen, turnId: string, text = BACK) {
  seen.queuedOver.add(text)
  await prompt($, OPERATOR, text, turnId)
}

// the row of the operator's prompt that waited in the queue over a running
// turn, as the engine stores it when it dequeues the prompt at that turn's
// end: by door prompt, and a turn of its own follows.
function queuedRow($: Engine, text = BACK) {
  return $.session.append({
    message: { type: 'user', content: [{ type: 'text', text }] },
    door: 'prompt',
    origin: OPERATOR,
    uuid: `row-${text}`,
  } as Parameters<Engine['session']['append']>[0])
}

// a slow hook beneath the mod (a settings UserPromptSubmit hook) holds the
// mod's copy after the mod's own prompt hook let it through, until `open`.
function slowBeneath(seen: Seen): () => void {
  let open = () => {}
  seen.gates.set(CONTINUATION, new Promise<void>(resolve => (open = resolve)))
  return () => open()
}

// an operator's queued row stored at the mod's first write to the owed record
// after `arm`, which the hooks beneath the mod pause; with `isTaking`, the
// first write that takes the record (marks it given), past the crossing's
// own mark that its compaction is done. `read-first`: the row reads the
// record before that write lands, and its own write waits until that write
// has landed. `claim-first`: the row is stored whole, its claim included,
// before that write lands. the record's key (OWED) and the test of a write
// that takes it (takes) come from the mod. this file's import of the module
// is an instance of its own, not the plugin's, so only plain values and pure
// functions such as these are read from it.
function rowAcrossWrite($: Engine, on: On, order: 'read-first' | 'claim-first' = 'read-first', isTaking = false) {
  let isArmed = false
  let isFired = false
  let row: Promise<unknown> = Promise.resolve()
  let onRead: (() => void) | null = null
  let hasLanded: Promise<void> | null = null
  on('state.get', { plugin: OWED.plugin, key: OWED.key }, async (_$, e, next) => {
    const read = await next(e)
    const reader = onRead
    onRead = null
    reader?.()
    return read
  })
  on('state.set', { plugin: OWED.plugin, key: OWED.key }, async (_$, e, next) => {
    const isTarget = isArmed && (!isTaking || takes(e.value))
    if (isTarget && order === 'claim-first') {
      isArmed = false
      isFired = true
      row = queuedRow($)
      await row
      return next(e)
    }
    if (isTarget) {
      isArmed = false
      isFired = true
      let landed = () => {}
      hasLanded = new Promise<void>(resolve => (landed = resolve))
      const isRead = new Promise<void>(resolve => (onRead = resolve))
      row = queuedRow($)
      await isRead
      const result = await next(e)
      landed()
      return result
    }
    if (hasLanded !== null) await hasLanded
    return next(e)
  })
  return {
    arm: () => {
      isArmed = true
    },
    isFired: () => isFired,
    row: () => row,
  }
}

describe('after an idle handoff, other input that starts a turn', () => {
  for (const origin of OTHERS) {
    test(`after an idle handoff, input from ${origin.kind} that starts a turn has the continuation beside it, and neither that turn's end nor later input brings it again`, { plugins: [COPIES] }, async ($, on) => {
      const seen = await idleHandoff($, on)
      await prompt($, origin, NOTICE)
      expect(seen.rows.at(-1)).toBe(NOTICE)
      expect(beside(seen, NOTICE)).toContain(CONTINUATION)
      await end($, await begin($, NOTICE))
      await flush($)
      await drain(seen)
      expect(sent(seen)).toBe(0)
      await prompt($, OPERATOR, BACK)
      expect(beside(seen, BACK)).not.toContain(NEXT)
      expect(deliveries(seen)).toBe(1)
    })
  }
})

describe('after an idle handoff, the end of a turn that other input started', () => {
  for (const origin of OTHERS) {
    test(`after an idle handoff, a turn that input from ${origin.kind} started without the continuation is followed by it, as a prompt of its own`, async ($, on) => {
      const seen = await idleHandoff($, on)
      const turnId = await otherTurn($, seen, origin)
      // nothing goes while that turn runs.
      expect(deliveries(seen)).toBe(0)
      await end($, turnId)
      await flush($)
      expect(ownPrompts(seen)).toEqual([CONTINUATION])
      // its own row: no lead, and no other input's text with it.
      expect(seen.rows.at(-1)).toBe(CONTINUATION)
      expect(deliveries(seen)).toBe(1)
    })
  }

  // the notice's turn had the continuation beside it, and failed: nobody is
  // there to start the next one.
  for (const reason of ['error', 'refusal'] as const) {
    test(`after an idle handoff, a notice's turn that took the continuation and ends in ${reason} is followed by it`, async ($, on) => {
      const seen = await idleHandoff($, on)
      await prompt($, TASK, NOTICE)
      const turnId = await begin($, NOTICE)
      expect(ownPrompts(seen)).toEqual([])
      await end($, turnId, reason)
      await flush($)
      await drain(seen)
      expect(ownPrompts(seen)).toEqual([CONTINUATION])
      expect(seen.rows.at(-1)).toBe(CONTINUATION)
    })
  }

  for (const reason of ['answer', 'aborted'] as const) {
    test(`after an idle handoff, a notice's turn that took the continuation and ends as ${reason} is followed by nothing`, async ($, on) => {
      const seen = await idleHandoff($, on)
      await prompt($, TASK, NOTICE)
      await end($, await begin($, NOTICE), reason)
      await flush($)
      await end($, await otherTurn($, seen, TASK, SECOND), 'error')
      await flush($)
      await drain(seen)
      expect(ownPrompts(seen)).toEqual([])
    })
  }

  test("after an idle handoff, the failed turn's send is the only one: a turn that starts ahead of it, and its own failed turn, send no other copy", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    await prompt($, TASK, NOTICE)
    const turnId = await begin($, NOTICE)
    await copies($, 'hold')
    await end($, turnId, 'error')
    await flush($)
    expect(sent(seen)).toBe(1)
    // the copy waits in the queue; a second notice's turn starts first.
    await end($, await otherTurn($, seen, TASK, SECOND))
    await flush($)
    await copies($, 'release')
    await flush($)
    await end($, await begin($, CONTINUATION), 'error')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(ownPrompts(seen)).toEqual([CONTINUATION])
  })

  // the decision makes no exception for how that turn ended: an answer, an
  // error, a refusal, or the operator's Esc.
  for (const reason of ['error', 'refusal', 'aborted'] as const) {
    test(`after an idle handoff, a notice's turn that ends as ${reason} is followed by the continuation too`, async ($, on) => {
      const seen = await idleHandoff($, on)
      await end($, await otherTurn($, seen), reason)
      await flush($)
      expect(ownPrompts(seen)).toEqual([CONTINUATION])
      await drain(seen)
      expect(deliveries(seen)).toBe(1)
    })
  }

  test("after an idle handoff, the continuation sent at a notice's turn end is sent once: a second notice's turn that starts ahead of it sends no other copy", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    await copies($, 'hold')
    await end($, await otherTurn($, seen))
    await flush($)
    // the copy waits in the queue; the second notice starts its turn first.
    await end($, await otherTurn($, seen, TASK, SECOND))
    await flush($)
    await copies($, 'release')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  test("after an idle handoff, once the continuation sent at a notice's turn end has entered, later turn ends send nothing", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    await end($, await otherTurn($, seen))
    await flush($)
    expect(ownPrompts(seen)).toEqual([CONTINUATION])
    await end($, await begin($, CONTINUATION))
    await end($, await otherTurn($, seen, TASK, SECOND))
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  test("after the continuation went at the end of a notice's turn, the operator's prompt that enters ahead of it carries it, and the queued copy does not enter", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    await copies($, 'hold')
    await end($, await otherTurn($, seen))
    await flush($)
    await prompt($, OPERATOR, BACK)
    expect(beside(seen, BACK)).toContain(NEXT)
    await end($, await begin($, BACK))
    await copies($, 'release')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(ownPrompts(seen)).toEqual([])
    expect(deliveries(seen)).toBe(1)
  })

  test("after an idle handoff, a continuation sent at a notice's turn end and refused is sent again, as a crossing's is", async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    seen.refuse = 1
    await end($, turnId)
    await flush($)
    await drain(seen)
    expect(seen.drops).toEqual([CONTINUATION])
    expect(ownPrompts(seen)).toEqual([CONTINUATION])
    expect(deliveries(seen)).toBe(1)
  })

  // the switches decide whether claude hands off; this handoff has crossed,
  // and its continuation is the plan of a context already compacted.
  test("after an idle handoff, auto-handoff turned off before a notice's turn ends: the continuation still goes at that turn's end", async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    offElsewhere(seen)
    await end($, turnId)
    await flush($)
    expect(ownPrompts(seen)).toEqual([CONTINUATION])
  })

  test("after an idle handoff, the idle handoff turned off before a notice's turn ends: the continuation still goes at that turn's end", async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    await command($, 'idle off')
    await end($, turnId)
    await flush($)
    expect(ownPrompts(seen)).toEqual([CONTINUATION])
  })

  acrossReload(
    "after an idle handoff and a reload of the mod, the end of a notice's turn still sends the continuation",
    {},
    async ($, on, kept) => idleHandoff($, on, { kept }),
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      // the reload gave nothing back, so it sends nothing on its own: the
      // idle continuation still waits for the next input.
      await drain(seen)
      expect(ownPrompts(seen)).toEqual([])
      await end($, await otherTurn($, seen))
      await flush($)
      expect(ownPrompts(seen)).toEqual([CONTINUATION])
    },
  )
})

// a later handoff that crosses while an idle handoff's continuation still
// waits replaces it, as before: the later one is the plan claude goes on
// with. the one it replaced has not reached claude, so it goes in the
// transcript, with a line that says why, as the session end does for one
// still owed.
const SECOND_PLAN = 'continue with module gamma'
// the session's safety copy, which each arm writes over.
const COPY = `${STATE}/last-${SESSION_ID}.md`
const REPLACED = 'a later handoff replaced a continuation that had not reached Claude'

describe('a later handoff that crosses while an idle continuation still waits', () => {
  for (const origin of [TASK, { kind: 'peer' } as PromptOrigin]) {
    test(`after an idle handoff, a handoff armed in a turn that input from ${origin.kind} started replaces the waiting continuation, which goes in the transcript; the later one reaches claude as before`, async ($, on) => {
      const seen = await idleHandoff($, on)
      const turnId = await otherTurn($, seen, origin)
      await arm($, { continuation_prompt: SECOND_PLAN })
      const before = seen.logs.length
      await end($, turnId)
      await flush($)
      await drain(seen)
      const after = seen.logs.slice(before)
      // the replaced continuation and the reason, in the transcript.
      expect(after.some(line => line.includes(REPLACED))).toBe(true)
      expect(after).toContain(NEXT)
      // the session's safety copy holds the later handoff's prompts by now,
      // so no line points to it for the replaced one.
      expect(after.filter(line => line.startsWith('Both prompts are also in'))).toEqual([])
      expect(seen.files.get(COPY)).toContain(SECOND_PLAN)
      // as before: the later handoff compacts and sends its own continuation,
      // which reaches claude once, and the replaced one reaches claude never.
      expect(seen.compacts).toEqual([OWN, OWN])
      expect(ownPrompts(seen)).toEqual([`${HEADER} ${AFTER_COMPACTION}\n\n${enclosed(SECOND_PLAN)}`])
      expect(seen.rows.filter(row => row.includes(enclosed(SECOND_PLAN))).length).toBe(1)
      expect(deliveries(seen)).toBe(0)
    })
  }

  // the waiting continuation was sent at a notice's turn end, and its copy is
  // still held beneath the mod (a slow hook there) when the next notice's
  // turn arms and crosses. that copy is past the mod's prompt hook and
  // outlives the crossing: once the hook beneath lets it through, it enters.
  // so nothing says it was replaced, and it reaches claude once.
  test('after an idle handoff, a handoff that crosses while the continuation sent for the waiting one is still held beneath the mod shows nothing: that copy still reaches claude', async ($, on) => {
    const seen = await idleHandoff($, on)
    const first = await otherTurn($, seen)
    const open = slowBeneath(seen)
    await end($, first)
    await flush($)
    const turnId = await otherTurn($, seen, { kind: 'peer' })
    await arm($, { continuation_prompt: SECOND_PLAN })
    const before = seen.logs.length
    await end($, turnId)
    await flush($)
    expect(deliveries(seen)).toBe(0)
    open()
    await flush($)
    await drain(seen)
    const after = seen.logs.slice(before)
    expect(after.some(line => line.includes(REPLACED))).toBe(false)
    expect(deliveries(seen)).toBe(1)
  })

  test("after an idle handoff, a handoff armed in the turn the operator's input started, which carried the waiting continuation, shows nothing: that continuation reached claude", async ($, on) => {
    const seen = await idleHandoff($, on)
    await prompt($, OPERATOR, BACK)
    expect(beside(seen, BACK)).toContain(NEXT)
    const turnId = await begin($, BACK)
    await arm($, { continuation_prompt: SECOND_PLAN })
    const before = seen.logs.length
    await end($, turnId)
    await flush($)
    await drain(seen)
    const after = seen.logs.slice(before)
    expect(after.some(line => line.includes(REPLACED))).toBe(false)
    expect(after).not.toContain(NEXT)
    expect(ownPrompts(seen)).toEqual([`${HEADER} ${AFTER_COMPACTION}\n\n${enclosed(SECOND_PLAN)}`])
  })

  test('after an idle handoff, a later handoff whose continuation is the same text shows nothing: the same plan still reaches claude', async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen, { kind: 'peer' })
    await arm($)
    const before = seen.logs.length
    await end($, turnId)
    await flush($)
    await drain(seen)
    const after = seen.logs.slice(before)
    expect(after.some(line => line.includes(REPLACED))).toBe(false)
    expect(ownPrompts(seen)).toEqual([CONTINUATION])
    expect(deliveries(seen)).toBe(1)
  })
})

describe("after an idle handoff, the operator's input and the turns that keep it", () => {
  test('after an idle handoff with no input, no continuation is sent, however long it waits', async ($, on) => {
    const seen = await idleHandoff($, on)
    await drain(seen)
    expect(seen.submits.filter(text => !text.startsWith(ASK))).toEqual([])
    expect(deliveries(seen)).toBe(0)
  })

  test("after an idle handoff, the operator's input first carries the continuation; a notice's turn after it sends nothing", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    await prompt($, OPERATOR, BACK)
    expect(beside(seen, BACK)).toContain(NEXT)
    await end($, await begin($, BACK))
    await end($, await otherTurn($, seen))
    await drain(seen)
    expect(sent(seen)).toBe(0)
    expect(deliveries(seen)).toBe(1)
  })

  // a prompt delivered into a running turn with a row of its own, by door
  // delivery, as the engine's declarations allow; not seen live (2.1.316),
  // where one typed while a tool ran came as an attachment (the next test).
  test("after an idle handoff, the operator's prompt delivered into a notice's running turn carries the continuation on its row, and that turn's end sends nothing", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    await prompt($, OPERATOR, BACK, turnId)
    expect(seen.rows.at(-1)?.startsWith(BACK)).toBe(true)
    expect(seen.rows.at(-1)).toContain(NEXT)
    await end($, turnId)
    await drain(seen)
    expect(sent(seen)).toBe(0)
    expect(deliveries(seen)).toBe(1)
  })

  // live (2.1.316): a prompt typed while the notice's turn ran a tool passed
  // the prompt hooks at once, with that turn's id, and rode on the tool's
  // result as a queued_command attachment; sent with the send-now key, the
  // same, the tool's command moved to the background and the turn not ended.
  // no row the carrier hook hears came, so it carried nothing, and the
  // continuation went at that turn's end.
  test("after an idle handoff, the operator's prompt that rides into a notice's running turn as an attachment carries nothing, and at that turn's end the continuation goes as a prompt of its own", async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    seen.attached.add(BACK)
    await prompt($, OPERATOR, BACK, turnId)
    expect(seen.rows.at(-1)).toBe(NOTICE)
    expect(beside(seen, BACK)).not.toContain(NEXT)
    await end($, turnId)
    await flush($)
    expect(ownPrompts(seen)).toEqual([CONTINUATION])
    await drain(seen)
    expect(deliveries(seen)).toBe(1)
  })

  test("after an idle handoff, the operator's prompt on its way as a notice's turn ends carries the continuation, and the turn end sends no copy", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    // typed after the notice's turn began, with no turn id, and still passing
    // the hooks beneath the mod when the turn-end hook runs.
    let open = () => {}
    seen.gates.set(BACK, new Promise<void>(resolve => (open = resolve)))
    const typed = prompt($, OPERATOR, BACK)
    await flush($)
    await end($, turnId)
    await flush($)
    open()
    await typed
    expect(beside(seen, BACK)).toContain(NEXT)
    await drain(seen)
    expect(sent(seen)).toBe(0)
    expect(deliveries(seen)).toBe(1)
  })

  // the operator's prompt enters while the mod's turn-end hook is still at
  // work: that hook's own reads hold the moment its dispatch began.
  test("after an idle handoff, the operator's prompt that enters inside a notice's turn end carries the continuation, and that turn end sends no copy", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    seen.atTurnEnd = async () => {
      await prompt($, OPERATOR, BACK)
    }
    await end($, turnId)
    await flush($)
    expect(beside(seen, BACK)).toContain(NEXT)
    await drain(seen)
    expect(sent(seen)).toBe(0)
    expect(deliveries(seen)).toBe(1)
  })

  // live (2.1.316), a prompt typed while the notice's turn wrote its answer,
  // with no tool result to come, passed the prompt hook at once with that
  // turn's id; it waited in the queue, and its row was stored by door prompt
  // as the turn ended, 18 ms after it, before the mod's turn-end check: it
  // started a turn of its own.
  test("after an idle handoff, the operator's prompt queued over a notice's turn, whose row is stored as that turn ends, carries the continuation, and that turn end sends no copy", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    await typedOver($, seen, turnId)
    expect(seen.rows.at(-1)).toBe(NOTICE)
    seen.atTurnEnd = async () => {
      await queuedRow($)
    }
    await end($, turnId)
    await flush($)
    expect(seen.rows.at(-1)?.startsWith(BACK)).toBe(true)
    expect(seen.rows.at(-1)).toContain(NEXT)
    await end($, await begin($, BACK))
    await drain(seen)
    expect(sent(seen)).toBe(0)
    expect(deliveries(seen)).toBe(1)
  })

  // live (2.1.316), the send-now key over a notice's turn that was writing
  // its answer ended that turn as aborted; the prompt queued over it was
  // stored by door prompt as the turn ended, ahead of the mod's turn-end
  // check, and started a turn of its own. nothing is sent because that row
  // already carried the continuation.
  test("after an idle handoff, the send-now key over a notice's writing turn: the operator's prompt stored as that turn ends aborted has carried the continuation, so nothing is sent", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    await typedOver($, seen, turnId)
    seen.atTurnEnd = async () => {
      await queuedRow($)
    }
    await end($, turnId, 'aborted')
    await flush($)
    expect(seen.rows.at(-1)?.startsWith(BACK)).toBe(true)
    expect(seen.rows.at(-1)).toContain(NEXT)
    await end($, await begin($, BACK))
    await drain(seen)
    expect(sent(seen)).toBe(0)
    expect(deliveries(seen)).toBe(1)
  })

  // the other order: the queued prompt's row is stored after the mod's
  // turn-end hook sent the continuation, which waits in the queue above the
  // mod behind that prompt's turn.
  test("after the continuation went at the end of a notice's turn, the operator's queued prompt whose row is stored after it carries it, and the queued copy does not enter", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    await typedOver($, seen, turnId)
    await copies($, 'hold')
    await end($, turnId)
    await flush($)
    await queuedRow($)
    expect(seen.rows.at(-1)?.startsWith(BACK)).toBe(true)
    expect(seen.rows.at(-1)).toContain(NEXT)
    await end($, await begin($, BACK))
    await copies($, 'release')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(ownPrompts(seen)).toEqual([])
    expect(deliveries(seen)).toBe(1)
  })

  test("after an ordinary handoff, a notice's turn that starts ahead of the sent continuation ends with no second copy", { plugins: [COPIES] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await copies($, 'hold')
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    // the copy waits in the queue; the notice starts its turn first.
    await end($, await otherTurn($, seen))
    await flush($)
    await copies($, 'release')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })
})

// input that overlaps the mod's own copy of the continuation: the copy has
// passed the mod's prompt hook and waits beneath it (a slow settings hook), or
// it was sent from a timer, which skips the mod's prompt hook (re-entry), and
// waits in the queue. the send is shared by every crossing, so an ordinary
// one is here too.
describe('the continuation reaches claude once when input overlaps its send', () => {
  test("after an idle handoff, the continuation sent at a notice's turn end and held beneath the mod while the operator's queued row is stored reaches claude once", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    await typedOver($, seen, turnId)
    const open = slowBeneath(seen)
    await end($, turnId)
    await flush($)
    await queuedRow($)
    await end($, await begin($, BACK))
    open()
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  test("after an idle handoff, the continuation sent at a notice's turn end and held beneath the mod while the operator types a prompt reaches claude once", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    const open = slowBeneath(seen)
    await end($, turnId)
    await flush($)
    await prompt($, OPERATOR, BACK)
    await end($, await begin($, BACK))
    open()
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  test("after an ordinary handoff, the continuation held beneath the mod while the operator types a prompt reaches claude once", { plugins: [COPIES] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const open = slowBeneath(seen)
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    await prompt($, OPERATOR, BACK)
    await end($, await begin($, BACK))
    open()
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  test("after an ordinary handoff, the continuation held beneath the mod while the operator's queued row is stored reaches claude once", { plugins: [COPIES] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    const open = slowBeneath(seen)
    await end($, turnId)
    await flush($)
    expect(seen.compacts).toEqual([OWN])
    await queuedRow($)
    await end($, await begin($, BACK))
    open()
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  // a second notice, held in the hooks beneath the mod since before the
  // compaction was done, is still there as the first notice's turn ends: the
  // continuation is left to it, and
  // goes on its own, from a timer, once it entered and did not carry it. that
  // copy waits in the queue behind the second notice's turn, over which the
  // operator types a prompt; its row is stored as that turn ends.
  test("after an idle handoff, a second notice on its way as a notice's turn ends runs its turn, and the continuation sent after it, held in the queue while the operator's queued row is stored, reaches claude once", { plugins: [COPIES] }, async ($, on) => {
    let open = () => {}
    let second: Promise<unknown> = Promise.resolve()
    const seen = await idleHandoff($, on, {}, seen => {
      seen.gates.set(SECOND, new Promise<void>(resolve => (open = resolve)))
      seen.during = async () => {
        second = prompt($, TASK, SECOND)
        await flush($)
      }
    })
    const turnId = await otherTurn($, seen)
    await copies($, 'hold')
    await end($, turnId)
    await flush($)
    // left to the input on its way, as a crossing leaves it.
    expect(sent(seen)).toBe(0)
    open()
    await second
    expect(seen.rows.at(-1)).toBe(SECOND)
    const secondTurn = await begin($, SECOND)
    // the fallback goes from a timer due at once; the copy is held, so the
    // wait is for its submit, not for the clock to settle.
    await seen.clock.advance(1)
    await settle($, () => sent(seen) === 1)
    await typedOver($, seen, secondTurn)
    await end($, secondTurn)
    await flush($)
    await queuedRow($)
    await end($, await begin($, BACK))
    await copies($, 'release')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  // the same window on an ordinary crossing: its copy was refused twice, and
  // the resend due 30 s on, from a timer, waits in the queue while the
  // operator's queued row is stored.
  test("after an ordinary handoff, a resent copy waiting in the queue while the operator's queued row is stored reaches claude once", { plugins: [COPIES] }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length === 2)
    await copies($, 'hold')
    await seen.clock.advance(30_000)
    await settle($, () => sent(seen) === 3)
    await queuedRow($)
    await end($, await begin($, BACK))
    await copies($, 'release')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(3)
    expect(deliveries(seen)).toBe(1)
  })

  // the window a resend at once leaves: the copy was refused once, and the
  // resend checks that the continuation is still owed, writes the failure
  // count, then holds the record for its copy. the operator's queued row is
  // stored as that count is written, so it claims the record before the hold.
  test("after an ordinary handoff, a copy refused once whose resend at once holds the record after the operator's queued row claimed it reaches claude once", async ($, on) => {
    let row: Promise<unknown> | null = null
    on('state.set', { plugin: OWED.plugin, key: 'failures' }, async (_$, e, next) => {
      const written = await next(e)
      if (e.value === 1 && row === null) {
        row = queuedRow($)
        await row
      }
      return written
    })
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 1
    await end($, turnId)
    await flush($)
    expect(row).not.toBe(null)
    expect(seen.drops).toEqual([CONTINUATION])
    await end($, await begin($, BACK))
    await drain(seen)
    expect(deliveries(seen)).toBe(1)
  })

  // a crossing that runs from a timer sends its copy from there too: the
  // hold timer's, once the input that started a turn first had none start
  // (the compaction was refused as a turn in flight, then the hold ran out).
  // its copy waits in the queue while the operator's queued row is stored.
  test("after an ordinary handoff held over for a turn that never started, the copy the hold timer's crossing sends, waiting in the queue while the operator's queued row is stored, reaches claude once", { plugins: [IN_FLIGHT, COPIES] }, async ($, on) => {
    const seen = await session($, on)
    await refuse($)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(refusals(seen)).toBe(1)
    expect(seen.compacts).toEqual([])
    await copies($, 'hold')
    await seen.clock.advance(HOLD)
    await settle($, () => sent(seen) === 1)
    expect(seen.compacts).toEqual([OWN])
    await queuedRow($)
    await end($, await begin($, BACK))
    await copies($, 'release')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  // the same from the callback of a /clear the engine refused: the handoff
  // compacts instead, after the turn-end hook returned.
  test("after a clear-shaped handoff whose /clear was refused, the copy the crossing that compacts instead sends, waiting in the queue while the operator's queued row is stored, reaches claude once", { plugins: [COPIES] }, async ($, on) => {
    const seen = await start($, on)
    seen.clear = 'refused'
    await copies($, 'hold')
    await armedClear($)
    await settle($, () => sent(seen) === 1)
    expect(seen.compacts).toEqual([OWN])
    await queuedRow($)
    await end($, await begin($, BACK))
    await copies($, 'release')
    await flush($)
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  })

  // the window a compare-and-set leaves: the row read the record before the
  // mod's write at the turn end, and tries its own claim after it.
  test("after an idle handoff, an operator's row that read the record before the mod's write at a notice's turn end, and claims after it, leaves the continuation reaching claude once", { plugins: [COPIES] }, async ($, on) => {
    const across = rowAcrossWrite($, on)
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    await typedOver($, seen, turnId)
    across.arm()
    await end($, turnId)
    await across.row()
    await flush($)
    expect(across.isFired()).toBe(true)
    await end($, await begin($, BACK))
    await drain(seen)
    expect(deliveries(seen)).toBe(1)
  })

  test("after an ordinary handoff, an operator's row that read the record before the mod took it for its copy, and claims after that, leaves the continuation reaching claude once", { plugins: [COPIES] }, async ($, on) => {
    const across = rowAcrossWrite($, on, 'read-first', true)
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.afterCompact = async () => {
      across.arm()
    }
    await end($, turnId)
    await across.row()
    await flush($)
    expect(across.isFired()).toBe(true)
    await end($, await begin($, BACK))
    await drain(seen)
    expect(deliveries(seen)).toBe(1)
  })

  // the other order: the row read the record and claimed it after the mod's
  // own copy read it, before the copy's write landed.
  test("after an ordinary handoff, an operator's row that claims the record while the mod takes it for its copy, before that write lands, leaves the continuation reaching claude once", { plugins: [COPIES] }, async ($, on) => {
    const across = rowAcrossWrite($, on, 'claim-first', true)
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.afterCompact = async () => {
      across.arm()
    }
    await end($, turnId)
    await across.row()
    await flush($)
    expect(across.isFired()).toBe(true)
    await end($, await begin($, BACK))
    await drain(seen)
    expect(deliveries(seen)).toBe(1)
    // the copy gave way to that row, which carried it: its send reads the
    // record again, finds it carried, and says nothing of sending it again.
    expect(seen.logs.filter(line => line.includes('sending it again'))).toEqual([])
  })

  test("after an idle handoff, an operator's row that claims the record before the mod's write at a notice's turn end lands leaves the continuation reaching claude once", { plugins: [COPIES] }, async ($, on) => {
    const across = rowAcrossWrite($, on, 'claim-first')
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    await typedOver($, seen, turnId)
    across.arm()
    await end($, turnId)
    await across.row()
    await flush($)
    expect(across.isFired()).toBe(true)
    await end($, await begin($, BACK))
    await drain(seen)
    expect(deliveries(seen)).toBe(1)
  })

  // a resend, raised after the hook returned or from a timer, skips the
  // mod's prompt hook: its copy holds the record while it waits.
  test('after an ordinary handoff, a resent copy still waiting beneath the mod at a session end is handed back in the transcript', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    // the copy and its resend at once are refused; the next resend is due
    // 30 s on, and a slow hook beneath holds it.
    seen.refuse = 2
    await end($, turnId)
    await settle($, () => seen.drops.length === 2)
    const open = slowBeneath(seen)
    await seen.clock.advance(30_000)
    await flush($)
    const before = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.logs.slice(before)).toContain(NEXT)
    open()
    await flush($)
  })

  test('after an ordinary handoff, the continuation that entered as its own prompt is owed no more: a session end before its turn starts hands nothing back', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    expect(ownPrompts(seen)).toEqual([CONTINUATION])
    const before = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.logs.slice(before).some(line => line.includes(NEXT))).toBe(false)
  })

  test("after an ordinary handoff, a resent copy that entered starts its own turn, which ends what is owed: a session end after it hands nothing back", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    seen.refuse = 1
    await end($, turnId)
    await settle($, () => ownPrompts(seen).length === 1)
    expect(deliveries(seen)).toBe(1)
    await end($, await begin($, CONTINUATION))
    const before = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.logs.slice(before).some(line => line.includes(NEXT))).toBe(false)
  })

  test("after an ordinary handoff, a copy refused beneath the mod while the operator's prompt is on its way gives the record back: that prompt's row carries it, and a session end after it hands nothing back", async ($, on) => {
    const seen = await session($, on)
    const open = slowBeneath(seen)
    seen.refuse = 1
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    await flush($)
    // typed now, it waits in a slow hook beneath the mod too.
    let typedOpen = () => {}
    seen.gates.set(BACK, new Promise<void>(resolve => (typedOpen = resolve)))
    const typed = prompt($, OPERATOR, BACK)
    await flush($)
    open()
    await flush($)
    typedOpen()
    await typed
    expect(seen.drops).toEqual([CONTINUATION])
    expect(seen.rows.find(row => row.startsWith(BACK))).toContain(NEXT)
    await end($, await begin($, BACK))
    await drain(seen)
    expect(deliveries(seen)).toBe(1)
    const before = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.logs.slice(before).some(line => line.includes(NEXT))).toBe(false)
  })

  // a reload of the mod while a resent copy holds the record: whether that
  // copy entered went with the old module, so the record is given back, and
  // the operator's next prompt carries it.
  acrossReload(
    "after an ordinary handoff, a reload while a resent copy holds the record gives it back: the operator's next prompt carries it",
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      const turnId = await begin($)
      await arm($)
      seen.refuse = 2
      await end($, turnId)
      await settle($, () => seen.drops.length === 2)
      slowBeneath(seen)
      await seen.clock.advance(30_000)
      await flush($)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await prompt($, OPERATOR, BACK)
      expect(beside(seen, BACK)).toContain(NEXT)
    },
  )

  // the copy that the reload's give-back left on its way: the crossing's
  // copy had passed the mod's prompt hook and waited beneath it (a slow
  // settings hook) when the mod reloaded, so its row is stored after the
  // reload gave the record back, and the new module's row hook hears it
  // (the test stores that row as the engine would: the old module's
  // submit does not outlive the test kit's reload). that row already is the
  // continuation, so nothing is added to it.
  acrossReload(
    "after an ordinary handoff, a copy on its way through a reload of the mod: its own row, stored after the reload gave the record back, is not given the continuation a second time",
    {},
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      const turnId = await begin($)
      await arm($)
      slowBeneath(seen)
      await end($, turnId)
      await flush($)
      expect(seen.compacts).toEqual([OWN])
      expect(deliveries(seen)).toBe(0)
      return seen
    },
    async ($, on, kept) => {
      const seen = await session($, on, { kept })
      await $.session.append({
        message: { type: 'user', content: [{ type: 'text', text: CONTINUATION }] },
        door: 'prompt',
        origin: { kind: 'plugin', name: 'auto-handoff' },
        uuid: 'row-copy',
      } as Parameters<Engine['session']['append']>[0])
      expect(seen.rows).toEqual([CONTINUATION])
      await end($, await begin($, CONTINUATION))
      // the copy entered and its turn started, so no resend follows a hold
      // later.
      await drain(seen)
      expect(seen.submits).toEqual([])
      await prompt($, OPERATOR, BACK)
      expect(beside(seen, BACK)).not.toContain(NEXT)
      expect(seen.rows.join('\n').split(BLOCK).length - 1).toBe(1)
    },
  )
})

// the observer the race tests above stop at (rowAcrossWrite): a write takes
// the record when it marks it given, whatever else it marks, and no other
// write does. the idle take's write, which only drops the idle handoff, is
// not one, so the tests that wait for a take pass it by.
describe("the race tests' observer of a write that takes the record", () => {
  test("a write takes the record exactly when it marks it given: with or without a claim, a copy's hold, the compaction or an idle handoff", () => {
    const idleHandoff: PendingHandoff = {
      retentionHint: HINT, continuationPrompt: NEXT, shape: 'compact', by: 'claude', turnId: null, copy: null, isIdle: true,
    }
    const due: OwedContinuation = { text: CONTINUATION, isCompacted: true, isGiven: false, copy: null }
    const taking: OwedContinuation[] = [
      { ...due, isGiven: true },
      { ...due, isGiven: true, isClaimed: true },
      { ...due, isGiven: true, isSent: true },
      { ...due, isGiven: true, isClaimed: true, isSent: true },
      { ...due, isGiven: true, isCompacted: false },
      { ...due, isGiven: true, idleHandoff },
    ]
    for (const value of taking) expect(takes(value)).toBe(true)
    // a record with no mark at all, which its type does not allow.
    const { isGiven: _absent, ...unmarked } = due
    const notTaking: (OwedContinuation | null | undefined)[] = [
      due,
      { ...due, isCompacted: false },
      { ...due, idleHandoff },
      unmarked as OwedContinuation,
      null,
      undefined,
    ]
    for (const value of notTaking) expect(takes(value)).toBe(false)
  })

  // the whole table: the given mark true, false or absent, each with a
  // claim's mark and a copy's hold true, false or absent, compacted or not,
  // with or without an idle handoff. the answer rests on the given mark
  // alone, and only on true: the other marks, together or alone, take
  // nothing. the type allows no false claim or hold mark and requires the
  // given one; a record an older version kept, or a hand edit, can still
  // hold them, so the casts.
  test('a write takes the record on its given mark alone: no claim or hold mark, and no other value of the given mark, takes it', () => {
    const idleHandoff: PendingHandoff = {
      retentionHint: HINT, continuationPrompt: NEXT, shape: 'compact', by: 'claude', turnId: null, copy: null, isIdle: true,
    }
    const marks = [true, false, undefined] as const
    let count = 0
    for (const isGiven of marks) {
      for (const isClaimed of marks) {
        for (const isSent of marks) {
          for (const isCompacted of [true, false]) {
            for (const isIdle of [true, false]) {
              const value = {
                text: CONTINUATION,
                isCompacted,
                copy: null,
                ...(isGiven === undefined ? {} : { isGiven }),
                ...(isClaimed === undefined ? {} : { isClaimed }),
                ...(isSent === undefined ? {} : { isSent }),
                ...(isIdle ? { idleHandoff } : {}),
              } as unknown as OwedContinuation
              expect({ value, takes: takes(value) }).toEqual({ value, takes: isGiven === true })
              count += 1
            }
          }
        }
      }
    }
    expect(count).toBe(108)
    // a given mark that is truthy but not true takes nothing either.
    for (const isGiven of [1, 'true', {}]) {
      expect(takes({ text: CONTINUATION, isCompacted: true, copy: null, isGiven } as unknown as OwedContinuation)).toBe(false)
    }
  })
})

// input that takes the continuation beside it and then does not enter has
// woken nobody: the continuation waits on. where the end of a turn that
// started without it stood down for that input's claim, the mod sends it,
// once.
describe("after an idle handoff, input that took the continuation and does not enter", () => {
  const NOTICE_DROPPED = '<task-notification>DROP the second helper finished</task-notification>'

  // the input waits in a slow hook beneath the mod, until `open`.
  function slowly(seen: Seen, text = NOTICE_DROPPED): () => void {
    let open = () => {}
    seen.gates.set(text, new Promise<void>(resolve => (open = resolve)))
    return () => open()
  }

  // nothing has been sent, and the end of a turn that started without the
  // continuation sends it, as ever.
  async function waitsOn($: Engine, seen: Seen) {
    await drain(seen)
    expect(sent(seen)).toBe(0)
    await end($, await otherTurn($, seen))
    await flush($)
    await sentOnce(seen)
  }

  // once every wait is past, the mod's own copy went, once, and claude has it once.
  async function sentOnce(seen: Seen) {
    await drain(seen)
    expect(sent(seen)).toBe(1)
    expect(deliveries(seen)).toBe(1)
  }

  test('a notice dropped beneath the mod, with no other input: nothing starts claude, and the end of a turn that started without the continuation sends it, once', { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    expect((await prompt($, TASK, NOTICE_DROPPED)).drop).toBe('blocked in the test')
    expect(seen.logs.join('\n')).toContain('the continuation is owed again: the next input carries it')
    await waitsOn($, seen)
  })

  test("a notice dequeued as the compaction ends takes it, and is dropped beneath the mod before the crossing is done: nothing starts claude, and the end of a turn that started without the continuation sends it, once", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on, {}, seen => {
      seen.afterCompact = async () => {
        expect((await prompt($, TASK, NOTICE_DROPPED)).drop).toBe('blocked in the test')
      }
    })
    await waitsOn($, seen)
  })

  test("a second notice dequeued inside the first notice's turn end takes it, and is dropped beneath the mod: the continuation goes on its own, once", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    const open = slowly(seen)
    let second: ReturnType<typeof prompt> | undefined
    seen.atTurnEnd = async () => {
      second = prompt($, TASK, NOTICE_DROPPED)
      await flush($)
    }
    await end($, turnId)
    await flush($)
    expect(sent(seen)).toBe(0)
    open()
    expect((await second)?.drop).toBe('blocked in the test')
    await sentOnce(seen)
  })

  // at the write by which a turn's end takes the waiting continuation from the
  // record, `input` runs first, so that write misses.
  function acrossSend(on: On, input: () => Promise<unknown>): { arm: () => void; isFired: () => boolean } {
    let isArmed = false
    let isFired = false
    on('state.set', { plugin: OWED.plugin, key: OWED.key }, async (_$, e, next) => {
      const value = e.value as OwedContinuation | null
      if (isArmed && value !== null && !takes(value) && value.idleHandoff === undefined) {
        isArmed = false
        isFired = true
        await input()
      }
      return next(e)
    })
    return {
      arm: () => {
        isArmed = true
      },
      isFired: () => isFired,
    }
  }

  test("a notice takes it between a turn end's read of the record and its write, and is dropped beneath the mod later: the continuation goes on its own, once", { plugins: [COPIES] }, async ($, on) => {
    let second: ReturnType<typeof prompt> | undefined
    const across = acrossSend(on, async () => {
      second = prompt($, TASK, NOTICE_DROPPED)
      await flush($)
    })
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    const open = slowly(seen)
    across.arm()
    await end($, turnId)
    await flush($)
    expect(across.isFired()).toBe(true)
    expect(sent(seen)).toBe(0)
    open()
    expect((await second)?.drop).toBe('blocked in the test')
    await sentOnce(seen)
  })

  test("a notice takes it and is dropped beneath the mod, all between a turn end's read of the record and its write: that turn end still sends the continuation, once", { plugins: [COPIES] }, async ($, on) => {
    const across = acrossSend(on, () => prompt($, TASK, NOTICE_DROPPED))
    const seen = await idleHandoff($, on)
    const turnId = await otherTurn($, seen)
    across.arm()
    await end($, turnId)
    await flush($)
    expect(across.isFired()).toBe(true)
    await sentOnce(seen)
  })

  test('a notice holds it, a second notice overtakes it and its turn ends, then the first is dropped beneath the mod: the continuation goes on its own, once', { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const open = slowly(seen)
    const first = prompt($, TASK, NOTICE_DROPPED)
    await flush($)
    await prompt($, TASK, NOTICE)
    await end($, await begin($, NOTICE))
    await flush($)
    expect(sent(seen)).toBe(0)
    open()
    expect((await first).drop).toBe('blocked in the test')
    await sentOnce(seen)
  })

  test('a notice holds it and fails on its way beneath the mod, with no other input: nothing starts claude, and the end of a turn that started without the continuation sends it, once', { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    seen.failing.add(NOTICE)
    await expect(prompt($, TASK, NOTICE)).rejects.toThrow()
    await waitsOn($, seen)
  })

  // the operator is there: nothing is sent at once, and the record keeps the
  // idle handoff, for the end of a turn that starts without the continuation.
  test("the operator's prompt that took it and is dropped beneath the mod: nothing is sent at once, and the end of a turn that started without it sends the continuation", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    expect((await prompt($, OPERATOR, 'DROP: typed after the compaction')).drop).toBe('blocked in the test')
    await seen.clock.advance(1)
    await flush($)
    expect(sent(seen)).toBe(0)
    await end($, await otherTurn($, seen))
    await flush($)
    await sentOnce(seen)
  })

  test("the operator's prompt holds it, a notice overtakes it and its turn ends, then the prompt is dropped beneath the mod: nothing is sent or handed back at once, and the next such turn end sends the continuation", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const text = 'DROP: typed after the compaction'
    const open = slowly(seen, text)
    const typed = prompt($, OPERATOR, text)
    await flush($)
    await prompt($, TASK, NOTICE)
    await end($, await begin($, NOTICE))
    await flush($)
    const logged = seen.logs.length
    open()
    expect((await typed).drop).toBe('blocked in the test')
    expect(seen.logs.slice(logged)).not.toContain(NEXT)
    await waitsOn($, seen)
  })

  // the send takes the idle handoff from the record, so a turn that ends
  // while that send waits to go again sends no second copy beside it.
  test("the copy sent for a dropped notice is refused twice and waits to go again: the end of a turn meanwhile sends nothing more", { plugins: [COPIES] }, async ($, on) => {
    const seen = await idleHandoff($, on)
    const open = slowly(seen)
    const first = prompt($, TASK, NOTICE_DROPPED)
    await flush($)
    await prompt($, TASK, NOTICE)
    await end($, await begin($, NOTICE))
    seen.refuse = 2
    open()
    expect((await first).drop).toBe('blocked in the test')
    await seen.clock.advance(1)
    await settle($, () => seen.drops.length === 2)
    await end($, await otherTurn($, seen))
    await flush($)
    expect(sent(seen)).toBe(2)
    await drain(seen)
    expect(sent(seen)).toBe(3)
    expect(deliveries(seen)).toBe(1)
  })

  test('a session that ends while a notice holds it: the continuation goes in the transcript', async ($, on) => {
    const seen = await idleHandoff($, on)
    const open = slowly(seen)
    const notice = prompt($, TASK, NOTICE_DROPPED)
    await flush($)
    const logged = seen.logs.length
    await $.session.end({ reason: 'prompt_input_exit', sessionId: SESSION_ID, resume: { id: SESSION_ID } })
    expect(seen.logs.slice(logged)).toContain('the session ended (prompt_input_exit) before the continuation prompt reached Claude.')
    expect(seen.logs.slice(logged)).toContain(NEXT)
    open()
    await notice
  })
})
