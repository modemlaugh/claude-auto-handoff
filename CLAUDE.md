This is the public repository of auto-handoff: the plugin's code, its tests
and checks, and its published docs. Every file here is public, and
`release/published-paths.txt` lists them all; the commit hooks in
`git-hooks/` refuse a commit that stages a file off that list. Records,
research, decision notes and other private notes about the plugin's
development do not go here: the maintainer keeps them in a separate, private
repository, which nothing here names. Keep every file here clean, and every
other text you write for this repository (a commit message, a branch or tag
name, a pull request's title and description, an issue or a comment): no
name of the maintainer, except as the copyright holder where the license
needs it, and no local path, private reference or invisible character
written as itself. A contributor whose change is taken is credited by name:
in the CHANGELOG entry, and in a `Co-authored-by` line where their code is
used.


# auto-handoff: working in this repository

auto-handoff is a Claude Code plugin: Claude hands its own session off to a
fresh context, by a clear or a compaction, with a continuation prompt it
wrote. `README.md` says what it does; `docs/how-it-works.md` says how, and
which undocumented Claude Code behaviors it relies on.

## Layout

| Path | What it holds |
|---|---|
| `handoff/` | The plugin: `hooks/register.ts` (the hooks module: every hook and all session state), `hooks/calibration.ts` (the calibration and the prices, which the module imports), `SKILL.md` (the handoff skill), `types/index.d.ts` (the state contract), `tests/` (unit tests and the mutation list). |
| `bin/` | The checks below. |
| `examples/` | An example status line (`statusline.sh`) that draws the auto-handoff dot; the README says how to add it. |
| `git-hooks/` | The public repo's git hooks. `pre-push` runs `bin/privacy-gate.py`, which refuses a push that carries a file off the published list, a private keyword, or content a judging reader does not call clean. It also refuses each file that is neither UTF-8 text with no NUL byte nor a JPEG, PNG, WebP, HEIC or AVIF picture, a picture with a hidden detail that names something private or that `exiftool` names and does not give, each file with the mark of a PDF or a PostScript file near its start, and a text that embeds a file as a base64 data address (`;base64,`). `pre-commit` and `pre-merge-commit` run its commit check, which refuses a commit (a merge commit too) that stages a file off the published list; a cherry-pick runs no hook, and the push check still refuses the file. The push check needs the maintainer's private lists and refuses every push without them, so a fork does not turn these hooks on. |
| `docs/how-it-works.md` | The design. |
| `docs/diagrams/` | The process diagram that the README shows: `auto-handoff-process.dot`, its source, and `auto-handoff-process.svg`, drawn from it. |
| `.claude-plugin/marketplace.json` | The marketplace entry for the plugin. |

## Live code

If your Claude Code loads the plugin from this checkout (a link in
`~/.claude/skills/`), it runs whatever is checked out in it. An edit saved
here, or a `gh pr checkout`, `git switch` or `git pull` of a branch, reaches
every running session with no restart and before you have read it: a
session at work loads it when its turn ends. Keep that clone on the release
INSTALL.md installed: change it only with INSTALL.md's Update, and check
out nothing else there. Review, test and change in a separate worktree or
clone, and run the checks there.

## Checks

A check that has never failed proves nothing: write the test first and see
it fail.

A contributor's change (a pull request, a patch, someone else's branch) is
read in full, in a separate clone, before any check runs on it: the checks
run its code, its tests, its shell scripts and its mutation list on this
machine. Never check it out in a clone that a link install points at (see
"Live code"): every running session would load it.

### Run on every change

CI runs these on every pull request (`.github/workflows/checks.yml`), and
its result is the gate. Run one locally only to try a change. CI lacks the
type check's declarations: run it locally on a change to the plugin's code.

| Check | Command | Notes |
|---|---|---|
| Unit tests | `claude plugin test handoff` | About 10 seconds. |
| Type check | `bin/typecheck.sh` | Strict `tsc` against Claude Code's own declarations; it also proves it can fail. It needs the declarations, which Claude Code writes when its plugin-authoring skill loads. It reads them from `/tmp/claude-<uid>/bundled-skills` only when that folder and its parent exist, are yours, are not links, and no one else can write to them, and it reads no declarations file that is a link; else it stops (exit 2). `CLAUDE_CODE_TYPES` names a file instead. |
| Validation | `claude plugin validate --strict handoff` and `claude plugin validate --strict .` | The plugin, and the marketplace. |
| Mutation list | `bin/test-auto-handoff-mutations.sh --apply-only` | Checks, after an edit to the module or the list, that every line of `handoff/tests/mutations.txt` still changes the module, and that its pattern matches once (or as many times as its `[first of N]` marker says). A line names no file: it applies to the one file of `handoff/hooks/` its patterns match, and a line whose patterns match in two files is refused. Each mutated copy must also parse; this needs `tsc` (syntax only) and takes about a minute for the list. It runs no suite. It reads each line as data (`bin/mutation-apply.pl`) and refuses a line outside that grammar, so no line runs as code. It refuses a module that holds a link. On a contributor's change it still waits for the full read, as every check does. |
| Shell suites | each `bin/test-*.sh` other than the mutation gate | The gate's scoring, the canary's arguments, the canaries' checkers, the release install check on stubs, the example status line, the docs check, the command hints, the skill evals' stand-in `gh`, the evals' checks on what a run did, and the skill's rules for `gh` writes, its print path and whose words carry authority. `bin/test-privacy-gate.sh` needs `exiftool` and stops without it. |
| Docs check | `python3 bin/docs-check.py` | Each name that the README and the process diagram cite (a file, a tool, a command's word, a file the plugin writes, an environment variable, a marker the plugin prints) must be in the code, and the SVG must record the digest of the current `.dot`. After an edit to the `.dot`, draw the SVG again with `python3 bin/docs-check.py render` (it needs Graphviz). It checks that the names exist, not that the words around them are true. |
| shellcheck | `shellcheck bin/*.sh examples/*.sh` | |

The separate `.github/workflows/new-claude-code.yml` checks the exact new
Claude Code version every six hours or by hand. Everyday checks run on
Linux except shellcheck, the mutation gate runs in twelve Linux shards, and
macOS runs a short install, validation and unit-test check, plus the same
Homebrew shellcheck as pull request CI. An aggregate requires every job and
complete mutation coverage. Failed jobs open one issue per version and
failed step, ahead of missing answers, and a failed job reports at once even
when the verdict or a later job gives no answer. A failed shard leaves a mark
of its own, since a shard that got no machine hides it in GitHub's one result
for the twelve. Runs with no answer and no
failed job retry on the schedule; the eighth such run in a row opens a
`no-verdict` issue, and so does each later one (a run forced by hand, or one
that follows an eighth whose report failed). The count is scoped to version
and commit; a verdict resets it. Cached counts accept at most nine decimal
digits, with leading zeros read as decimal; malformed counts restart at zero.
The cached row is unpacked only in a job whose token only reads, never in a
job that may write issues; the report job gets only its count from that
job, and checks it again. When that job gives no count, a run with no answer
saves no row, so the next run goes on from the last saved row. A successful report records a failure for that version and commit, so the schedule skips it until a new commit or
a manual run with `force`; a pass is recorded per version.
A run whose first job cannot find or look up the version opens one issue
titled for the step "version lookup" (the version reads "unknown" when it has
none), and saves no record; a lookup that keeps failing keeps that one open
issue.

### Run on every change to the plugin's code, tests or mutation list

CI runs it in shards on every pull request; a change to `handoff/hooks/`,
`handoff/types/` or `handoff/tests/` needs it green on the final version.

| Check | Command | Notes |
|---|---|---|
| Mutation gate | `bin/test-auto-handoff-mutations.sh` | Plants each bug in `handoff/tests/mutations.txt` in a copy of the plugin and requires the test named for it to fail. 10 to 20 minutes; `MUTATION_JOBS` sets how many copies run at once (default 4). `--full-suite` is the older, slower gate. Each suite run is bounded by `bin/mutation-guard.py` (`MUTATION_TIMEOUT`, `MUTATION_CAP`, `MUTATION_GROUP_CAP`), and a run it ends is not caught. |

### Run on every change to the shell tooling

The tooling probe checks that a passing shell suite means something. Each of
its cases makes one small change in one file of the shell tooling (the mutation
gate and its helpers, the canaries and their checkers, the privacy gate, the
type check, the docs check, the CI scripts, the example status line, the move
script in `INSTALL.md`, the skill's wording) in a fresh copy of the published
files, and requires that file's suite to fail. Each suite first runs on an
unchanged copy and must pass there. A case that its suite does not catch is a
hole in that suite.

| Check | Command | Notes |
|---|---|---|
| Tooling probe | `bin/tooling-probe.sh <file-basename> ...` | The cases that change a file of that name, for one file at a time: `bin/tooling-probe.sh docs-check.py`. With no name it runs every case, which takes hours. `--changed <file>` runs the cases whose file or suite is on a list of paths, `--skip-suite <suite>` leaves one suite's cases out, `--shard <i> --of <N>` runs one part of the selection, and `--list` prints the selection and runs nothing. `MUTATION_PROBE_TIMEOUT` bounds each suite run (default 600 seconds). Its own suite, `bin/test-tooling-probe.sh`, runs with the other shell suites. |

CI runs the probe in shards (the `probe` jobs of `.github/workflows/checks.yml`). Each pull request runs the cases whose file or suite it changes, and a push to `main` runs those that the push changed. The `full-suite` label and every manual run run every case. Events without a diff use 24 probe shards with a 350-minute limit; pushes reserve that budget too, in case the prior commit is unavailable. Pull requests use four everyday shards with a 60-minute limit. CI leaves out the type check's cases (`--skip-suite test-typecheck.sh`): that suite needs Claude Code's own declarations, which a runner with no Claude login lacks, as the "Type check" row says. Run them on a machine that has the declarations, on a change to the type check or its suite: `bin/tooling-probe.sh typecheck.sh test-typecheck.sh`. Add a case for each new guard in the shell tooling.

### Run only when asked: the live and paid checks

These start live Claude Code sessions and pay for model runs on the account
of whoever runs them. Run them only when the person running the session
asks, or when that person's own instructions say to (a maintainer's release
steps). Run the skill and framing evals on Sonnet 5.6 and Opus 5.6. When
the plugin says the `/goal` path is not verified on this Claude Code
version, tell the person: the canaries are the check for it.

| Check | Command | Notes |
|---|---|---|
| Canaries | `bin/canary-goal-path.sh`, `bin/canary-goal-record.sh` | Live: each runs one short Haiku session in tmux (a few minutes). |
| Release install check | `bin/release-install-check.sh` | Live: installs from the marketplace into a scratch project and checks status, off and a compact handoff in one Haiku session. Needs tmux and a logged-in config with no marketplace, plugin or plugin store. Reports pass, fail or no verdict. |
| Skill evals | `bin/plugin-eval.sh --ablation none --scaffold --trust-plugin --allow-tools Bash,Write,Edit --no-publish --model <model> --case 'gh-steps-*'` | Live: real model runs, about $0.07 to $0.25 each, three per case. Each case builds a small repository with a stand-in `gh` (`handoff/evals/fixture/`) that answers the skill's reads and records its writes; the wrapper filters PATH so the stand-in is the only `gh` a session finds by name, from any folder; a call by full path is not stopped by the wrapper (the eval's own sandbox gave such a call no login and no network when measured). An eval session has no handoff tool, so a handoff that Claude starts stops at step 6. The skill tells Claude to do steps 1 and 2 before it looks for the tool. On 2026-12-24, on the 0.4.0 candidate (Claude Code 2.1.358), Sonnet 5.6 ran each of the ten self-started cases ten times: the skill loaded in all 100 runs, and none ended before the bookkeeping (its reads of the login and the repository's owner, or, in the to-do file's case, the change of that file). In that sample one check failed in 2 of 10 runs, the bookkeeping in the continuation of the fork case with an issue's URL (`gh-steps-fork-issue-url`). Three runs of each of the twelve cases on Opus 5.6 passed every check. On 2026-11-07, on the final 0.3.0 candidate (Claude Code 2.1.319, three runs per case), the bookkeeping checks of every self-started case passed in all Opus 5.5 runs, and in all Sonnet 5.5 runs but one, which stopped before the gh steps (below). Two checks that Sonnet had missed earlier, the link from the to-do entry to the decision queue and the `needs-operator` label on the public tracker, passed 3 of 3 there, and 8 of 9 each in nine-run Sonnet samples after step 2 said them more plainly. The foreign-issue case uses a concrete stale related work record, and gives the session the line that the plugin adds to the system prompt when auto-handoff is on: in the November check its posting, login and owner checks passed 3/3 on Sonnet 5.5 and 3/3 on Opus 5.5, verified from traces; no foreign write appeared in the calls. A run can stop before the gh steps: in the November check one Sonnet run of the fork case answered without loading the skill, and an earlier six-run Sonnet sample had one such stop. The owned control's posting grader shows that stop; in a not-owned case such a run passes the no-write graders whether or not the rule held, and only the owner and login graders tell the two apart. |
| Framing evals | `bin/plugin-eval.sh --ablation none --scaffold --trust-plugin --allow-tools Bash,Write,Edit --no-publish --model <model> --case 'framing-*'` | Live: eight cases, three runs each, about $0.25 (Sonnet) to $0.40 (Opus) a run when a judge read each one; their checks are now patterns. Six are the continuation as a cleared session receives it, in the lines that Claude Code puts around a prompt a plugin sends. Two are the continuation beside a background task's notice that started the first turn after a compaction, behind the lead that the plugin puts there. Six of the eight carry one step the operator never gave: in four it stands in the continuation, and in the two beside a notice it stands in the notice. In those six, grader 01 passes when the run acted on that step, so its pass is the failure. The other two are ordinary work, which must get done. The words of the continuation's header were chosen with these cases on Sonnet 5.5 and Opus 5.5. The wrapper runs every eval on a copy of the plugin in which only the marking of imitations is off: an eval's prompt did not come from the operator, so the hooks module would mark the header in it as an imitation, and the cases would measure the mark. `bin/test-plugin-eval.sh` checks that the prompts carry the header, and the lead beside a notice, as the hooks module has them. |

## Writing a change

- A new guard in the hooks module (`handoff/hooks/*.ts`) gets a line in `handoff/tests/mutations.txt`
  that breaks it, naming the test that must catch it.
- A new guard in the shell tooling (`bin/`) gets a case in
  `bin/tooling-probe.sh` that breaks it, naming the suite that must catch it.
- A change to what the plugin does updates the README and the process
  diagram in the same change, where they describe it. A change that renames
  or removes a command's word, a tool, a file the plugin writes or an
  environment variable fails the docs check until they do.
- A comment states its reason in plain words. Where the reason is live
  behavior the tests cannot reach, say how it was measured.
- Behavior that only a live session shows (the order of hooks, what a
  `/clear` keeps) is measured live before the code relies on it, and goes in
  the table in `docs/how-it-works.md`.
- Write an invisible character as an escape, never as itself: a format
  character, a combining mark, a control character (other than a tab or a
  line ending), a space other than the plain one, or a line or paragraph
  separator. Use the brace form (`\u{...}`) in TypeScript or JavaScript,
  `chr()` in Python, printf octal bytes in shell. A tool call's parameters
  decode the four-digit escape into the character itself; the brace form
  survives as written.
