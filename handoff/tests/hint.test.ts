import { describe, expect, test } from 'claude-code/testing'
import type { Plugin } from 'claude-code/testing'
import { session, command } from './harness'

// behavior only: what /auto-handoff answers to the words its hint shows (a
// test cannot read the parser's source).
// the hint the mod registers /auto-handoff with, as a plugin above it sees it.
const COMMAND_SPEC: Plugin = {
  name: 'hint-spec',
  tier: 'prepend',
  register(on) {
    on('command.register', async ($, e, next) => {
      await $.ui.log(`hint: ${e.argumentHint}`)
      return next(e)
    })
  },
}

// the hint's alternatives at its top level: "[a|b [c|d]|e]" gives
// ["a", "b [c|d]", "e"].
function alternatives(hint: string): string[] {
  const inner = hint.replace(/^\[/, '').replace(/\]$/, '')
  const out: string[] = []
  let depth = 0
  let at = ''
  for (const ch of inner) {
    if (ch === '[') depth++
    if (ch === ']') depth--
    if (ch === '|' && depth === 0) {
      out.push(at)
      at = ''
    } else at += ch
  }
  out.push(at)
  return out
}

describe("the /auto-handoff hint and its parser", () => {
  test('the hint and the help line list the same words, and each hinted word and value gets its own handler\'s answer, not the help line or a refusal of the value', { plugins: [COMMAND_SPEC] }, async ($, on) => {
    const seen = await session($, on)
    const line = seen.logs.find(entry => entry.startsWith('hint: '))
    expect(line).toBeDefined()
    const hint = (line ?? '').slice('hint: '.length)
    const hinted = alternatives(hint)
    const words = hinted.map(one => one.split(' ')[0] ?? '')

    // the help line's words (its answer to a word the command does not take).
    const usage = (await command($, 'maybe')).text ?? ''
    expect(usage).toContain('Usage:')
    const listed = [...usage.matchAll(/\/auto-handoff ([a-z|-]+)/g)].flatMap(found => (found[1] ?? '').split('|'))
    expect([...new Set(words)].sort()).toEqual([...new Set(listed)].sort())

    // each hinted word is answered by its handler, not by the help line.
    for (const one of hinted) {
      const [word = '', rest = ''] = one.split(' ')
      expect((await command($, word)).text, word).not.toBe(usage)
      // the choices in its brackets, each a literal word except a placeholder.
      for (const choice of rest.replace(/^\[/, '').replace(/\]$/, '').split('|')) {
        if (choice === '' || choice === 'size') continue
        const answer = (await command($, `${word} ${choice}`)).text
        expect(answer, `${word} ${choice}`).not.toBe(usage)
        expect(answer, `${word} ${choice}`).not.toContain('Not a size')
      }
    }
    // and a word outside the hint is not.
    expect((await command($, 'maybe')).text).toBe(usage)
  })
})
