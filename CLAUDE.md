# auto-handoff: working in this repository

auto-handoff is a Claude Code plugin: Claude hands its own session off to a
fresh context, by a clear or a compaction, with a continuation prompt it
wrote. `README.md` says what it does; `docs/how-it-works.md` says how, and
which undocumented Claude Code behaviors it relies on.

## Layout

| Path | What it holds |
|---|---|
| `handoff/` | The plugin: `hooks/register.ts` (the hooks module), `SKILL.md` (the handoff skill), `types/index.d.ts` (the state contract), `tests/` (unit tests and the mutation list). |
| `bin/` | The checks below. |
| `docs/how-it-works.md` | The design. |
| `.claude-plugin/marketplace.json` | The marketplace entry for the plugin. |

## Live code

If your Claude Code loads the plugin from this checkout (a link in
`~/.claude/skills/`), an edit here reaches every running session about 30
seconds after it is saved. Make changes in a separate worktree or clone, and
run the checks there.

## Checks

Run each check on a change before it merges. A check that has never failed
proves nothing: write the test first and see it fail.

| Check | Command | Notes |
|---|---|---|
| Unit tests | `claude plugin test handoff` | About 10 seconds. |
| Type check | `bin/typecheck.sh` | Strict `tsc` against Claude Code's own declarations; it also proves it can fail. It needs the declarations, which Claude Code writes when its plugin-authoring skill loads. |
| Validation | `claude plugin validate --strict handoff` and `claude plugin validate --strict .` | The plugin, and the marketplace. |
| Mutation gate | `bin/test-auto-handoff-mutations.sh` | Plants each bug in `handoff/tests/mutations.txt` in a copy of the plugin and requires the test named for it to fail. 10 to 20 minutes; `MUTATION_JOBS` sets how many copies run at once (default 4). `--apply-only` checks in seconds that every line still changes the module, and that its pattern matches once (or as many times as its `[first of N]` marker says), after an edit. `--full-suite` is the older, slower gate. Each suite run is bounded by `bin/mutation-guard.py` (`MUTATION_TIMEOUT`, `MUTATION_CAP`, `MUTATION_GROUP_CAP`), and a run it ends is not caught. Run the full gate to its end on the final version of a change. |
| Shell suites | each `bin/test-*.sh` other than the mutation gate | The gate's scoring, the canary's arguments, the canaries' checkers. |
| shellcheck | `shellcheck bin/*.sh` | |
| Canaries | `bin/canary-goal-path.sh`, `bin/canary-goal-record.sh` | Live: each runs one short Haiku session in tmux (a few minutes). Run them after a Claude Code update, or when the plugin says the /goal path is not verified on this version. |
| Skill evals | `PATH="./.git/tools:$PATH" claude plugin eval handoff --ablation none --scaffold --allow-tools Bash,Write,Edit --no-publish --model <model>` | Live: real model runs, about $0.07 to $0.25 each, three per case. Each case builds a small repository with a stand-in `gh` (`handoff/evals/fixture/`) that answers the skill's reads and records its writes; the `PATH` entry, relative to each run's folder, puts it first. Run them on a change to the skill's GitHub steps. An eval session has no handoff tool, so a handoff that Claude starts stops at step 6; a run that looks for the tool first can stop there, before the gh steps. The owned control's posting grader shows that stop; in a not-owned case such a run passes the no-write graders whether or not the rule held, and only the owner and login graders tell the two apart. |

## Writing a change

- A new guard in `register.ts` gets a line in `handoff/tests/mutations.txt`
  that breaks it, naming the test that must catch it.
- A comment states its reason in plain words. Where the reason is live
  behavior the tests cannot reach, say how it was measured.
- Behavior that only a live session shows (the order of hooks, what a
  `/clear` keeps) is measured live before the code relies on it, and goes in
  the table in `docs/how-it-works.md`.
