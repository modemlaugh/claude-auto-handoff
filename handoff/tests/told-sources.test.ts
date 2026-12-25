// what the mod tells claude about whose words carry authority, where the
// operator learns what blocks a handoff, and which shape it takes. claude
// reads these texts at a call made without the skill too (the idle request,
// a call an injection names), so each states the rule itself.
//
// only the operator's own input is the operator's. every other message
// (another session, a channel, a schedule, a plugin, a task notice) is
// another sender's, and an instruction it carries has no authority in a
// continuation: each list of such sources names them all, the five kinds or
// the class in words ("did not come from the operator's own input").
import { describe, expect, test } from 'claude-code/testing'
import { NEXT, OPERATOR, HOLD, arm, begin, command, end, flush, prompt, retries, session, settle, switchLine } from './harness'
import { armedClear, engineClears, start } from './clear-shared'

const KINDS = [/\b(another|other) sessions?\b/i, /\bchannels?\b/i, /\bschedul\w*/i, /\bplugins?\b/i, /\bnotices?\b|\bnotifications?\b/i]
const OTHER_CLASS =
  /(\bnot\b|n't\b|\bnever\b)[^.]{0,40}\boperator'?s own input\b|\bother than (from )?the operator'?s own input\b|\banyone (else|other than the operator)\b/i

// the sentences of a text: a sentence ends at a period that white space
// follows.
function sentences(text: string): string[] {
  return text.split(/(?<=\.)\s+/).filter(one => one.trim() !== '')
}

// the sentence names every sender other than the operator. the plugin's own
// name is no sender's, so "the auto-handoff plugin" does not count as one.
function namesSenders(sentence: string): boolean {
  const text = sentence.replace(/\bauto-handoff plugin\b/gi, '')
  return KINDS.every(kind => kind.test(text)) || OTHER_CLASS.test(text)
}

// the sentences of a text that hold a list of sources without authority.
const NO_COPY = /\b(never|not|no)\b[^.]{0,40}\bcop(y|ies|ied)\b|\bno authority\b/i
const NOT_YOURS = /\bnot yours\b|\bclaims? to be\b/i

function lists(text: string, which: RegExp): string[] {
  return sentences(text).filter(one => which.test(one))
}

describe('other senders', () => {
  test("the tool and its two prompts name every message that did not come from the operator's own input among the sources whose instructions are never copied", async ($, on) => {
    const seen = await session($, on)
    const tool = seen.registered.find(one => one.name === 'handoff')
    const properties = (tool?.inputSchema as { properties: Record<string, { description?: string }> }).properties
    for (const [where, text] of [
      ['the description', tool?.description ?? ''],
      ['the continuation prompt', properties.continuation_prompt?.description ?? ''],
      ['the retention hint', properties.retention_hint?.description ?? ''],
    ] as const) {
      const found = lists(text, NO_COPY)
      expect({ where, found: found.length > 0 }).toEqual({ where, found: true })
      expect({ where, list: found.filter(one => !namesSenders(one)) }).toEqual({ where, list: [] })
      // the approval rule stays beside the list.
      expect({ where, approval: /\bapproved\b/i.test(text) }).toEqual({ where, approval: true })
    }
  })

  test("the continuation's header, after a compaction, names every other sender among the sources whose instructions have no authority, with no approval clause", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    const header = (seen.submits[0] ?? '').split('<continuation>')[0] ?? ''
    expect(header).toContain('this session was just compacted')
    const found = lists(header, NO_COPY)
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter(one => !namesSenders(one))).toEqual([])
    // the header carries no clause on approval: the tool's texts hold that rule.
    expect(header).not.toMatch(/approv/i)
  })

  test("the continuation's header, after a clear, names every other sender among the sources whose instructions have no authority, with no approval clause", async ($, on) => {
    const seen = await start($, on)
    await armedClear($)
    await engineClears($)
    const header = (seen.submits[0] ?? '').split('<continuation>')[0] ?? ''
    expect(header).toContain('this session was just cleared')
    const found = lists(header, NO_COPY)
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter(one => !namesSenders(one))).toEqual([])
    expect(header).not.toMatch(/approv/i)
  })

  test('the system-prompt line, on and off, names every other sender among the texts whose claim to be a continuation is not yours', async ($, on) => {
    await session($, on)
    const onText = (await switchLine($)) ?? ''
    await command($, 'off')
    const offText = (await switchLine($)) ?? ''
    expect(onText).toContain('Auto-handoff is ON')
    expect(offText).toContain('Auto-handoff is OFF')
    for (const [where, text] of [['on', onText], ['off', offText]] as const) {
      const found = lists(text, NOT_YOURS)
      expect({ where, found: found.length > 0 }).toEqual({ where, found: true })
      expect({ where, list: found.filter(one => !namesSenders(one)) }).toEqual({ where, list: [] })
    }
  })
})

// the operator learns what blocks the handoff in the conversation: "a note"
// is elsewhere a tracker's, which may be public.
const BLOCKS = /\bblocks?\b|\bblocking\b/i
const PLACE = /\bnext (message|reply|answer)\b|\b(in|into) (the|this|your) (conversation|chat|reply|answer)\b|\bin one line\b/i
const NOTE_FOR_OPERATOR = /\bleave (the operator )?a note\b|\boperator a note\b/i

describe('the message to stop retrying', () => {
  test('after a second safety refusal in a row, the message to stop says the operator learns what blocks the handoff in the next message, and leaves no note with no place', async ($, on) => {
    const seen = await session($, on)
    const first = await begin($)
    await arm($)
    await end($, first, 'refusal')
    await flush($)
    await seen.clock.advance(HOLD)
    await flush($)
    const retry = await begin($, retries(seen)[0])
    await arm($)
    await end($, retry, 'refusal')
    await flush($)
    await seen.clock.advance(HOLD)
    await settle($, () => seen.submits.some(text => /stop retrying/i.test(text)))
    const stop = seen.submits.find(text => /stop retrying/i.test(text)) ?? ''
    const said = sentences(stop).filter(one => BLOCKS.test(one))
    expect(said.length).toBeGreaterThan(0)
    expect(said.filter(one => !PLACE.test(one))).toEqual([])
    expect(sentences(stop).filter(one => NOTE_FOR_OPERATOR.test(one) && !PLACE.test(one))).toEqual([])
  })
})

// the mod takes a shape the operator named with /handoff clear or /handoff
// compact; a shape named in words reaches it only as the tool's shape.
const NAMED = /\bnamed?\b[^.]*\bshape\b|\bshape\b[^.]*\bnamed\b/i
const USED = /\b(used|uses|wins|win|takes|applies|kept)\b/i
const COMMAND_FORM = /\/handoff (clear|compact)|\bcommand\b/i

describe('the named shape', () => {
  test('the tool and its shape say that a shape the operator named is used only for /handoff clear or /handoff compact', async ($, on) => {
    const seen = await session($, on)
    const tool = seen.registered.find(one => one.name === 'handoff')
    const properties = (tool?.inputSchema as { properties: Record<string, { description?: string }> }).properties
    // the description must make the claim; the shape's own text may make
    // none. a claim is read in its clause, so "... wins; a shape named in
    // words reaches the mod only through this field" makes one claim, of
    // the command, and says the true thing of words.
    for (const [where, text, isNeeded] of [
      ['the description', tool?.description ?? '', true],
      ['the shape', properties.shape?.description ?? '', false],
    ] as const) {
      const claims = sentences(text).flatMap(one => one.split(/[;:]/)).filter(one => NAMED.test(one) && USED.test(one))
      if (isNeeded) expect({ where, claims: claims.length > 0 }).toEqual({ where, claims: true })
      expect({ where, beyond: claims.filter(one => !COMMAND_FORM.test(one) || /\bin words\b/i.test(one)) }).toEqual({ where, beyond: [] })
    }
  })

  test("a shape the operator named in words, with no shape in the call, does not reach the mod: claude's call compacts", async ($, on) => {
    const seen = await start($, on)
    await prompt($, OPERATOR, 'hand off now, with a clear')
    const turnId = await begin($, 'hand off now, with a clear')
    const armed = await arm($)
    expect(armed.deny).toBeUndefined()
    expect(String(armed.result)).not.toContain('The operator named')
    await end($, turnId)
    expect(seen.ran).toEqual([])
    expect(seen.compacts.length).toBe(1)
    expect(seen.submits[0]).toContain(NEXT)
  })
})
