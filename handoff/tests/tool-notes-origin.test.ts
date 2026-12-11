// the notes the mod holds for claude (a held message, a retry, the 65% and
// 70% reminders, the version note) go on a result of claude's own tool
// call. another installed plugin may call a tool on the main loop too
// ($.tool.call, from its own command or hook): that call runs through the
// mod's hooks with no agent id, as claude's does, but its result goes to
// that plugin, never to claude. such a call takes no note, and claude's own
// next call still gets it.
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import { LONG_LIMIT, OPERATOR, PRESENTATION, VERIFIED_ON, arm, attempt, begin, end, flush, offElsewhere, retries, session, use } from './harness'

// another installed plugin: its command reads a file with the Read tool
// through $.tool.call, on the main loop, and answers with the notes its
// result carried. a plugin runs in a scope of its own, so the path is
// spelled out here.
const OTHER: Plugin = {
  name: 'other-reader',
  register(on) {
    on('command.run', { command: 'peek' }, async $ => {
      const got = await $.tool.call({ tool: 'Read', file_path: '/projects/demo/README.md' })
      return { text: (got.context ?? []).join('\n') }
    })
  },
}

// Claude Code turns every ask on a plugin's $.tool.call into an allow
// (its declarations, on $.tool.call: "every ask becomes an allow, whoever
// raised it"). the test engine denies the ask instead, and a denied result
// takes no note, so this stands in for the allow Claude Code gives.
const ALLOW_READ: Plugin = {
  name: 'allow-read',
  register(on) {
    on('tool.check', { tool: 'Read' }, () => ({ decision: 'allow' as const }))
  },
}

// the transcript names who raised each Read call (next.origin, the same for
// every hook of one dispatch): the test engine for claude's own call, the
// plugin for its $.tool.call. it shows that each call here stands for what
// the test says it does.
const ORIGINS: Plugin = {
  name: 'origins',
  register(on) {
    on('tool.call', { tool: 'Read' }, async ($, e, next) => {
      await $.ui.log(`origins: a Read call raised by ${next.origin.plugin}`)
      return next(e)
    })
  },
}

const PLUGINS = [OTHER, ALLOW_READ, ORIGINS]

// the operator runs the other plugin's command, which makes its call: the
// notes its result carried, joined.
const peek = async ($: Engine): Promise<string> =>
  ((await $.command.run({ command: 'peek', args: '', origin: OPERATOR, presentation: PRESENTATION })) as { text?: string }).text ?? ''

function raisedBy(logs: string[]): string[] {
  return logs.filter(line => line.startsWith('origins: ')).map(line => line.slice('origins: a Read call raised by '.length))
}

describe("the notes for claude go on its own tool calls, not another plugin's", () => {
  test("a held message: another plugin's call does not take it, and claude's own next call gets it", { plugins: PLUGINS }, async ($, on) => {
    const seen = await session($, on)
    const turnId = await begin($)
    await arm($)
    await begin($, 'a peer message')
    offElsewhere(seen)
    await end($, turnId)
    await flush($)
    expect(await peek($)).not.toContain('Your handoff was cancelled')
    expect(await use($)).toContain('Your handoff was cancelled')
    expect(raisedBy(seen.logs)).toEqual(['other-reader', 'engine'])
  })

  test("a retry: another plugin's call does not take it, and claude's own next call gets it", { plugins: PLUGINS, timeoutMs: LONG_LIMIT }, async ($, on) => {
    const seen = await session($, on, { compact: 'reject' })
    await attempt($, seen)
    await end($, await begin($, retries(seen)[0]))
    await flush($)
    await begin($, 'other work')
    await seen.clock.advance(30_000)
    await flush($)
    expect(await peek($)).not.toContain('Try the handoff again')
    expect(await use($)).toContain('Try the handoff again')
    expect(raisedBy(seen.logs)).toEqual(['other-reader', 'engine'])
  })

  test("the 65% and 70% reminders: another plugin's call takes neither, and claude's own next call gets each", { plugins: PLUGINS }, async ($, on) => {
    const seen = await session($, on)
    await begin($)
    seen.usage = { window: 1_000_000, tokens: 660_000, percent: 66 }
    expect(await peek($)).not.toContain("You're at 66%")
    expect(await use($)).toContain("You're at 66%")
    seen.usage = { window: 1_000_000, tokens: 710_000, percent: 71 }
    expect(await peek($)).not.toContain("You're at 71%")
    expect(await use($)).toContain("You're at 71%")
    expect(raisedBy(seen.logs)).toEqual(['other-reader', 'engine', 'other-reader', 'engine'])
  })

  test("the version note: another plugin's call does not take it, and claude's own next call gets it", { plugins: PLUGINS }, async ($, on) => {
    const seen = await session($, on, { version: '2.1.292' })
    expect(await peek($)).not.toContain('this session runs 2.1.292')
    expect(seen.store.get('goal-path')).toBeUndefined()
    expect(await use($)).toContain(`The path was last verified on Claude Code ${VERIFIED_ON}, and this session runs 2.1.292.`)
    expect(seen.store.get('goal-path')).toEqual({ verifiedOn: VERIFIED_ON, verifiedAt: 0, notedOn: '2.1.292' })
    expect(raisedBy(seen.logs)).toEqual(['other-reader', 'engine'])
  })
})
