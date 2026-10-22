# Changelog

## 0.2.2 - 2026-10-21

- INSTALL.md is one procedure for installing, updating and uninstalling
  completely, for a link install and a marketplace install alike, and the
  README gives the line to tell Claude for each job. It first finds what
  is installed. A marketplace install updates with
  `claude plugin marketplace update`, then `claude plugin update`, then a
  restart. The uninstall unloads the plugin before it removes what the
  installs leave: Claude Code's cached copies; and, after listing them, on
  the user's yes, the plugin's own records, each project's state folder,
  and settings entries an earlier version of the file or a half-finished
  removal left. The install adds no allow rule: on Claude Code 2.1.306,
  loading the handoff skill drew no permission prompt.
- Tested on macOS 26 (Tahoe) with Claude Code 2.1.306; the README says so.
- `bin/typecheck.sh` type-checks the folder `AUTO_HANDOFF_MOD` names when
  it is absolute, or relative through `..`. Before, tsc read no file of
  such a folder, and the check printed "clean" for a mod with type errors.
  A new suite, `bin/test-typecheck.sh`, covers both.
- The canaries' checkers read a transcript the session may still be writing
  by one rule, kept in `bin/transcript_rows.py`: a last row that does not
  parse is skipped, a row before it that does not parse fails the run, and a
  row that is JSON but not an object counts as one that does not parse.
  `bin/goal-record-check.py` crashed on a row that was not an object, and
  `bin/peer-message-rows.py` skipped a broken row anywhere in the file; for
  one before the last, it now exits 2 and names that row. A broken row is
  named by its line in the file, blank lines counted.
- The two goal canaries (`bin/canary-goal-path.sh`,
  `bin/canary-goal-record.sh`) share their setup through
  `bin/canary-lib.sh`: the `--mod` and ref arguments, the run's settings,
  the export of the plugin, the scratch project, the cleanup, and the way
  they type a line, with the look for a permission prompt before each key.
  The copies had drifted: the goal-path canary now also presses Enter again
  when Claude Code holds a typed line for review, as the goal-record canary
  did. The library also has a wait for an idle session that looks for a
  permission prompt. The move itself changed none of the canaries'
  arguments, output or exit codes (a later entry: a session that ends is a
  fail).
- After a clear, when the continuation could not be delivered and the
  plugin hands the prompts back, it names the safety copy it saved at the
  arm. It named a `last-<session id>.md` under the cleared session's new
  id, a file that does not exist.
- The clear mark, `cleared-for-handoff.json`, names the session that clears
  and the folder it runs in (its worktree, when it runs in one) beside the
  time, so a SessionStart hook in another worktree of the same repository
  can tell the clear is not its own. A clear that is refused, or that does
  not come within the wait, leaves the mark with no `at` (a `refusedAt`
  instead), so the operator's next `/clear` no longer reads as a handoff's.
- The mutation gate's guard no longer leaves a run alive when `ps` cannot
  start (the per-user process limit, no memory, a host with no `ps`). It
  ends the run, kills its process group and each process that carries the
  run's marker without the `ps` table, waits for it, and says in its ended
  line that the guard failed and why. Before, its cleanup read `ps` again,
  died on the same error, and exited on a traceback with no kill.
- The guard's low-memory stop on macOS fires on a free-memory reading of
  0%. Before, a reading of 0 counted as 100%; no reading still never stops
  the run.
- When a run ends by itself and the guard's cleanup can no longer read the
  process table, the guard now says so on stderr, as its ended line does for
  a run it ended: it checked only the processes carrying the run's marker.
  The run is still scored by its own exit. The scoring suite's case for a
  worker that leaves the run's group no longer rests on how soon the guard
  looks: the worker leaves only after the guard's scans have seen it, so the
  order the case tests no longer depends on timing.
- The mutation gate refuses a line of several substitutions when one of
  them matches nothing in the unmutated file, with `--apply-only` too.
  Before, it prepared such a line when another of its parts changed the
  file, so a copy could hold only part of the change and still be scored
  as caught.
- The scoring suite has cases for a guard that cannot run `ps` from the
  start of a run, and for one whose `ps` stops starting partway through it.
  In each, the run's worker leaves the run's group, and the case checks
  that it did, that the guard ended the run and said why, and that no
  process is left.
- The plugin's tests check the target's "It last changed on" date, the
  price table's refresh and failure dates, and the metrics target line by
  their values, from clocks the tests set. Before, a time of 0 passed, and
  metrics' target line was compared with status by its first sentence
  only.
- The tests that run ten turn ends or more, and two other slow ones, have
  a 30 s limit instead of the runner's 5 s: on a busy machine, some of
  them took longer than 5 s.
- A clear that is refused, or that does not come within the wait, rewrites
  the clear mark only while it still names the clearing session. Every
  worktree of a repository shares the file: before, such a clear could
  overwrite the fresh mark of another worktree's clear, which then read as
  a `/clear` the operator typed. With no mark left, it writes none.
- `bin/typecheck.sh` ignores an exported CDPATH: with one set, its `cd`
  could follow it to another folder, or print the folder it found into the
  path it built, and a clean mod failed the check. A relative
  `CLAUDE_CODE_TYPES` is now read from the repository, where the script
  finds it; before, tsc looked for it beside the tsconfig the script writes
  elsewhere, and the check failed.
- The goal canaries fail (exit 1) when their session ends after it has
  reached its prompt: Claude Code exited, or its tmux session was killed.
  Before, a pane that could no longer be read ended the run with no verdict
  (exit 2), as it still does while the session lives.
- The mutation gate's guard treats a `ps` that starts but fails as one that
  cannot start: one that exits other than 0 (cut short after its first
  rows: killed, no memory), or whose table has no row for the guard (it
  prints nothing: an unreadable `/proc`). A scan in the run ends the run,
  and the cleanup goes on without the table and says so ("ps gave no
  table"). Before, it read what such a `ps` printed as the table, an empty
  one included: in the run it could see no process of the run, so on Linux
  neither memory cap could fire, and at the cleanup its ended line named
  checks it had not made.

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
