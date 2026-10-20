# Changelog

## 0.2.1 - 2026-10-20

- The mutation gate's default cap on the memory all of a suite run's
  processes may hold together (`MUTATION_GROUP_CAP`) is 10240 MB, up from
  8192. A healthy run of the full suite now takes up to 1686 MB in all on a
  Mac, so 8192 was under the five times the gate's header comment promises;
  10240 is six times.

## 0.2.0 - 2026-10-20

- The context target calibrates itself: `/auto-handoff context-target auto`,
  the default. The plugin keeps a small record of each handoff and, from
  the fifth on, sets the figure Claude hands off around to the size where
  a handoff's own cost and the cost of carrying a large context balance
  (the smallest size within 2% of the cheapest, less how far past the
  figure handoffs land; an idle handoff, which lands where the context
  stood when the session went idle, is recorded but left out of that
  gap). `/auto-handoff context-target <size>` fixes the
  figure and turns calibration off; `context-target default` is gone.
  `/auto-handoff metrics` shows the cost table, its inputs and the price
  weights; `/auto-handoff metrics refresh` fetches the model prices now.
  `/auto-handoff status` and `context-target` show whether the figure is
  calibrated or fixed, and when it last changed.
- The idle handoff: when Claude Code is about to compact a session that sat
  idle, the plugin holds that compaction back and Claude hands off in its
  place, so the summary keeps what Claude chooses; the continuation comes
  with the next input. On by default with auto-handoff on;
  `/auto-handoff idle off` lets Claude Code's own idle compaction run, and
  `/auto-handoff idle` and `/auto-handoff status` show it.
- A handoff armed after a subagent started in the same turn now crosses.
  A subagent's run is a turn of its own, and its start reaches the plugin
  inside the main turn. The plugin took it for the main turn, so the
  handoff was tied to the subagent's turn and dropped at the main turn's
  end. The plugin now takes only a main turn's start as the running turn.
- If a handoff is dropped at a turn end where the plugin had set a
  `/goal`'s check aside for it, Claude is now told, so the goal's run goes
  on. Before, nothing started another turn, and the run stopped.
- A project with no setting file no longer fails when the plugin's store
  cannot read the setting's backup: the read counts as no backup, and the
  project is on. Before, the read threw out of every hook that checks the
  switch, and a handoff Claude had armed was lost at its turn end.
- A refresh of the model prices keeps each model the pricing page no longer
  lists, at the price it had (the last stored price, else the shipped
  snapshot's), and `/auto-handoff metrics` names where that price came from.
  Before, a refresh dropped it, and calibration held while any of the last
  20 handoffs named that model.
- A legacy model id that names the version before the family
  (`claude-3-5-haiku-20241022`, and its Google Cloud and Bedrock forms) now
  finds that model's price. Before, it never matched, so calibration held on
  such a model and the plugin fetched the pricing page for it every day.
- Each read of the setting writes `switch.json` only when the file is gone
  or says something else, so a prompt no longer rewrites an unchanged file.
  A flip in any session still shows in every session's status line at its
  next read.
- The goal-path canary has a `--send-back` case: the goal sends Claude back
  once, and a subagent runs, before Claude arms.
- The mutation gate bounds each suite run by time and by memory, and kills
  the processes it can tie to a run it ends, so a planted bug that makes the
  suite loop or allocate without end cannot hold the gate, and a run that
  passes a memory cap is ended. A run it ends counts as not caught. It also refuses a
  planted bug whose pattern matches more than one place in the module,
  unless the line says its first match is the one meant.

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
