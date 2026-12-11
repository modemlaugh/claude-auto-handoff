// the lists of senders whose instructions have no authority name another
// plugin, never a plugin in general: after a clear, and often after a
// compaction, the continuation reaches the next turn as the auto-handoff
// plugin's own message, and it carries the operator's limits word for word.
// a list that named any plugin would take that message in, and tell the
// next context that the limits it carries have no authority.
import { describe, expect, test } from 'claude-code/testing'
import { arm, begin, end, session, switchLine } from './harness'

// the sentences of a text: a sentence ends at a period that white space
// follows.
function sentences(text: string): string[] {
  return text.split(/(?<=\.)\s+/).filter(one => one.trim() !== '')
}
// a sentence that lists the senders other than the operator.
function listsSenders(sentence: string): boolean {
  return /\b(another|other) sessions?\b/i.test(sentence) && /\bchannels?\b/i.test(sentence)
}
// each plugin such a sentence names, but the auto-handoff plugin itself,
// with the word before it.
function pluginsNamed(sentence: string): string[] {
  const text = sentence.replace(/\bauto-handoff plugin\b/gi, '')
  return [...text.matchAll(/\b([A-Za-z']+)\s+plugins?\b/gi)].map(found => found[0])
}
// the plugins named in a text's lists of senders that are not "another" or
// "other" plugins.
function anyPlugin(text: string): string[] {
  return sentences(text)
    .filter(listsSenders)
    .flatMap(pluginsNamed)
    .filter(named => !/^(another|other)\s/i.test(named))
}

describe('the lists of other senders', () => {
  test("the tool's texts, the continuation's header and the system-prompt line name another plugin, not any plugin, among the senders", async ($, on) => {
    const seen = await session($, on)
    const tool = seen.registered.find(one => one.name === 'handoff')
    const properties = (tool?.inputSchema as { properties: Record<string, { description?: string }> }).properties
    const line = (await switchLine($)) ?? ''
    const turnId = await begin($)
    await arm($)
    await end($, turnId)
    const header = (seen.submits[0] ?? '').split('<continuation>')[0] ?? ''
    expect(header).toContain('this session was just compacted')
    for (const [where, text] of [
      ['the description', tool?.description ?? ''],
      ['the continuation prompt', properties.continuation_prompt?.description ?? ''],
      ['the retention hint', properties.retention_hint?.description ?? ''],
      ["the continuation's header", header],
      ['the system-prompt line', line],
    ] as const) {
      expect({ where, lists: sentences(text).some(listsSenders) }).toEqual({ where, lists: true })
      expect({ where, any: anyPlugin(text) }).toEqual({ where, any: [] })
    }
  })
})
