// what the mod tells claude while every handoff of claude's own will be
// refused: past the small-handoff cap, until the operator's next input, and
// under a permission rule that asks, always. the handoff skill's steps write
// to trackers and commit before the tool's verdict, so a note that sends
// claude to hand off then drives those writes again and again, in this
// context and in each one after an automatic compaction, with no handoff at
// the end. the refusal says how long it lasts; the notes do not send claude
// to hand off while it holds; the system-prompt line, where it says claude
// may hand off, says that the refusal holds. once the operator's input ends
// the cap, the notes send claude to hand off again, as before. a rule that
// denies the handoff tool refuses the operator's handoff too, so it holds in
// the operator's own /handoff turn as well.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { Seen } from './harness'
import { CONTEXT, EARLIER, HOLD, IN_FLIGHT, LONG_LIMIT, OPERATOR, arm, begin, end, flush, handoffTurnText, note, prompt, refuse, retries, session, switchLine, typed, use } from './harness'

// the sentences of a text, and the clauses of each: a clause ends at , ; or :.
function clauses(text: string): string[] {
  return text.split(/(?<=\.)\s+/).flatMap(sentence => sentence.split(/[,;:]/))
}
// a word of a clause has a negation among the four words before it.
function negated(clause: string, at: number): boolean {
  const words = clause.slice(0, at).match(/[A-Za-z']+/g) ?? []
  return words.slice(-4).some(word => /^(not|never|no|nor|without|cannot)$/i.test(word) || /n't$/i.test(word))
}
// the text sends claude to hand off: to load the handoff skill, that it may
// hand off, a clause that opens with "hand off", "and hand off", or a good
// time to hand off; none of them negated.
const SENDS = [/load the handoff skill/i, /\byou (may|can|should) hand off\b/i, /^\s*hand off\b/i, /\band hand off\b/i, /\b(good|right|best) time to hand off\b/i]
function sendsToHandOff(text: string): boolean {
  return clauses(text).some(clause =>
    SENDS.some(pattern => {
      const found = pattern.exec(clause)
      return found !== null && !negated(clause, found.index)
    }),
  )
}
// the text says the refusal lasts until the operator's input.
const UNTIL_INPUT = /\buntil\b[^.]{0,60}\boperator\b/i
// the text says a permission rule that asks holds claude's own handoff back.
const TELLS_ASK = /\bpermission rule\b[^.]*\bask|\bask(s|ing)? for confirmation\b|\bask rule\b/i
// the sentences of a text: a sentence ends at a period that white space
// follows.
function sentences(text: string): string[] {
  return text.split(/(?<=\.)\s+/).filter(one => one.trim() !== '')
}
// a sentence says the refusal holds while the rule is set, and refuses.
const WHILE_SET = /\bwhile\b[^.]{0,40}\b(set|there|in place|stands)\b/i
const REFUSES = /\brefus\w*|\bden(y|ies)\b/i
// a sentence says to start no handoff steps.
const NO_STEPS = /\b(no|none|not|never)\b[^.]{0,40}\bsteps?\b/i

// a turn that arms claude's own compaction and ends, and the continuation's way.
async function compactRound($: Engine, seen: Seen) {
  const turnId = await begin($, seen.submits.at(-1) ?? '')
  expect((await arm($)).deny).toBeUndefined()
  await end($, turnId)
  await flush($)
}

// Claude Code's automatic compaction inside the running turn (not a
// handoff): a new context, with no operator input.
async function autoCompaction($: Engine) {
  await $.session.compact({ trigger: 'auto', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
}

// the 65% note, and the 70% note, as a tool result carries them.
async function at65($: Engine, seen: Seen): Promise<string> {
  seen.usage = { tokens: 660_000, window: 1_000_000, percent: 66 }
  return (await note($)) ?? ''
}
async function at70($: Engine, seen: Seen): Promise<string> {
  seen.usage = { tokens: 710_000, window: 1_000_000, percent: 71 }
  return (await note($)) ?? ''
}

describe('what claude is told while its own handoff will be refused', () => {
  test("with no cap and no ask rule, the notes and the line send claude to hand off", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    const line = (await switchLine($)) ?? ''
    await begin($)
    const first = await at65($, seen)
    const last = await at70($, seen)
    expect([line, first, last].map(sendsToHandOff)).toEqual([true, true, true])
    expect((await arm($)).deny).toBeUndefined()
  })

  test("past the cap, every handoff of claude's own is refused until the operator's input, at any size, and no note sends claude to hand off, in this context or the next", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    await begin($, seen.submits.at(-1) ?? '')
    // the fresh context measured at 50K; the work then grows it past the
    // 400K figure, where a handoff frees real room.
    seen.usage = { tokens: 50_000, window: 1_000_000 }
    await use($)
    seen.usage = { tokens: 450_000, window: 1_000_000 }
    const refusals: (string | undefined)[] = [(await arm($)).deny]
    const first = await at65($, seen)
    refusals.push((await arm($)).deny)
    const last = await at70($, seen)
    refusals.push((await arm($)).deny)
    await autoCompaction($)
    const line = (await switchLine($)) ?? ''
    const next = await at65($, seen)
    refusals.push((await arm($)).deny)
    // the cap still refuses, as before, and says how long it lasts.
    expect(refusals.map(one => one !== undefined && /little room/i.test(one))).toEqual([true, true, true, true])
    expect(refusals.filter(one => !UNTIL_INPUT.test(one ?? ''))).toEqual([])
    // each note still comes, with the reading.
    expect([first, last, next].map(one => /\b\d+%/.test(one))).toEqual([true, true, true])
    expect({ first: sendsToHandOff(first), last: sendsToHandOff(last), next: sendsToHandOff(next) }).toEqual({ first: false, last: false, next: false })
    // the line of the new context: it may still say claude may hand off only
    // where it says the refusal holds until the operator's input.
    expect(!sendsToHandOff(line) || UNTIL_INPUT.test(line)).toBe(true)
  })

  test('two small handoffs are under the cap: the note still sends claude to hand off, and its handoff arms', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 2; round++) await compactRound($, seen)
    await begin($, seen.submits.at(-1) ?? '')
    const first = await at65($, seen)
    expect(sendsToHandOff(first)).toBe(true)
    expect((await arm($)).deny).toBeUndefined()
  })

  test("the operator's input ends the cap: refused and quiet before it, the next context's note and line send claude to hand off again after it, and its handoff arms", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    for (let round = 0; round < 3; round++) await compactRound($, seen)
    await begin($, seen.submits.at(-1) ?? '')
    // the cap holds: the arm is refused, and the note sends claude nowhere.
    expect((await arm($)).deny ?? '').toMatch(/little room/i)
    const held = await at65($, seen)
    expect(sendsToHandOff(held)).toBe(false)
    await prompt($, OPERATOR, 'go on')
    await begin($, 'go on')
    await autoCompaction($)
    const line = (await switchLine($)) ?? ''
    const next = await at65($, seen)
    expect({ line: sendsToHandOff(line), next: sendsToHandOff(next) }).toEqual({ line: true, next: true })
    expect((await arm($)).deny).toBeUndefined()
  })

  test('under a permission rule that asks, every handoff of claude\'s own is refused, and no note sends claude to hand off, in this context or the next', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on, { check: 'ask-rule' })
    const line = (await switchLine($)) ?? ''
    await begin($)
    const refusals: (string | undefined)[] = []
    const first = await at65($, seen)
    refusals.push((await arm($)).deny)
    const last = await at70($, seen)
    refusals.push((await arm($)).deny)
    await autoCompaction($)
    const lineNext = (await switchLine($)) ?? ''
    const next = await at65($, seen)
    refusals.push((await arm($)).deny)
    // the ask still refuses, as before.
    expect(refusals.map(one => one !== undefined && one.includes('asks for confirmation'))).toEqual([true, true, true])
    expect([first, last, next].map(one => /\b\d+%/.test(one))).toEqual([true, true, true])
    expect({ first: sendsToHandOff(first), last: sendsToHandOff(last), next: sendsToHandOff(next) }).toEqual({ first: false, last: false, next: false })
    // the line may still say claude may hand off only where it says a rule
    // that asks holds that back.
    expect([line, lineNext].map(one => !sendsToHandOff(one) || TELLS_ASK.test(one))).toEqual([true, true])
  })

  test('under a permission rule that asks, the refusal says it holds while the rule is set, and to start no handoff steps', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    await session($, on, { check: 'ask-rule' })
    await begin($)
    const refusal = (await arm($)).deny ?? ''
    expect(refusal).toContain('asks for confirmation')
    expect(sentences(refusal).filter(one => WHILE_SET.test(one) && REFUSES.test(one))).not.toEqual([])
    expect(sentences(refusal).filter(one => NO_STEPS.test(one))).not.toEqual([])
    expect(sendsToHandOff(refusal)).toBe(false)
  })

  test("under a permission rule that asks, the note names the rule and does not say the refusal ends at the operator's next input", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on, { check: 'ask-rule' })
    await begin($)
    const first = await at65($, seen)
    const last = await at70($, seen)
    expect([first, last].map(one => TELLS_ASK.test(one))).toEqual([true, true])
    expect([first, last].map(one => UNTIL_INPUT.test(one))).toEqual([false, false])
  })
})

// the operator's own typed /handoff is the person's confirmation: under a
// rule that asks, it arms. in its turn the notes and the context tool say
// what they say with no rule, so they never tell claude to drop the steps of
// the handoff the operator asked for. so too in the two other turns whose
// handoff is the operator's: the retry of the operator's failed /handoff,
// and the turn that won a turn end holding the operator's handoff.
describe("what claude is told in the operator's own /handoff turn under a permission rule that asks", () => {
  async function readContext($: Engine, seen: Seen): Promise<string> {
    seen.usage = { tokens: 450_000, window: 1_000_000, percent: 45 }
    await use($)
    const answer = await $.tool.call({ tool: CONTEXT } as Parameters<Engine['tool']['call']>[0])
    expect(answer.deny).toBeUndefined()
    return String(answer.result)
  }

  test('the note on the first tool call of the turn, at 65%, sends claude to hand off, and the handoff arms', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on, { check: 'ask-rule' })
    seen.usage = { tokens: 660_000, window: 1_000_000, percent: 66 }
    await typed($, OPERATOR, '')
    await begin($, handoffTurnText(''))
    const first = (await note($)) ?? ''
    expect(/\b66%/.test(first)).toBe(true)
    expect({ sends: sendsToHandOff(first), noSteps: NO_STEPS.test(first) }).toEqual({ sends: true, noSteps: false })
    expect((await arm($)).deny).toBeUndefined()
  })

  test('the last call at 70%, while the steps run, sends claude to hand off, and so does the context tool', { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on, { check: 'ask-rule' })
    seen.usage = { tokens: 660_000, window: 1_000_000, percent: 66 }
    await begin($)
    await note($)
    await typed($, OPERATOR, '')
    await begin($, handoffTurnText(''))
    const answer = await readContext($, seen)
    seen.usage = { tokens: 710_000, window: 1_000_000, percent: 71 }
    const last = (await note($)) ?? ''
    expect(/last call/.test(last)).toBe(true)
    expect({ sends: sendsToHandOff(last), noSteps: NO_STEPS.test(last) }).toEqual({ sends: true, noSteps: false })
    expect(answer).toContain('a clean seam is a good time to hand off')
    expect((await arm($)).deny).toBeUndefined()
  })

  // the context tool's answer, the note at 65% and the last call at 70% in
  // the running turn: each sends claude to hand off and names neither the
  // rule nor steps to drop; then the handoff arms.
  async function sentToHandOff($: Engine, seen: Seen) {
    const answer = await readContext($, seen)
    seen.usage = { tokens: 660_000, window: 1_000_000, percent: 66 }
    const first = (await note($)) ?? ''
    seen.usage = { tokens: 710_000, window: 1_000_000, percent: 71 }
    const last = (await note($)) ?? ''
    expect([/\b66%/.test(first), /last call/.test(last)]).toEqual([true, true])
    expect({ answer: sendsToHandOff(answer), first: sendsToHandOff(first), last: sendsToHandOff(last) }).toEqual({ answer: true, first: true, last: true })
    expect([answer, first, last].map(one => NO_STEPS.test(one) || TELLS_ASK.test(one))).toEqual([false, false, false])
    expect((await arm($)).deny).toBeUndefined()
  }

  test("in the retry turn of the operator's failed /handoff, the notes and the context tool send claude to hand off, and the handoff arms", { timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on, { compact: 'skip', check: 'ask-rule' })
    await typed($, OPERATOR, '')
    const first = await begin($, handoffTurnText(''))
    expect((await arm($)).deny).toBeUndefined()
    // the compaction fails, and the retry comes due once no turn runs.
    await end($, first)
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    const asked = retries(seen)[0] ?? ''
    expect(asked).not.toBe('')
    seen.compact = 'compacted'
    await begin($, asked)
    await sentToHandOff($, seen)
  })

  test("in the turn that won a turn end holding the operator's handoff, the notes and the context tool send claude to hand off, and the handoff arms", { plugins: [IN_FLIGHT], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on, { check: 'ask-rule' })
    await typed($, OPERATOR, '')
    const first = await begin($, handoffTurnText(''))
    expect((await arm($)).deny).toBeUndefined()
    // input comes in as the turn ends: the compaction is refused, and the
    // handoff waits for the end of the turn that input starts.
    await refuse($)
    await end($, first)
    await begin($, 'the input that came in first')
    await sentToHandOff($, seen)
  })
})

// the text says a permission rule denies the handoff tool.
const TELLS_DENY = /\bpermission rule\b[^.]*\bden(y|ies)\b|\bdeny rule\b/i
// a plugin beneath the permission system's query that denies the handoff
// tool, as a settings rule on it does; the context tool stays allowed. its
// hooks load on their own, so they name the tool in full.
const DENY_HANDOFF: Plugin = {
  name: 'deny-handoff',
  tier: 'prepend',
  register(on) {
    on('tool.check', { tool: 'mcp__auto-handoff__handoff' }, () => ({
      decision: 'deny' as const,
      reason: 'no handoffs here',
      rule: 'mcp__auto-handoff__handoff',
    }))
  },
}

// a rule that denies the handoff tool refuses the operator's /handoff too,
// so in its turn the operator's exemption does not hold: the notes and the
// context tool name the rule, and send claude to no handoff the arm refuses.
describe("what claude is told in the operator's own /handoff turn under a permission rule that denies the handoff tool", () => {
  test('the notes at 65% and 70% and the context tool name the rule and do not send claude to hand off, and the arm refuses', { plugins: [DENY_HANDOFF], timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on)
    seen.usage = { tokens: 660_000, window: 1_000_000, percent: 66 }
    await typed($, OPERATOR, '')
    await begin($, handoffTurnText(''))
    const first = (await note($)) ?? ''
    seen.usage = { tokens: 450_000, window: 1_000_000, percent: 45 }
    await use($)
    const read = await $.tool.call({ tool: CONTEXT } as Parameters<Engine['tool']['call']>[0])
    expect(read.deny).toBeUndefined()
    const answer = String(read.result)
    seen.usage = { tokens: 710_000, window: 1_000_000, percent: 71 }
    const last = (await note($)) ?? ''
    // the rule still refuses the operator's handoff, as before.
    expect((await arm($)).deny ?? '').toContain('A permission rule denies this tool')
    expect([/\b66%/.test(first), /last call/.test(last)]).toEqual([true, true])
    expect({ first: sendsToHandOff(first), last: sendsToHandOff(last), answer: sendsToHandOff(answer) }).toEqual({ first: false, last: false, answer: false })
    expect([first, last, answer].map(one => TELLS_DENY.test(one))).toEqual([true, true, true])
  })
})
