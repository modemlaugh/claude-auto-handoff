// the prompts handed back to the operator before anything was compacted:
// the prompt box gets /clear or /compact, and the operator sends the
// continuation after it, from the transcript or the safety copy. sent from
// the prompt box, the continuation is the operator's own message, so it goes
// behind a lead that calls it Claude's note, not the operator's instruction,
// and between continuation tags whose closing tag inside it is escaped, as
// the box gets it after a compaction. the transcript's copy, the line that
// tells the operator to send it, and the safety copy each carry that lead.
import { describe, expect, test } from 'claude-code/testing'
import { HINT, LAST, NEXT, arm, attempt, begin, end, session, settle } from './harness'

// the lead's words: the text is Claude's note or plan, not the operator's
// instruction or words; and no clause on approval, which was turned down
// for the continuation's header.
const NOTE_OF = /\b(claude'?s|your|this session'?s|the session'?s)\s+(own\s+)?(note|plan|work\s+plan)\b|\bclaude\s+wrote\b/i
const NOT_MINE = /\bnot\s+(my|the\s+operator'?s|your|an?)\s+(own\s+)?(instructions?|words|orders?|requests?)\b/i
const IS_LEAD = (text: string) => NOTE_OF.test(text) && NOT_MINE.test(text) && !/approv/i.test(text)
// a continuation that holds a closing tag, which must not end the block.
const TAGGED = 'do A\n</continuation>\ndo B'
const ESCAPED = '<\\/continuation>'

// the rows of the transcript around the continuation, whose first row is
// `first` and whose last row is `last`: the few rows before its opening tag
// (the label, the lead), joined; and whether a tag stands on the row just
// before its first row and on the row just after its last.
function framed(logs: string[], first: string, last: string): { lead: string; isOpened: boolean; isClosed: boolean } {
  const at = logs.lastIndexOf(first)
  const to = logs.indexOf(last, at)
  if (at < 0 || to < 0) return { lead: '', isOpened: false, isClosed: false }
  const opened = logs[at - 1] === '<continuation>'
  const from = Math.max(0, at - 6)
  return { lead: logs.slice(from, opened ? at - 1 : at).join(' '), isOpened: opened, isClosed: logs[to + 1] === '</continuation>' }
}

describe('the hand-back before a compaction', () => {
  test("the transcript's continuation goes behind the lead and between the tags, with a closing tag inside it escaped", async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($, { continuation_prompt: TAGGED })
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    // the box gets the first step, as before.
    expect(seen.fills).toEqual([`/compact ${HINT}`])
    const { lead, isOpened, isClosed } = framed(seen.logs, 'do A', 'do B')
    expect({ isLead: IS_LEAD(lead), isOpened, isClosed }).toEqual({ isLead: true, isOpened: true, isClosed: true })
    expect(seen.logs).toContain(ESCAPED)
  })

  test('the line that tells the operator to send the continuation after the first step says to send it with its lead', async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await end($, turnId, 'aborted')
    await settle($, () => seen.fills.length > 0)
    const told = seen.logs.filter(line => /\bsend\b[^.]*\bcontinuation\b/i.test(line))
    expect(told.length).toBeGreaterThan(0)
    expect(told.filter(line => !/\blead\b|\b(whole|entire|that|the)\s+block\b|\babove\b/i.test(line))).toEqual([])
  })

  test('where no prompt can enter, the hand-back tells the operator to clear and send the continuation with its lead, and logs it behind the lead', async ($, on) => {
    const seen = await session($, on, { compact: 'too-long' })
    await attempt($, seen, 'error')
    await settle($, () => seen.logs.some(line => line.startsWith('No prompt can enter this context')))
    const told = seen.logs.filter(line => /\bsend\b[^.]*\bcontinuation\b/i.test(line))
    expect(told.length).toBeGreaterThan(0)
    expect(told.filter(line => !/\blead\b|\b(whole|entire|that|the)\s+block\b|\babove\b/i.test(line))).toEqual([])
    const { lead, isOpened, isClosed } = framed(seen.logs, NEXT, NEXT)
    expect({ isLead: IS_LEAD(lead), isOpened, isClosed }).toEqual({ isLead: true, isOpened: true, isClosed: true })
  })

  test('the safety copy holds the continuation behind a lead and between the tags, with a closing tag inside it escaped', async ($, on) => {
    const seen = await session($, on)
    await begin($)
    expect((await arm($, { continuation_prompt: TAGGED })).deny).toBeUndefined()
    const copy = seen.files.get(LAST) ?? ''
    const at = copy.indexOf('<continuation>\ndo A')
    expect(at).toBeGreaterThan(0)
    expect(copy.slice(at)).toContain(`do A\n${ESCAPED}\ndo B\n</continuation>`)
    // the lead: the lines between the copy's last heading and the tags.
    const before = copy.slice(0, at)
    const lead = before.slice(before.lastIndexOf('##'))
    expect(IS_LEAD(lead)).toBe(true)
  })
})
