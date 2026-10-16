# auto-handoff

A Claude Code plugin that lets Claude hand its own session off: it brings
its records up to date, then clears or compacts the session and carries the
work into a fresh context with a continuation prompt it wrote itself. The
next turn starts from that prompt, so long work keeps going across context
limits without a person typing `/compact` or `/clear` and pasting a summary
back in.

## What it does

A long session fills its context window. Claude Code then compacts it
automatically, at a moment nobody chose, with a summary that keeps whatever
the summarizer happened to keep. auto-handoff moves that moment to a clean
seam and puts Claude in charge of what carries over:

1. Claude reaches a clean seam (a unit of work committed, nothing half
   edited) and decides to hand off, or you type `/handoff`.
2. Claude updates the work's records, then calls the plugin's `handoff`
   tool with a **shape** (clear or compact), a **retention hint** (what the
   summarizer must keep) and a **continuation prompt** (what the next turn
   needs), and ends its turn.
3. When the turn ends, the plugin clears the session, or compacts it with
   the retention hint.
4. The continuation prompt reaches the next turn: it starts that turn, or it
   rides on whatever input starts it first (a background task's result, a
   message you typed).

The plugin also gives Claude a context gauge: a `[Context gauge]` line on
each prompt, and a `context` tool for a fresh reading in the middle of a
turn.

## Clear or compact

- **Clear** is the first choice at a seam where everything that matters is
  on disk: committed, and recorded in issues and files. The next context
  holds only the system prompt, your rules and memory, the continuation
  prompt and what is on disk. No summary call, and no stale summary.
- **Compact** is for the middle of a task that must go on, when the next
  context needs the shape of the conversation.

The plugin compacts instead of clearing when it cannot clear cleanly: input
on its way or delivered into the turn that armed the handoff, a subagent, a
workflow or a teammate running, plan mode, or a `/goal` whose state it
cannot read. It logs one line that says why.

Under a `/goal`, a clear keeps the goal: the plugin sets it again with the
same condition, and the continuation prompt goes with the goal's first turn.

## Commands

| Command | Who | What it does |
|---|---|---|
| `/handoff` | you | Hand off now, whether auto-handoff is on or off, at any context size. Claude picks the shape. |
| `/handoff clear`, `/handoff compact` | you | Hand off now with that shape. |
| `/auto-handoff on` | you | Claude may hand off on its own, at a clean seam. |
| `/auto-handoff off` | you | Claude hands off only when you type `/handoff`. Turning it off cancels a handoff Claude armed on its own. |
| `/auto-handoff` or `/auto-handoff status` | anyone | Shows the switch, the context target, any armed handoff, and the context's size against the figures below. |
| `/auto-handoff context-target <size>` | you | Sets the context size Claude hands off around for this project, such as `300K`, `300k` or `300000`. A bare number under 1,000 counts as thousands. The least is 100K. |
| `/auto-handoff context-target default` | you | Goes back to the default figure. |
| `/auto-handoff context-target` | anyone | Shows the target. |

"You" means the operator at the keyboard: the plugin refuses the switch and
the target when Claude or another plugin sends the command.

## When Claude hands off on its own

With auto-handoff on, Claude reads these figures from a line the plugin adds
to the system prompt. They are guidelines; Claude's judgment of the work
decides the moment.

- **The figure:** 400K tokens of context, or half the window if that is
  smaller. Your context target replaces it, but never past the ceiling.
  Past the figure, a clean seam is a good time to hand off. A fresh context
  is not empty (system prompt, rules, memory), so once the plugin has
  measured where a fresh context starts, the figure is at least that size
  plus 100K.
- **The ceiling:** 65% of the window. Past it, Claude finishes the unit of
  work it is in and hands off at that seam, and starts no new big unit. At
  65% and again at 70% the plugin adds a note to a tool result.
- Running work never holds a handoff back: subagents, background commands
  and monitors keep running, and their results arrive after the handoff.

With auto-handoff off, Claude never hands off on its own; past the ceiling
it tells you, so you can type `/handoff` or turn auto-handoff on.

## Files the plugin writes

In each project, under `.claude/state/auto-handoff/`. The folder holds its
own `.gitignore`, so git ignores everything in it.

| File | What it holds |
|---|---|
| `setting.json` | The switch and the context target, for example `{"enabled":true,"target":300000}`. With no file, auto-handoff is on. |
| `switch.json` | The switch as the plugin last read it, for a status line. |
| `context-<session id>.json` | The latest context reading for that session, for a status line or a shell script. |
| `cleared-for-handoff.json` | Written just before a handoff's clear, with the time: a SessionStart hook of your own can tell a handoff's clear from a `/clear` you typed. |
| `last-<session id>.md` | A copy of the last handoff's retention hint and continuation prompt, saved when it was armed, for you to read if a handoff goes wrong. |
| `goal-path.jsonl` | A line for each turn that went on after a handoff was armed under a `/goal` (see `docs/how-it-works.md`). |

A status line can show the switch by reading `switch.json` and the context
size by reading the session's `context-<session id>.json`.

## Compatibility

Tested on **macOS 26 (Tahoe)** with **Claude Code 2.1.300**. Linux and
Windows are untested.

The plugin is built on Claude Code's plugin hooks modules (the "Mods" API),
which are in early access. It runs only in interactive sessions; under
`claude -p` it stays out of the way and Claude prints the handoff prompts
for you to run instead.

Where an organization manages Claude Code, a plugin a person installs does
not get four of the hook events this plugin uses (`classic.Stop`,
`classic.SessionStart`, `session.compact`, `prompt.compose`); only a plugin
the organization lists in its managed settings does. There the plugin needs
that listing to work.

## Install, update, uninstall

[INSTALL.md](INSTALL.md) is written as a procedure that a Claude session
can follow, with a check after each step. To have Claude install it, tell
it:

> Install the auto-handoff plugin by following INSTALL.md in
> https://github.com/modemlaugh/claude-auto-handoff

Or install it from the repository's plugin marketplace:

```
claude plugin marketplace add modemlaugh/claude-auto-handoff
claude plugin install auto-handoff@claude-auto-handoff
```

Installed this way, the skill's command is named `auto-handoff:handoff`;
typing `/handoff` runs it. To remove an install made this way:

```
claude plugin uninstall auto-handoff@claude-auto-handoff
claude plugin marketplace remove claude-auto-handoff
```

The uninstall leaves Claude Code's cached copy of the plugin in
`~/.claude/plugins/cache/claude-auto-handoff/`.

## Troubleshooting

- **`/auto-handoff` is not a known command after install:** the plugin did
  not load. Run `/reload-plugins` or start a new session, then see
  INSTALL.md's checks.
- **Claude says "no tool.call hook answered this call":** the plugin is
  loaded under a name other than `auto-handoff`, or the session started
  before a rename. Load it as `auto-handoff` and start a new session.
- **Claude says the plugin has not seen this turn start:** the plugin
  loaded in the middle of a turn. Type `/handoff` again.
- **A clear came out as a compact:** that is the fallback above. The
  plugin's log line says why.
- **The session was compacted while you were away, with no retention
  hint:** that is Claude Code's own idle compaction. A conversation of
  200K tokens or more, left idle for about 54 minutes, is compacted before
  its one-hour prompt cache expires, so your next message does not
  reprocess it all. No handoff is armed then, so the plugin gives it no
  retention hint. To keep the whole conversation instead, at the cost of
  that reprocessing when you come back, set `"idleCompaction": false` in
  settings.json; `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` changes its 200K
  minimum. Both need Claude Code 2.1.290 or later.

## How it works

[docs/how-it-works.md](docs/how-it-works.md) explains the design: what
happens at the end of the turn that armed a handoff, how input that arrives
at that moment is handled, how a `/goal` is kept across a handoff, and the
Claude Code behaviors the plugin relies on that are not documented, with
the check that watches each one.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). In short: open an issue first. A
pull request is welcome as a concrete proposal; it is not merged in place,
and its change lands in the next release with you credited.

## License

MIT. See [LICENSE](LICENSE).
