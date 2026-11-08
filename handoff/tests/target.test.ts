import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Plugin } from 'claude-code/testing'
import type { Seen } from './harness'
import {
  AUTO_TARGET, CONTEXT, EARLIER, ROOT, SETTING, settingText, session, begin, end, attempt, command, switchLine, IDLE_ON, IDLE_UNDER_OFF, NOT_OPERATOR,
} from './harness'
import { CALIBRATION } from './calibrate-shared'

// the operator's context target: /auto-handoff context-target <size> sets
// a fixed figure for the guidance, per project, kept with the switch, and
// turns auto calibration off; context-target auto turns it on again, and a
// fresh install starts in it.
const BACKUP = `setting:${ROOT}`
const ON = 'Auto-handoff is ON: Claude may hand off on its own at a clean seam. ' + IDLE_ON
const OFF = 'Auto-handoff is OFF: Claude hands off only when you type /handoff. ' + IDLE_UNDER_OFF
const FIXED = 'fixed: auto calibration is off until /auto-handoff context-target auto.'
const SET_300 = `Auto-handoff's context target for this project is now 300K tokens, ${FIXED}`
const AUTO = 'auto: 400K tokens, or half the window if that is smaller, until 5 handoffs are recorded here (0 so far).'
// "It last changed on" and the local date and time, as "2026-10-04 12:08 AM".
const CHANGED = / It last changed on \d{4}-\d{2}-\d{2} \d{1,2}:\d{2} [AP]M\.$/
// the clock at a session's start where the change time is checked, and a
// calibrated figure's change time: days that are not the test clock's own
// (1970-01-01), so a time printed from 0 cannot pass for either.
const NOW = Date.UTC(2026, 9, 4, 12)
const CALIBRATED_AT = Date.UTC(2026, 8, 20, 12)
// the local date of `at`, as the mod prints it. it is worked out in the zone
// the suite runs in: no moment has the same date in every zone.
function day(at: number): string {
  const on = new Date(at)
  return `${on.getFullYear()}-${String(on.getMonth() + 1).padStart(2, '0')}-${String(on.getDate()).padStart(2, '0')}`
}

// a plugin above the mod that logs the hint and the description the mod
// registers its command with: what the operator sees in the command list.
const COMMAND_SPEC: Plugin = {
  name: 'command-spec',
  tier: 'prepend',
  register(on) {
    on('command.register', async ($, e, next) => {
      await $.ui.log(`hint: ${e.argumentHint}`)
      await $.ui.log(`description: ${e.description}`)
      return next(e)
    })
  },
}

// a store that cannot keep the project's setting. a test plugin's hooks run
// apart from this file, so it spells its key out.
const NO_BACKUP_WRITES: Plugin = {
  name: 'no-backup-writes',
  tier: 'prepend',
  register(on) {
    on('store.set', async (_$, e, next) => (e.key === 'setting:/projects/demo' ? { deny: 'store read-only' } : next(e)))
  },
}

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
  test('a fresh install is in auto: the command and status say so, with the bootstrap figure', async ($, on) => {
    await session($, on)
    expect((await command($, 'context-target')).text).toBe(`Auto-handoff's context target for this project is ${AUTO}`)
    expect((await command($, 'status')).text).toBe(`${ON} ${AUTO_TARGET}`)
    expect(await switchLine($)).toContain('Around 400K tokens of context')
  })

  test('a size turns auto off, and auto turns it on again', async ($, on) => {
    const seen = await session($, on)
    expect((await command($, 'context-target 300K')).text).toBe(SET_300)
    expect(saved(seen)).toEqual({ enabled: true, target: 300_000 })
    expect((await command($, 'context-target auto')).text).toBe(`Auto-handoff's context target for this project is now ${AUTO}`)
    expect(saved(seen)).toEqual({ enabled: true })
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
    expect(await switchLine($)).toContain('Around 400K tokens of context')
  })

  test('default is gone: it reads as no size, and nothing changes', async ($, on) => {
    const seen = await session($, on)
    await command($, 'context-target 300K')
    expect((await command($, 'context-target default')).text).toBe(
      'Not a size: "default". Give the target in tokens, such as 300K or 300000, or "auto".',
    )
    expect(saved(seen)).toEqual({ enabled: true, target: 300_000 })
  })

  test('a target sets the figure in the system-prompt line', async ($, on) => {
    await session($, on)
    expect((await command($, 'context-target 300K')).text).toBe(SET_300)
    expect(await switchLine($)).toContain(
      'Around 300K tokens of context, a clean seam is a good time to hand off. 65% of the window (650K) is the ceiling',
    )
  })

  test('status names the fixed target, when it last changed, and gives the figure from it', async ($, on) => {
    const seen = await session($, on, { now: NOW })
    await command($, 'context-target 300K')
    seen.usage = { window: 1_000_000, tokens: 230_000, percent: 23 }
    const text = String((await command($, 'status')).text)
    expect(text.startsWith(`${ON} The context target is 300K tokens, ${FIXED} It last changed on ${day(NOW)} `)).toBe(true)
    expect(text).toMatch(
      / It last changed on \d{4}-\d{2}-\d{2} \d{1,2}:\d{2} [AP]M\. The context is at 230K of 1000K tokens \(23%\); around 300K, a clean seam is a good time to hand off, and 65% \(650K\) is the ceiling\.$/,
    )
  })

  test('with no size, the command shows the target, auto or fixed, and when it last changed', async ($, on) => {
    const seen = await session($, on, { now: NOW })
    expect((await command($, 'context-target')).text).toBe(`Auto-handoff's context target for this project is ${AUTO}`)
    await command($, 'context-target 300K')
    const fixed = String((await command($, 'context-target')).text)
    expect(fixed.startsWith(`Auto-handoff's context target for this project is 300K tokens, ${FIXED}`)).toBe(true)
    expect(fixed).toMatch(CHANGED)
    expect(fixed).toContain(` It last changed on ${day(NOW)} `)
    await command($, 'context-target auto')
    const auto = String((await command($, 'context-target')).text)
    expect(auto).toMatch(CHANGED)
    expect(auto).toContain(` It last changed on ${day(NOW)} `)
    // a calibrated figure says so, with the time its figure changed.
    seen.store.set(CALIBRATION, { records: [], figure: 280_000, changedAt: CALIBRATED_AT })
    await $.session.compact({ trigger: 'manual', instructions: '', messages: EARLIER } as Parameters<Engine['session']['compact']>[0])
    const calibrated = String((await command($, 'context-target')).text)
    expect(calibrated.startsWith("Auto-handoff's context target for this project is auto: 280K tokens, calibrated from this project's handoffs.")).toBe(true)
    expect(calibrated).toMatch(CHANGED)
    expect(calibrated).toContain(` It last changed on ${day(CALIBRATED_AT)} `)
    expect((await command($, 'status')).text).toContain(
      `The context target is auto: 280K tokens, calibrated from this project's handoffs. It last changed on ${day(CALIBRATED_AT)} `,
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
      await command($, 'context-target auto')
      expect((await command($, `context-target ${size}`)).text).toBe(SET_300)
      expect(saved(seen)).toEqual({ enabled: true, target: 300_000 })
    }
    // K counts as thousands at any size, not only under 1,000.
    for (const size of ['1500000', '1500K']) {
      expect((await command($, `context-target ${size}`)).text).toBe(
        `Auto-handoff's context target for this project is now 1500K tokens, ${FIXED} In this session the figure is 650K: the ceiling, 65% of the window, caps it.`,
      )
    }
  })

  test('auto goes back to calibration, and the file keeps the switch', async ($, on) => {
    const seen = await session($, on, { off: true })
    await command($, 'context-target 300K')
    expect((await command($, 'context-target auto')).text).toBe(`Auto-handoff's context target for this project is now ${AUTO}`)
    expect(seen.files.get(SETTING)).toBe(settingText(false))
    expect(seen.store.get(BACKUP)).toEqual({ enabled: false })
    await command($, 'on')
    expect(await switchLine($)).toContain('Around 400K tokens of context')
  })

  test('a target under 100K is refused, and nothing changes', async ($, on) => {
    const seen = await session($, on)
    for (const size of ['99K', '99999', '0', '1000']) {
      expect((await command($, `context-target ${size}`)).text).toBe(
        "Refused: a context target under 100K tokens leaves little or no room for work after a fresh context's own start-up content.",
      )
    }
    expect(seen.store.has(BACKUP)).toBe(false)
    expect((await command($, 'context-target 100K')).text).toBe(`Auto-handoff's context target for this project is now 100K tokens, ${FIXED}`)
  })

  test('a size that does not read is refused, and nothing changes', async ($, on) => {
    const seen = await session($, on)
    // the command reads its words in lower case, and says the size so.
    for (const size of ['lots', '-300k', '300kb', '0.5m', '3e5', '300 k', '9'.repeat(25), 'default']) {
      expect((await command($, `context-target ${size}`)).text).toBe(
        `Not a size: "${size}". Give the target in tokens, such as 300K or 300000, or "auto".`,
      )
    }
    expect(seen.store.has(BACKUP)).toBe(false)
  })

  test('only the operator can set it, auto included; anyone may see it', async ($, on) => {
    const seen = await session($, on)
    for (const origin of NOT_OPERATOR) {
      expect((await command($, 'context-target 300K', origin)).text).toBe('Refused: only the operator can set the context target.')
      expect((await command($, 'context-target auto', origin)).text).toBe('Refused: only the operator can set the context target.')
      expect((await command($, 'context-target', origin)).text).toBe(`Auto-handoff's context target for this project is ${AUTO}`)
    }
    expect(seen.store.has(BACKUP)).toBe(false)
    expect(seen.store.has(CALIBRATION)).toBe(false)
    expect((await command($, 'context-target 300K', { kind: 'bridge' })).text).toBe(SET_300)
    await command($, 'context-target 400K')
    for (const origin of NOT_OPERATOR) {
      expect((await command($, 'context-target auto', origin)).text).toBe('Refused: only the operator can set the context target.')
    }
    expect(saved(seen)).toEqual({ enabled: true, target: 400_000 })
  })

  test('a flip keeps the target, and setting the target keeps the switch', async ($, on) => {
    const seen = await session($, on, { off: true })
    await command($, 'context-target 300K')
    expect(saved(seen)).toEqual({ enabled: false, target: 300_000 })
    expect(String((await command($, 'status')).text).startsWith(`${OFF} The context target is 300K tokens, ${FIXED}`)).toBe(true)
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
      `Auto-handoff's context target for this project is now 150K tokens, ${FIXED} In this session the figure is 210K: a fresh context ` +
        'here starts around 110K tokens, and a handoff frees at least 100K.',
    )
    expect(await switchLine($)).toContain('Around 210K tokens of context')
  })

  // the setting file only mirrors the setting for status lines: only the
  // operator's command sets the target, which the plugin's store keeps, and
  // nothing in the file decides, its switch included.
  test('a target in the setting file is never read, whatever it holds, nor its switch', async ($, on) => {
    const seen = await session($, on)
    for (const target of ['"lots"', '50000', '-1', '300000.5', 'null', '300000']) {
      seen.files.set(SETTING, `{"enabled":false,"target":${target}}\n`)
      expect((await command($, 'status')).text).toBe(`${ON} ${AUTO_TARGET}`)
      expect((await command($, 'context-target')).text).toBe(`Auto-handoff's context target for this project is ${AUTO}`)
    }
    seen.files.set(SETTING, '{"enabled":true,"target":300000}\n')
    expect(await switchLine($)).toContain('Around 400K tokens of context')
  })

  test('a target in the store that is not a size is ignored, and the switch still reads', async ($, on) => {
    const seen = await session($, on)
    for (const target of ['lots', 50_000, -1, 300_000.5, null]) {
      seen.store.set(BACKUP, { enabled: false, target })
      expect((await command($, 'context-target')).text).toBe(`Auto-handoff's context target for this project is ${AUTO}`)
      expect(await switchLine($)).toContain('Auto-handoff is OFF')
    }
  })

  test('setting the target tells claude the new line', async ($, on) => {
    await session($, on)
    const set = await command($, 'context-target 300K')
    expect(set.context?.[0]).toMatch(/^The operator set the context target for this project to 300K tokens\. Auto-handoff is ON/)
    expect(set.context?.[0]).toContain('Around 300K tokens of context')
    const back = await command($, 'context-target auto')
    expect(back.context?.[0]).toMatch(/^The operator set the context target for this project to auto, calibrated from its handoffs\. Auto-handoff is ON/)
    expect(back.context?.[0]).toContain('Around 400K tokens of context')
  })

  // the plugin's store holds the target, and is written first.
  test('a target that cannot be saved is reported', { plugins: [NO_BACKUP_WRITES] }, async ($, on) => {
    await session($, on)
    expect((await command($, 'context-target 300K')).text).toMatch(
      /^Could not save the setting in the plugin's store: .+\. It has not changed; \/auto-handoff status shows the state\.$/,
    )
    expect((await command($, 'context-target')).text).toBe(`Auto-handoff's context target for this project is ${AUTO}`)
  })

  test("a target the mod's folder cannot hold is kept in the plugin's store, and the answer says so", async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    expect((await command($, 'context-target 300K')).text).toMatch(
      /^Auto-handoff's context target for this project is now 300K tokens, .+ The setting file for status lines could not be written \(.+\); the plugin's store holds the setting\.$/,
    )
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true, target: 300_000 })
    expect(await switchLine($)).toContain('Around 300K tokens of context')
  })

  test("auto in a folder that cannot hold the setting file is kept in the plugin's store, and the answer says so", async ($, on) => {
    const seen = await session($, on, { readOnly: true })
    await command($, 'context-target 300K')
    expect((await command($, 'context-target auto')).text).toMatch(
      /^Auto-handoff's context target for this project is now auto: 400K tokens, or half the window if that is smaller, until 5 handoffs are recorded here \(0 so far\)\. The setting file for status lines could not be written \(.+\); the plugin's store holds the setting\.$/,
    )
    expect(seen.store.get(BACKUP)).toEqual({ enabled: true })
  })

  test('the usage names the context target and the metrics', async ($, on) => {
    await session($, on)
    expect((await command($, 'maybe')).text).toBe(
      'Usage: /auto-handoff on|off|status, /auto-handoff idle on|off, /auto-handoff context-target <size>|auto, ' +
        '/auto-handoff default on|off, or /auto-handoff metrics [refresh], the size in tokens such as 300K.',
    )
  })

  test("the command's hint and description name the context target and the metrics", { plugins: [COMMAND_SPEC] }, async ($, on) => {
    const seen = await session($, on)
    expect(seen.logs).toContain('hint: [on|off|status|idle [on|off]|context-target [size|auto]|default [on|off]|metrics [refresh]]')
    const description = seen.logs.find(line => line.startsWith('description: '))
    expect(description).toContain('set the context size it hands off around or let it calibrate')
    expect(description).toContain("show the calibration's metrics")
    expect(description).toContain('set the default for projects with no setting')
    expect(description).not.toContain("GitHub")
  })
})
