# Contributing

Thank you for wanting to improve auto-handoff.

## Issues first

Open an issue for a bug, a question or an idea. For a bug, give the Claude
Code version (`claude --version`), the system, and the plugin's log lines
(drawn dim in the transcript, like a system notice, and in Claude Code's
debug log the lines the plugin's hooks wrote).

Before you post them, take out what you would not publish. The rows after
a line that ends in `continuation prompt:` (after a clear,
`cleared; the continuation prompt:` or
`cleared; the /goal is set again; the continuation prompt:`) or in
`retention hint:` are your own handoff prompts, word for word. Any path in
a log line, the plugin's folder `~/.claude/auto-handoff/...` among them,
spells your home folder (your account name) and often your project's full
path. Replace those with `<prompt removed>` and `<path>`, or describe
them.

Report a security problem as [SECURITY.md](SECURITY.md) says, not in an
issue.

## Pull requests are proposals

Open an issue before writing code for a feature. The maintainer may see
it as outside the plugin's scope.

A pull request is a proposal. The maintainer reads every change in full
and decides whether it fits. The maintainer may merge it after the full
test and mutation gate, decline it with the reason, or implement the idea
another way and credit you. Where your code is used, the commit carries a
`Co-authored-by` line, and the CHANGELOG entry credits you.

Your contribution is made under this repository's MIT license. The project
has one maintainer, who answers on a best-effort basis. GitHub runs the
checks on an outside contributor's pull request only after the maintainer
approves the run.

Every change is read in full and passes the full test and mutation gate
before it is released. A change stays on `main` until a release; users
install from `stable` and receive the change only at that release.

## Checking a change

The plugin's tests run locally with `claude plugin test handoff`. The
mutation gate, `bin/test-auto-handoff-mutations.sh`, plants each bug in
`handoff/tests/mutations.txt` into a copy of the plugin and requires the
test named for it to fail. It reads each line of the list as data, never as
code, and refuses a line that is not a plain substitution. The tooling
probe, `bin/tooling-probe.sh`, does the same for the shell tooling: each of
its cases makes one small change in one file, in a copy of the published
files, and requires that file's suite to fail. CI runs it in shards: a pull request
runs the cases whose file or suite it changes, and the `full-suite` label
runs every case. `CLAUDE.md`
lists every check and how to run it, in four groups: the checks to run on
every change; the mutation gate, run on every change to the plugin's code,
tests or mutation list (it runs locally and pays for nothing); the tooling
probe, run for each file of the shell tooling that a change touches; and the live
and paid checks, run only when the person running the session asks, or
when that person's own instructions say to: the live canaries and release
install check, which start Claude Code sessions, and the skill and framing
evals, which pay for model runs.

A change from someone else is read in full, in a separate clone, before
any check runs on it, because the checks run its code, tests and scripts
on the machine that runs them. It is never checked out in a
clone that a link install of the plugin points at, where every running
session would load it.

The clone your Claude Code loads the plugin from runs whatever is checked
out in it. A `gh pr checkout`, `git switch` or `git pull` of a branch there
runs that branch's hooks module and skill in every running session, with no
restart and before you have read it: a session at work loads it when its
turn ends. Keep that clone on the release INSTALL.md installed:
change it only with INSTALL.md's Update, and check out nothing else there.
Review, test and change in a separate clone or worktree.

## Running a change in a session

To try a change in a live session, load the plugin from your clone or
worktree for that session only, with a Claude Code configuration folder of
its own:

```
CLAUDE_CONFIG_DIR=<folder> claude --plugin-dir <clone>/handoff
```

`<folder>` is a folder that nothing else uses, under a folder that only
your account can write: `mktemp -d ~/.claude-review.XXXXXX` makes one in
your home folder. Do not let `mktemp -d` pick the place: on Linux it uses
`/tmp`, which every account can write, so once the folder is gone (after a
reboot or a cleanup) another account can make one of the same name, and
your next session would load its settings and hooks. In
your usual configuration folder, an installed copy of the plugin would load
beside the change, and what Claude Code does with two copies of the plugin
in one session is not known. A folder of its own also keeps the session's
settings and the plugin's records apart from yours. A fresh folder is not
signed in: `CLAUDE_CONFIG_DIR=<folder> claude auth status` prints
`"loggedIn": false`. Sign in once for it, with
`CLAUDE_CONFIG_DIR=<folder> claude auth login`.
