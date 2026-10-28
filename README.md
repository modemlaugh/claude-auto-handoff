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
   needs), and ends its turn. Claude posts the records to GitHub issues
   only in a repository you own; anywhere else, the continuation prompt
   carries them.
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
| `/auto-handoff` or `/auto-handoff status` | anyone | Shows the switch, the idle handoff, the context target (auto or fixed, and when it last changed), any armed handoff, and the context's size against the figures below. |
| `/auto-handoff idle on` | you | The default. When Claude Code is about to compact the session because it has sat idle (see Troubleshooting), Claude hands off instead, so the summary keeps what Claude chooses. Works only while auto-handoff is on. |
| `/auto-handoff idle off` | you | Claude Code's idle compaction runs on its own, with its own summary. |
| `/auto-handoff idle` | anyone | Shows whether the idle handoff is on. |
| `/auto-handoff context-target auto` | you | The default. The plugin calibrates the context size Claude hands off around from this project's own handoffs (see below). |
| `/auto-handoff context-target <size>` | you | Sets a fixed context size Claude hands off around for this project, such as `300K`, `300k` or `300000`, and turns calibration off until `context-target auto`. A bare number under 1,000 counts as thousands. The least is 100K. |
| `/auto-handoff context-target` | anyone | Shows the target: auto or fixed, its figure, and when it last changed. |
| `/auto-handoff metrics` | anyone | Shows how the calibrated figure comes about: the cost table, its inputs, and where each price weight comes from. It changes nothing, and works with calibration on or off. |
| `/auto-handoff metrics refresh` | anyone | Fetches the model prices from Anthropic's pricing page now. |

"You" means the operator at the keyboard: the plugin refuses the switch, the
idle handoff and the target when Claude or another plugin sends the command.

## When Claude hands off on its own

With auto-handoff on, Claude reads these figures from a line the plugin adds
to the system prompt. They are guidelines; Claude's judgment of the work
decides the moment.

- **The figure:** past it, a clean seam is a good time to hand off. With
  `context-target auto` (the default), the plugin calibrates it from this
  project's own handoffs, as below; until then it is 400K tokens of
  context, or half the window if that is smaller. A fixed context target
  replaces it, but never past the ceiling. A fresh context is not empty
  (system prompt, rules, memory), so once the plugin has measured where a
  fresh context starts, the figure is at least that size plus 100K.
- **The ceiling:** 65% of the window. Past it, Claude finishes the unit of
  work it is in and hands off at that seam, and starts no new big unit. At
  65% and again at 70% the plugin adds a note to a tool result.
- Running work never holds a handoff back: subagents, background commands
  and monitors keep running, and their results arrive after the handoff.

With auto-handoff off, Claude never hands off on its own; past the ceiling
it tells you, so you can type `/handoff` or turn auto-handoff on.

### How the figure is calibrated

A handoff has a cost of its own: the steps before it, the compaction's
summary, and the fresh context's start-up content and catching up until
its first edit. A long context has a cost too: every request reads the
whole context again. Hand off too early and the start-up cost repeats too
often; too late and every request reads a large context. In between lies
a cheapest size.

- The plugin keeps a small record of each handoff in its store: where the
  context ended against the figure in force, what the handoff cost, how
  fast the context grew per request, where the next context started,
  whether it compacted or cleared, whether it was an idle handoff, and
  whether you started it. It never reads old transcripts.
- From the fifth handoff on, at each handoff, once the next context's first
  request has run, it works the figure out again from the last 20 records,
  with medians, so one odd handoff cannot swing it. The curve of cost
  against size is flat near its bottom, so the figure is the smallest size
  within 2% of the cheapest: a smaller context costs nothing more there and
  keeps Claude's context lean. Handoffs land some way past the figure,
  because Claude waits for a clean seam, so the figure is set that far
  below, by the median gap. An idle handoff (see Troubleshooting) lands
  where the context stood when the session went idle, not past the figure,
  so it counts toward everything but that gap; so does a handoff you
  started with `/handoff`, which lands where you chose. When none of the
  last 20 handoffs was led by the figure, no gap is subtracted. The figure
  never goes under 100K, under where a fresh context starts plus 100K, or
  past the ceiling of the session's own window: sessions of one project on
  models with different windows share the figure, and each holds it to its
  own ceiling. On a small window that start plus 100K can be past the
  ceiling; then the ceiling wins.
- The figure changes only when a new context starts, so the system-prompt
  line stays the same within a context. It stays a soft target: Claude still
  hands off at a clean seam around it.
- Tokens are weighed by their prices against one input token of the model:
  list prices from Anthropic's pricing page, which the plugin fetches when
  it meets a model it has no prices for, and again after 30 days with no new
  model. It ships with a dated copy, so it works offline. A model the page
  no longer lists keeps the price it had, and `/auto-handoff metrics` says
  where that price came from. On a subscription
  (the plugin sees the plan's rate-limit windows), a cache read counts at
  the weight measured against a plan's usage meter, a little over a quarter
  of its list price.

`/auto-handoff metrics` prints the table it chooses from, its inputs (the
landing gap says how many handoffs it is taken over, and how many idle ones
and how many of yours it leaves out), and where each weight comes from.

## Files the plugin writes

In each project, under `.claude/state/auto-handoff/`. The folder holds its
own `.gitignore`, so git ignores everything in it.

| File | What it holds |
|---|---|
| `setting.json` | The switch, the context target and the idle handoff, for example `{"enabled":true,"target":300000,"idle":false}`. With no file, auto-handoff and the idle handoff are on. |
| `switch.json` | The switch as the plugin last read it, for a status line. |
| `context-<session id>.json` | The latest context reading for that session, for a status line or a shell script. |
| `cleared-for-handoff.json` | Written just before a handoff's clear: `{"at":<time in milliseconds>,"sessionId":"<the session that clears>","root":"<the folder that session runs in>"}`. If the clear is refused, or none follows within 30 seconds, the plugin compacts instead and, while the file still names that session, rewrites it with no `at`: `{"refusedAt":<time in milliseconds>,"sessionId":...,"root":...}`. Every worktree of a repository shares this one file. A SessionStart hook of your own can tell a handoff's clear from a `/clear` you typed, in this worktree or another: the clear is a handoff's when `at` is under two minutes old and `root` equals the `cwd` in the hook's input. The hook removes the file once it has read it. |
| `last-<session id>.md` | A copy of the last handoff's retention hint and continuation prompt, saved when it was armed, for you to read if a handoff goes wrong. |
| `goal-path.jsonl` | A line for each turn that went on after a handoff was armed under a `/goal` (see `docs/how-it-works.md`). |

A status line can show the switch by reading `switch.json` and the context
size by reading the session's `context-<session id>.json`.

The calibration's records and figure, and the model prices, are kept in
the plugin's own store, not in the project: a file under
`~/.claude/plugins/store/`.

## Compatibility

Tested on **macOS 26 (Tahoe)** with **Claude Code 2.1.306**. Linux and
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

[INSTALL.md](INSTALL.md) is a procedure that a Claude session can follow,
with a check after each step. It first finds what is installed, then
installs, updates or uninstalls completely, for either kind of install: a
clone of this repository linked into `~/.claude/skills/`, or Claude Code's
plugin marketplace. Tell Claude one of these:

> Install the auto-handoff plugin by following INSTALL.md in
> https://github.com/modemlaugh/claude-auto-handoff

> Update the auto-handoff plugin by following INSTALL.md in
> https://github.com/modemlaugh/claude-auto-handoff

> Uninstall the auto-handoff plugin completely by following INSTALL.md in
> https://github.com/modemlaugh/claude-auto-handoff

To use the plugin marketplace by hand instead:

```
claude plugin marketplace add modemlaugh/claude-auto-handoff
claude plugin install auto-handoff@claude-auto-handoff
```

Installed this way, the skill's command is named `auto-handoff:handoff`;
typing `/handoff` runs it. To update it, refresh the marketplace, update
the plugin, then restart Claude Code to apply it:

```
claude plugin marketplace update claude-auto-handoff
claude plugin update auto-handoff@claude-auto-handoff
```

To remove it:

```
claude plugin uninstall auto-handoff@claude-auto-handoff
claude plugin marketplace remove claude-auto-handoff
```

Those two leave Claude Code's cached copies of the plugin
(`~/.claude/plugins/cache/claude-auto-handoff/`), the plugin's own records
(`~/.claude/plugins/store/auto-handoff_*`) and each project's
`.claude/state/auto-handoff/` folder. INSTALL.md's Uninstall section
removes those too.

Not sure which install you have? `claude plugin list` lists a marketplace
install as `auto-handoff@claude-auto-handoff`, and a link install as
`auto-handoff@skills-dir`, with the path of its link (or, when a
marketplace install is also there, as `handoff@skills-dir`, not loaded).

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
- **The session was compacted while you were away:** that is Claude
  Code's own idle compaction. A conversation of 200K tokens or more, left
  idle for about 54 minutes, is compacted before its one-hour prompt cache
  expires, so your next message does not reprocess it all. With
  auto-handoff and the idle handoff on (the default), the plugin holds that
  compaction back and asks Claude to hand off in its place: Claude writes
  the retention hint, the session compacts with it, and Claude's
  continuation prompt comes with the next input: your next message, or a
  background task's notice if that comes first. The plugin asks once per
  idle stretch; if that turn does not hand off, the next idle compaction
  runs as Claude Code's own. Input that starts a turn before Claude's does
  ends the idle stretch: the plugin drops its request, and the next idle
  compaction asks again. With `/auto-handoff idle off`, or
  with auto-handoff off, the idle compaction runs as Claude Code's own,
  with no retention hint. To keep the whole conversation instead, at the
  cost of that reprocessing when you come back, set `"idleCompaction":
  false` in settings.json; `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` changes
  its 200K minimum. Both need Claude Code 2.1.290 or later.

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
