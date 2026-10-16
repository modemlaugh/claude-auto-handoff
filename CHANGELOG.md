# Changelog

## 0.1.3 - 2026-10-15

- README's troubleshooting explains a compaction with no retention hint
  after a long idle: it is Claude Code's own idle compaction, and the
  setting that turns it off is named there.
- The largest test files are split by behavior into smaller files, so the
  mutation gate runs faster; the tests themselves are unchanged. The
  plugin's code is unchanged.

## 0.1.2 - 2026-10-15

- README gives the uninstall for a marketplace install, beside its install.
- INSTALL.md's last step gets its check. The plugin's code is unchanged.

## 0.1.1 - 2026-10-15

- Installed from a marketplace, the operator's `/handoff` now hands off with
  auto-handoff off. A marketplace install names the skill's command
  `auto-handoff:handoff`, and typing `/handoff` runs that name; the plugin
  granted the handoff only to a command named `handoff`, so it refused the
  operator's handoff there. It now grants it under either name.

## 0.1.0 - 2026-10-15

The first release.

- Claude hands its own session off at a clean seam: it brings its records up
  to date, calls the `handoff` tool with a shape, a retention hint and a
  continuation prompt, and ends its turn. At the turn's end the plugin clears
  or compacts the session, and the continuation starts the next turn.
- A clear compacts instead when it cannot clear cleanly (input on its way,
  delegated work running, plan mode, a `/goal` it cannot read), and says why.
- Under a `/goal`, a handoff crosses at the goal's check, and a clear sets
  the goal again with the same condition.
- Input that arrives as the handoff crosses is never lost: the first turn
  after the crossing carries the continuation, whatever input starts it.
- Failed handoffs are retried, up to 10 in a row, spaced out; at the limit,
  or on Esc, the prompts go back to the operator.
- `/handoff`, `/handoff clear`, `/handoff compact`; `/auto-handoff on`,
  `off`, `status`; `/auto-handoff context-target <size>|default`.
- A context gauge: a `[Context gauge]` line on each prompt, a `context` tool,
  and a file per session for status lines.
- Tested on macOS 26 (Tahoe) with Claude Code 2.1.300.
