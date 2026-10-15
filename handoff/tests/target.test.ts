import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { PromptOrigin } from 'claude-code'
import type { Seen } from './harness'
import { CONTEXT, ROOT, SETTING, settingText, session, begin, end, attempt, command, switchLine } from './harness'

// the operator's context target: /auto-handoff context-target <size>
// sets the figure the guidance gives, per project, kept with the switch.
const BACKUP = `setting:${ROOT}`
const ON = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam.'
const OFF = 'Auto-handoff is OFF: Claude hands off only when you type /handoff.'
const SET_300 = "Auto-handoff's context target for this project is now 300K tokens."
const DEFAULT = "the default: 400K tokens, or half the window if that is smaller."

function saved(seen: Seen): unknown {
  const text = seen.files.get(SETTING)
  return text === undefined ? undefined : JSON.parse(text)
}

function read($: Engine) {
  return $.tool.call({ tool: CONTEXT } as Parameters<Engine['tool']['call']>[0])
}

// a fresh context here measured at `floor` tokens, then compacted again so
// the line shows it; the window stays `window` throughout.
async function measured($: Engine, seen: Seen, window: number, floor: number) {
  seen.usage = { window }
  await attempt($, seen)
  seen.usage = { window, tokens: floor, percent: Math.floor((floor / window) * 100) }
  await end($, await begin($))
  await attempt($, seen)
}

describe('the context target', () => {
  test('a target sets the figure in the system-prompt line', async ($, on) => {
    await session($, on)
    expect((await command($, 'context-target 300K')).text).toBe(SET_300)
    expect(await switchLine($)).toContain(
      'Around 300K tokens of context, a clean seam is a good time to hand off. 65% of the window (650K) is the ceiling',
    )
  })

  test('status names the target and gives the figure from it', async ($, on) => {
    const seen = await session($, on)
    await command($, 'context-target 300K')
    seen.usage = { window: 1_000_000, tokens: 230_000, percent: 23 }
    expect((await command($, 'status')).text).toBe(
      `${ON} The context target is 300K tokens, set with /auto-handoff context-target. The context is at 230K of 1000K tokens ` +
        '(23%); around 300K, a clean seam is a good time to hand off, and 65% (650K) is the ceiling.',
    )
  })

  test('the context tool gives the figure from the target', async ($, on) => {
    const seen = await session($, on)
    await command($, 'context-target 300K')
    seen.usage = { window: 1_000_000, tokens: 412_000, percent: 41 }
    expect(String((await read($)).result)).toBe(
      'The context is at 412K of 1000K tokens (41%). Around 300K, a clean seam is a good time to hand off; 65% (650K) is the ceiling.',
    )
  })

  test('the forms of a size: 300K, 300k, 300000, 300,000 and a bare 300 all set 300K', async ($, on) => {
    const seen = await session($, on)
    for (const size of ['300K', '300k', '300000', '300,000', '300']) {
      await command($, 'context-target default')
      expect((await command($, `context-target ${size}`)).text).toBe(SET_300)
      expect(saved(seen)).toEqual({ enabled: true, target: 300_000 })
    }
    // K counts as thousands at any size, not only under 1,000.
    for (const size of ['1500000', '1500K']) {
      expect((await command($, `context-target ${size}`)).text).toBe(
        "Auto-handoff's context target for this project is now 1500K tokens. In this session the figure is 650K: the ceiling, 65% of the window, caps it.",
      )
    }
  })

  test('default goes back to the built-in figure, and the file keeps the switch', async ($, on) => {
    const seen = await session($, on, { off: true })
    await command($, 'context-target 300K')
    expect((await command($, 'context-target default')).text).toBe(`Auto-handoff's context target for this project is back to ${DEFAULT}`)
    expect(seen.files.get(SETTING)).toBe(settingText(false))
    expect(seen.store.get(BACKUP)).toEqual({ enabled: false })
    await command($, 'on')
    expect(await switchLine($)).toContain('Around 400K tokens of context')
  })

  test('with no size, the command shows the target', async ($, on) => {
    await session($, on)
    expect((await command($, 'context-target')).text).toBe(`Auto-handoff's context target for this project is ${DEFAULT}`)
    await command($, 'context-target 300K')
    expect((await command($, 'context-target')).text).toBe("Auto-handoff's context target for this project is 300K tokens.")
  })

  test('a target under 100K is refused, and nothing changes', async ($, on) => {
    const seen = await session($, on)
    for (const size of ['99K', '99999', '0', '1000']) {
      expect((await command($, `context-target ${size}`)).text).toBe(
        "Refused: a context target under 100K tokens leaves little or no room for work after a fresh context's own start-up content.",
      )
    }
    expect(seen.files.has(SETTING)).toBe(false)
    expect((await command($, 'context-target 100K')).text).toBe(
      "Auto-handoff's context target for this project is now 100K tokens.",
    )
  })

  test('a size that does not read is refused, and nothing changes', async ($, on) => {
    const seen = await session($, on)
    // the command reads its words in lower case, and says the size so.
    for (const size of ['lots', '-300k', '300kb', '0.5m', '3e5', '300 k', '9'.repeat(25)]) {
      expect((await command($, `context-target ${size}`)).text).toBe(
        `Not a size: "${size}". Give the target in tokens, such as 300K or 300000, or "default".`,
      )
    }
    expect(seen.files.has(SETTING)).toBe(false)
  })

  test('only the operator can set it; anyone may see it', async ($, on) => {
    const seen = await session($, on)
    for (const origin of [{ kind: 'plugin', name: 'other' }, { kind: 'scheduled-trigger' }, { kind: 'sdk' }] as PromptOrigin[]) {
      expect((await command($, 'context-target 300K', origin)).text).toBe('Refused: only the operator can set the context target.')
      expect((await command($, 'context-target default', origin)).text).toBe('Refused: only the operator can set the context target.')
      expect((await command($, 'context-target', origin)).text).toBe(`Auto-handoff's context target for this project is ${DEFAULT}`)
    }
    expect(seen.files.has(SETTING)).toBe(false)
    expect((await command($, 'context-target 300K', { kind: 'bridge' })).text).toBe(SET_300)
  })

  test('a flip keeps the target, and setting the target keeps the switch', async ($, on) => {
    const seen = await session($, on, { off: true })
    await command($, 'context-target 300K')
    expect(saved(seen)).toEqual({ enabled: false, target: 300_000 })
    expect((await command($, 'status')).text).toBe(`${OFF} The context target is 300K tokens, set with /auto-handoff context-target.`)
    await command($, 'on')
    expect(saved(seen)).toEqual({ enabled: true, target: 300_000 })
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 300_000 })
    expect(await switchLine($)).toContain('Around 300K tokens of context')
  })

  test('the backup keeps the target, and decides when the file is gone', async ($, on) => {
    const seen = await session($, on)
    await command($, 'context-target 300K')
    seen.files.delete(SETTING)
    expect(await switchLine($)).toContain('Around 300K tokens of context')
    // a flip then keeps the backup's target.
    await command($, 'off')
    expect(saved(seen)).toEqual({ enabled: false, target: 300_000 })
  })

  test('a target past the ceiling is capped at it, and the answer says so', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 400_000 }
    expect((await command($, 'context-target 300K')).text).toBe(
      `${SET_300} In this session the figure is 260K: the ceiling, 65% of the window, caps it.`,
    )
    expect(await switchLine($)).toContain('Around 260K tokens of context, a clean seam is a good time to hand off. 65% of the window (260K)')
  })

  test('a smaller window does not halve a target', async ($, on) => {
    const seen = await session($, on)
    seen.usage = { window: 400_000 }
    await command($, 'context-target 250K')
    expect(await switchLine($)).toContain('Around 250K tokens of context')
  })

  test('a fresh context still lifts the figure to its size plus 100K, and the answer says so', async ($, on) => {
    const seen = await session($, on)
    await measured($, seen, 1_000_000, 110_000)
    expect((await command($, 'context-target 150K')).text).toBe(
      "Auto-handoff's context target for this project is now 150K tokens. In this session the figure is 210K: a fresh context " +
        'here starts around 110K tokens, and a handoff frees at least 100K.',
    )
    expect(await switchLine($)).toContain('Around 210K tokens of context')
  })

  test('a target in the file that is not a size is ignored, and the switch still reads', async ($, on) => {
    const seen = await session($, on)
    for (const target of ['"lots"', '50000', '-1', '300000.5', 'null']) {
      seen.files.set(SETTING, `{"enabled":false,"target":${target}}\n`)
      expect((await command($, 'status')).text).toBe(OFF)
      expect((await command($, 'context-target')).text).toBe(`Auto-handoff's context target for this project is ${DEFAULT}`)
    }
    seen.files.set(SETTING, '{"enabled":true,"target":300000}\n')
    expect(await switchLine($)).toContain('Around 300K tokens of context')
  })

  test('setting the target tells claude the new line', async ($, on) => {
    await session($, on)
    const set = await command($, 'context-target 300K')
    expect(set.context?.[0]).toMatch(/^The operator set the context target for this project to 300K tokens\. Auto-handoff is ON/)
    expect(set.context?.[0]).toContain('Around 300K tokens of context')
    const back = await command($, 'context-target default')
    expect(back.context?.[0]).toMatch(/^The operator set the context target for this project back to the default\. Auto-handoff is ON/)
    expect(back.context?.[0]).toContain('Around 400K tokens of context')
  })

  test('a target that cannot be saved is reported', async ($, on) => {
    await session($, on, { readOnly: true })
    expect((await command($, 'context-target 300K')).text).toMatch(
      /^Could not save the setting in \.claude\/state\/auto-handoff\/setting\.json: .+\. It may not have changed; \/auto-handoff status shows the state\.$/,
    )
  })

  test('the usage names the context target', async ($, on) => {
    await session($, on)
    expect((await command($, 'maybe')).text).toBe(
      'Usage: /auto-handoff on|off|status, or /auto-handoff context-target <size>|default, the size in tokens such as 300K.',
    )
  })
})
