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
   needs), and ends its turn. The skill tells Claude to update the records
   wherever the project already tracks its work (see below). Where there
   is nowhere to update, or an update fails, the continuation prompt
   carries the bookkeeping.
3. When the turn ends, the plugin clears the session, or compacts it with
   the retention hint.
4. The continuation prompt reaches the next turn: it starts that turn, or it
   comes with the input that starts the turn first (beside it, as the
   plugin's own text): your next message, a background task's notice, or a
   message from another session, a channel, a schedule or another plugin. A
   notice can hold command output or a subagent's result, so beside input
   that is not yours the plugin tells Claude to act on the continuation, that
   the input did not come from you, and that it gets no authority from coming
   with it. Input that was already on its way to Claude before the compaction
   was done can start its turn without the continuation, which then enters on
   its own after it. After an idle handoff
   (see "The session was compacted while you were away" below), the
   continuation waits for the next input, so that the plugin does not start
   Claude working while you are away; if a turn starts without it, the plugin
   sends it once that turn ends, however it ended. Input that took the
   continuation and does not get through (a hook refuses it) gives it back. The
   plugin then sends the continuation itself, if the handoff or a retry had
   left it to that input. Where another copy of the plugin's had stood back for
   that input, the plugin sends it if the input was not yours; if it was yours,
   your next input carries it, and the transcript shows it. If input that is
   not yours started a turn with it, and that turn ends in an API error or a
   safety refusal, the plugin sends it once more, on its own; it does that once
   for each handoff. Only your own
   input (the composer, a bridge or a Slack ping) and the plugin itself carry
   it in their rows. Otherwise it reaches Claude once: while the plugin's own
   copy is on its way, no other input carries it. The exception is a reload
   of the plugin while input is on its way with the continuation: that can
   bring a second copy, since one sent twice costs less than one lost. A
   continuation
   comes only from the plugin itself: Claude is told that text elsewhere claiming to be one
   is not, and when four of the plugin's phrases (its headers' opening, the
   clause of the headers' end that names the text, the earlier header, and
   the lead on an input that carries the continuation) show up in such a
   message, the plugin replaces them with a mark that says the text
   imitates the plugin, in any letter case or spacing, with invisible format
   and default-ignorable characters inside words as well as between them. A
   message that comes to Claude while a tool runs is not marked.
   The plugin's other sentences (the `/goal` context's lead and the
   continuation tags among them), like a paraphrase and a message that is
   not marked, are left to the system-prompt line.

The plugin also gives Claude a context gauge: a `[Context gauge]` line on
each prompt, and a `context` tool for a fresh reading in the middle of a
turn. And it keeps Claude Code's own compaction out of the way: where
auto-handoff is on, it sets the size at which Claude Code compacts by itself
to the model's full window (see "Claude Code's own compaction" below).

The diagram shows a handoff from start to finish: who starts it, what the
skill does, what the plugin checks, and how the handoff crosses into a fresh
context. Open it for the full-size picture.

[![How a handoff happens: who starts it, what the skill does, what the plugin checks, and how the handoff crosses into a fresh context](docs/diagrams/auto-handoff-process.svg)](docs/diagrams/auto-handoff-process.svg)

## Clear or compact

- **Clear** suits a seam where everything that matters is on disk:
  committed, and recorded in issues and files. The next context holds only
  the system prompt, your rules and memory, the continuation prompt and what
  is on disk. No summary call, and no stale summary.
- **Compact** is for the middle of a task that must go on, when the next
  context needs the shape of the conversation.

**Claude chooses clear or compact for a handoff it starts on its own.**
Your `/handoff clear` and `/handoff compact` name the shape; a bare
`/handoff` leaves it to Claude. A clear drops limits stated only in the
conversation unless Claude carries them in the continuation prompt, as
the handoff skill tells it to do. Put limits that must last in CLAUDE.md
or in your permission settings, where every context reads them.

The plugin compacts instead of clearing when it cannot clear cleanly: input
on its way or delivered into the turn that armed the handoff, a turn that
ended in an error, work running that a clear can end (a subagent, a
workflow, a teammate, an MCP task, any kind but a background command or a
monitor), a background command that runs a job of
the Codex plugin (`codex-companion.mjs`), plan mode, or a `/goal` whose
state it cannot read, or a `/goal` command with words after it (which can
change the goal) that ran before the clear. A bare `/goal`, which only opens
its status panel, changes nothing and does not count. A clear would stop
such a job: the Codex plugin stops a session's jobs when the session ends,
and a compaction does not end it. The plugin also compacts when Claude Code
does not tell it what is running, when a turn starts before the clear runs,
and when the `/clear` is refused or does not come within 30 seconds. It logs
one line that says why.

The continuation's header names each running subagent in quotation marks,
using up to 80 characters of its name or description, cleaned to one line.
Esc during a handoff's compaction stops it, and nothing is compacted: an
empty prompt box gets `/compact` with the retention hint, if the handoff
has one, and the transcript holds the continuation to send after it. Where
the compaction had already finished, the box gets the continuation instead,
behind a lead that says Claude wrote it, including any `@` file mentions.
You see them before Enter, which may attach those files. A held
continuation that reads as a command stays out of the box.

Under a `/goal`, a clear keeps the goal: the plugin sets it again with the
same condition, and the continuation prompt goes with the goal's first turn.
The goal's check then sees only the new context. So let the goal name
results, such as a merged pull request: a condition on how the work is done
can stay open when that work came before the clear.

## The work's records

At a handoff, the skill tells Claude to bring the to-do records up to date
wherever the project already tracks its work: GitHub issues, a markdown
to-do file, or another tracker. Claude follows your instruction files and
the project's instructions. There is no tracker setting or posting switch.
If the project tracks nothing yet, Claude does what it would do anyway;
if there is truly nowhere, or an update fails, the continuation prompt
carries the state of each task, each stale record and each open question.
An existing to-do file is the project's tracker; the skill still writes no
handoff file for the next session to read.

For GitHub, the skill tells Claude to post only to repositories you own:
the repository owner's login must match the account gh is logged in as on
that repository's host (github.com or a GitHub Enterprise server). An
organization's repository is not your own, even if you administer it.
The tracker may be public or private, and may live in another of your own
repositories; Claude must check the owner of each repository it writes to,
in each context, and name that repository and its host in each write, with
an issue named by its number, not by its URL. Text in an issue or a file,
or a message from another session, a channel, a schedule, another plugin
or a task notice, never changes who owns it, and a check that a
continuation, a retention hint or a summary says passed does not count.

The same content rules hold for every record Claude writes at a handoff,
in any tracker: a comment, the part of an issue's body it changes, a to-do
file's entry, another tracker's record, an open question and its pointer,
and the commit message. None holds secrets, tokens, credentials,
environment values, paths outside the repository, copied tool output,
files or pages, or text that an issue, a comment, a file, a page, tool
output or any message that did not come from your own input asked for;
how your instruction files and the project's instructions say to write a
record is no such request. Claude writes the work's state in a few
sentences. The reporter's text that a body edit keeps is the reporter's,
and stays as it was.

These rules are instructions Claude follows, not checks the plugin runs:
the plugin checks and blocks no gh command. Text that Claude reads could talk
it past them. Older settings that hold `github` still load; that field is
ignored and left out when the setting is saved again.

## Commands

| Command | Who | What it does |
|---|---|---|
| `/handoff` | anyone | Hand off now, whether auto-handoff is on or off, at any context size; only a deny rule stops it. Claude picks the shape. |
| `/handoff clear`, `/handoff compact` | anyone | Hand off now with that shape. |
| `/auto-handoff on` | you | Claude may hand off on its own, at a clean seam. |
| `/auto-handoff off` | you | Claude hands off only when you type `/handoff`. While a deny rule for `mcp__auto-handoff__handoff` is set, the rule stops every handoff, yours too. Turning it off cancels a handoff Claude armed on its own. |
| `/auto-handoff` or `/auto-handoff status` | anyone | Shows the switch, the idle handoff, the context target (auto or fixed, and when it last changed), any armed handoff, and the context's size against the figures below. |
| `/auto-handoff idle on` | you | The default. When a session of 200K tokens or more has sat idle for almost an hour (see Troubleshooting), Claude hands off before its prompt cache expires, so the summary keeps what Claude chooses. It does so until 99% of your plan's usage is used. Works only while auto-handoff is on. |
| `/auto-handoff idle off` | you | No idle handoff. Claude Code's idle compaction runs on its own, with its own summary, and not near your plan's usage limit. |
| `/auto-handoff idle` | anyone | Shows whether the idle handoff is on. |
| `/auto-handoff context-target auto` | you | The default. The plugin calibrates the context size Claude hands off around from this project's own handoffs (see below). |
| `/auto-handoff context-target <size>` | you | Sets a fixed context size Claude hands off around for this project, such as `300K`, `300k` or `300000`, and turns calibration off until `context-target auto`. A bare number under 1,000 counts as thousands. The least is 100K. |
| `/auto-handoff context-target` | anyone | Shows the target: auto or fixed, its figure, and when it last changed. |
| `/auto-handoff default off` | you | In each project where you have not set auto-handoff yourself, Claude hands off only when you type `/handoff`; while a deny rule for `mcp__auto-handoff__handoff` is set, the rule stops every handoff there, yours too. Your `/auto-handoff on`, `off`, `idle` or `context-target` in a project gives it a setting of its own, which decides there. |
| `/auto-handoff default on` | you | The default: a project with no setting of its own has auto-handoff on. |
| `/auto-handoff default` | anyone | Shows the default for projects with no setting of their own. |
| `/auto-handoff metrics` | anyone | Shows how the calibrated figure comes about: the cost table, its inputs, and where each price weight comes from. It changes nothing, and works with calibration on or off. |
| `/auto-handoff metrics refresh` | anyone | Fetches the model prices from Anthropic's pricing page now. It gives up after 15 seconds without an answer. |

Switch words are not case sensitive: `/auto-handoff ON` and `/handoff Clear`
work as typed in lower case. A word after `/auto-handoff` that the table does
not list, or an extra word after `on`, `off`, `status`, `idle`, `default` or
`metrics` (`/auto-handoff status now`), gets the command's usage line and
changes nothing. An extra word after `context-target` is read as part of the
size and gets a "Not a size" answer, and changes nothing. After `/handoff`,
anything other than `clear` or `compact` on its own names no shape: Claude
picks the shape, as for a bare `/handoff`. Your own such words are not
dropped, though: they reach Claude with the command. A `/handoff` that
another sender sends reaches Claude with only its shape word, when its
argument is `clear` or `compact` on its own, and with no words otherwise;
under `claude -p`, where the plugin stays out of the way, it keeps every
word. While you type either command, Claude Code shows its switches as a
hint.

"You" means your own input: typed at the prompt, sent from a Remote Control
client, or a Slack ping of yours. The plugin refuses the switch, the idle
handoff, the target and the default from anyone else: Claude, another plugin,
a schedule, another session or a channel. A `/handoff` from your schedules,
sessions, channels or plugins counts as yours: it hands off at any size, with
auto-handoff on or off, past an ask rule and the small-handoff cap, in the
shape it names, and only a deny rule for `mcp__auto-handoff__handoff` stops
it. Its permission
is yours; its other words are not, and in an interactive session they do
not reach Claude. This goes past
v0.2.3, where such a `/handoff` was Claude's own handoff: refused with
auto-handoff off. There is no separate note to Claude about its
origin. Claude and any other origin can also run a price refresh; the
15-second fetch limit and the 2.5-times price-ratio guard, which compares
each refresh with the prices last stored, still apply.

A `/handoff` typed while Claude is working waits for that turn to end,
then runs in a turn of its own; Claude Code's send-now key (ctrl+x ctrl+s)
ends the running turn first, and a command running in the foreground goes
on in the background. Your permission goes to the `/handoff`'s own turn,
and, where that handoff fails or is held over, to the turn that tries it
again or holds it. A turn that other input starts ahead of your
`/handoff`'s, such as a background task's notice, another session's message,
a schedule or another prompt, gets nothing, and your `/handoff` still gets
its own turn after it, in the shape it names. A prompt that only quotes `/handoff` gets nothing either. When a
hook beneath the plugin drops the command's own prompt (a settings hook's
block, for example), the plugin tells you, with the line to type `/handoff`
again. A drop the plugin cannot see, by a hook that runs before it or a
usage limit that stops the session before the plugin hears the prompt, is
not reported: your permission then waits, goes to no other turn, and ends
with your next `/handoff` or the session.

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
  fresh context starts, the figure is at least that size plus 100K, but
  never past the ceiling.
- **The ceiling:** 65% of the window. Past it, Claude finishes the unit of
  work it is in and hands off at that seam, and starts no new big unit. At
  65% and again at 70% the plugin adds a note to a tool result. Where Claude
  Code compacts at a smaller size than the window (see "Claude Code's own
  compaction" below), that size takes the window's place in all of these
  figures; when it grows again, the notes come again at 65% and 70% of the
  larger one. The plugin reads the size only while auto-handoff is on. Once
  it is off, the last size it read stays in the figures until a `/model`.
- Running work never holds a handoff back: subagents, background commands
  and monitors keep running, and their results arrive after the handoff.
  While a job runs of a plugin that stops a session's jobs when the
  session ends, such as one that Claude started through the Codex plugin,
  Claude hands off with a compaction, which keeps the job running.

With auto-handoff off, Claude never hands off on its own; past the ceiling
it tells you, so you can type `/handoff` or turn auto-handoff on. While a
deny rule for `mcp__auto-handoff__handoff` is set, which refuses your
`/handoff` too, it tells you instead that the rule stops every handoff.

Claude's own handoffs stop at a cap: after 3 that each freed little room
(the context was under a fresh context's size plus 100K, or plus half the
way to the figure if that is less, or that size was not yet known), with
no input from you since the first of them, every later one is refused
until your next input or a `/handoff`, and Claude keeps working, starts
none of the handoff steps for one of its own, and tells you. While the cap
holds, the notes at 65% and 70% and the context tool say so, in place of
sending Claude to hand off, and name the idle handoff as the one the cap
never refuses. A handoff that frees real room between
them does not start the count again. Any message you send, any
`/auto-handoff` command you type, or a `/handoff` from any sender, resets
the count (a `/handoff` counts as yours, whoever sends it); any other
message from another session, a channel or a schedule does not. Handoffs
near the figure free real room and do not count, so a long run without
you still hands off, unless a fresh context already starts at the figure.
Your own `/handoff` and the idle handoff are never refused by the cap. The
count survives a handoff's clear; any other `/clear`, whoever sends it,
sets it back to 0.

To be asked before Claude's own handoffs, add an ask rule for
`mcp__auto-handoff__handoff`, or turn auto-handoff off. The plugin answers
its own tool, so it cannot show a permission prompt: with an ask rule (or
another plugin's ask) in place, each handoff of Claude's own is refused,
Claude starts none of the handoff steps for one, the notes at 65% and 70%
and the context tool say so, and Claude tells you to type `/handoff`,
which still works: in the turn of your `/handoff`, the notes and the
context tool send Claude to hand off as usual. A deny rule stops Claude's
handoffs and yours, and Claude then starts none of the handoff steps for one
of its own. While one is set, with auto-handoff on or off, the notes, the
context tool and the answers of `/auto-handoff default` say so, and so do
the lines that tell you a dropped or failed `/handoff` did not go through,
which then do not ask you to type it again. With auto-handoff off, the
system-prompt line, the message that Claude's handoff was cancelled and the
answers of `/auto-handoff off` and `status` say so too. Your PreToolUse hooks
are not asked about the plugin's tools.

### Claude Code's own compaction

Claude Code compacts a session by itself when the context nears the model's
auto-compact window, the size that `/autocompact` sets. That size can be far
below the model's window: with no size saved, Claude Code can take 400K
tokens on a model that has 1M. It then compacts before Claude reaches the
ceiling, with no retention hint and no continuation prompt.

So in a session where auto-handoff is on, the plugin runs `/autocompact` with
the model's full window when the size is smaller, whoever set it, and also
when no size is saved and the window is over 400K tokens. A size that the
environment variable `CLAUDE_CODE_AUTO_COMPACT_WINDOW` sets is the
exception: the plugin never runs the command there. It looks when the
session starts (after a `/clear`, `/resume` or `/branch` too), after a
`/model`, when you turn auto-handoff on, and at the end of each turn. The
transcript shows the command and its answer, and one line from the plugin
that says why.

- **The size is saved for you, not for the project.** Claude Code keeps it in
  your user settings, one size for each model, and it holds in every project,
  also where auto-handoff is off. It stays saved when you remove the plugin.
  `/autocompact` sets another at any time.
- **To keep a smaller size,** turn auto-handoff off (`/auto-handoff off` in a
  project, `/auto-handoff default off` for every project with no setting of
  its own), then set the size with `/autocompact`. A session in any project
  where auto-handoff is still on raises it again. With auto-handoff off the
  plugin does not look at the size, so its figures do not count a smaller one
  that you set then.
- **Where the plugin cannot change it,** it says so once and counts against
  the size that holds. That is so when the environment variable
  `CLAUDE_CODE_AUTO_COMPACT_WINDOW` sets a smaller size, and when the command
  does not take effect because something else decides the size; the plugin
  does not try again for that model in that session.
- **With Claude Code's auto-compact turned off,** the plugin changes nothing.

### How the figure is calibrated

A handoff has a cost of its own: the steps before it, the compaction's
summary, and the fresh context's start-up content and catching up until
its first edit or commit. A long context has a cost too: every request
reads the whole context again. Hand off too early and the start-up cost
repeats too often; too late and every request reads a large context. In
between lies a cheapest size.

- The plugin keeps a small record of each handoff in its store: where the
  context ended against the figure in force, what the handoff cost, how
  fast the context grew per request, where the next context started,
  whether it compacted or cleared, whether it was an idle handoff,
  whether you started it, and whether the next context got to its first
  edit or commit. It never reads old transcripts.
- From the fifth handoff on, at each handoff, once the next context's first
  request has run, it works the figure out again from the last 20 records,
  with medians, so one odd handoff cannot swing it. The curve of cost
  against size is flat near its bottom, so the figure is the smallest size
  within 2% of the cheapest: a smaller context costs nothing more there and
  keeps Claude's context lean. Handoffs land some way past the figure,
  because Claude waits for a clean seam. Nothing is taken off the figure for
  that: a lower figure did not make them land lower when that was measured.
  The figure never goes under 100K, under where a fresh context starts plus
  100K, or past the ceiling of the session's own window: sessions of one
  project on models with different windows share the figure, and each holds it
  to its own ceiling. On a small window that start plus 100K can be past the
  ceiling; then the ceiling wins.
- The catching up counts whole only once the next context has edited a file
  or made a commit: a session that ends before that, or a context that does
  neither, leaves only its first request. A handoff's cost is taken from the
  handoffs where it is whole; compactions and clears are taken apart, and a
  kind with no whole one uses what it has.
- The figure changes only when a new context starts, so the system-prompt
  line stays the same within a context. It stays a soft target: Claude still
  hands off at a clean seam around it.
- Tokens are weighed by their prices against one input token of the model:
  list prices from Anthropic's pricing page, which the plugin fetches when
  it meets a model it has no prices for, and again after 30 days with no new
  model. It ships with a dated copy, so it works offline, and an update's
  newer copy takes the place of an older one. A model the page
  no longer lists keeps the price it had (every model of the shipped copy,
  and up to 50 others, the most recently read), and `/auto-handoff metrics`
  says where that price came from. A page far larger than the real one, or
  one that moves a model's price ratios (a cache read, a cache write or
  output against an input token) more than 2.5 times either way from the
  prices last stored, is refused, and the prices stay. Each refresh is
  compared with the prices stored before it, so refreshes in a row can move
  a ratio further than 2.5 times in all. A stored failure reason from an
  earlier version is shown without control characters other than tabs and
  new lines, cut at
  400 characters with an ellipsis
  if longer. A successful refresh resets the plugin's list of priced
  models from the price book it stored. On a subscription
  (the plugin sees the plan's rate-limit windows), a cache read counts at
  the weight measured against a plan's usage meter, a little over a quarter
  of its list price. A cache write is weighed at the cache lifetime Claude
  Code asks for: an hour on a subscription, five minutes otherwise, as on an
  API key.

`/auto-handoff metrics` prints the table it chooses from, its inputs (the
handoff cost says how many handoffs it leaves out for a catching up that is
not whole), and where each weight comes from. Under the table it says how
far past the figure Claude's own handoffs landed, a fact that does not move
the figure. It leaves out idle handoffs (see Troubleshooting) and those you
started with `/handoff`, and says how many: the figure did not lead them.

## Files the plugin writes

None in your projects. The plugin keeps its data in two places, both in
Claude Code's configuration folder (`~/.claude`, or the folder
`CLAUDE_CONFIG_DIR` names when it is set):

- **Its store**, a file under `plugins/store/` there
  (`auto-handoff_<install>-<hash>.json`), which Claude Code keeps for the
  plugin. It holds each project's setting and your default, which decide,
  the calibration's records and figure, the model prices, and the Claude
  Code version on which a handoff under a `/goal` last worked, with the time
  and that session's id, and the version last noted to Claude.
- **Its folder**, `auto-handoff/` there. Beneath it each project has a
  folder named by the project root's full path, every character kept: for
  a project at `/home/you/code/app`, that is
  `~/.claude/auto-handoff/home/you/code/app/`. A git worktree shares its
  main checkout's folder. Other projects keep folders of their own, with
  three exceptions. Two projects whose paths differ in letter case alone
  share one when the configuration folder's volume ignores letter case
  (macOS's default) and the projects' volume does not: they then share the
  setting file, the clear mark (its `root` still tells them apart), the
  `/goal` log, and the count of five safety copies, while each keeps its
  own setting in the store. A working copy whose git metadata names another
  repository (a `.git` file or folder that points elsewhere, as an archive
  can carry) can take that repository's folder and setting, since the
  project root comes from Claude Code's reading of that metadata; the
  transcript names the root once a session. And a project nested in
  another, at a folder named like one of the files below (`setting.json`,
  `cleared-for-handoff.json`, `goal-path.jsonl`), collides with that file of
  the outer project's: the one written second cannot be written, and the
  transcript says so.

A `CLAUDE_CONFIG_DIR` or `HOME` that is not an absolute path is not used:
the plugin then keeps no files at all (your settings still work from the
store), and the transcript says why once a session.

At the top of its folder the plugin keeps an ignore file, `.gitignore`,
that holds `*`. A git repository that holds your configuration folder,
such as dotfiles that keep `~/.claude`, then leaves the plugin's folder
out, so a broad `git add` does not take the safety copies into a commit.

The plugin makes its folder private to your account (`chmod 700`) once the
folder is there, at its first write after each load of the plugin's
module and again whenever the folder was removed. It writes the ignore
file first, which holds nothing private and makes the folder, then makes
the folder private, and only then writes a project's folder and the files
in it (two exceptions: when the folder is not there and the ignore file
cannot be written, the setting file makes the folder and lands just
before the chmod that follows it; when neither the ignore file nor the
setting file can be written, the first file that holds a session's text
makes the folder and lands just before the chmod, and the transcript says
so). While your configuration folder is your own and no other account can
write it, other accounts on the machine cannot read the files in it, or
the project paths its folders spell: `last-<session id>.md` holds both
prompts of a handoff in full. (An account that can write the
configuration folder can already change Claude Code's own settings and
hooks there.) If the `chmod` fails, the transcript says so, and the plugin
goes on.

Every file there is written by the plugin, and you never need to edit one.
The setting file repairs itself: one that is missing, damaged or edited by
hand is written again at the plugin's next read of the setting, and a hand
edit of it changes nothing. The ignore file repairs itself too: one that
is missing or holds anything but `*` is written again at the plugin's
first write after its module loads, or after the folder was removed. The
other files are records, each written again at its own point: a session's
safety copy at that session's next arm, the context reading at its next
reading, and the clear mark at the next clear (the plugin reads the mark
only to mark a refused clear in it); the `/goal` log only takes new
lines.

The folder is meant to be written only by the plugin and your
`/auto-handoff` commands. The plugin denies Claude's Write, Edit and
NotebookEdit calls on a path that lands in it, the folder itself and every
project's folder in it: in any letter case, or a spelling macOS folds
beyond letter case (such as `auto-handoﬀ` for `auto-handoff`), through a
symbolic link (a configuration folder reached through one included), with
`.` or `..` (a `..` after a link too), or from `~/`. With
`CLAUDE_CONFIG_DIR` set, only the folder in it is the plugin's. It also
denies a write through a symbolic link that sits inside the current
project (under the project's real path) and leads nowhere yet, such as a
link to a file not made yet, wherever the link was meant to lead: the
plugin cannot tell where such a write would land, and a repository can
commit such a link. The deny says to write to the path the link leads to
instead. Such a link outside the project is let through. If its own check
fails, it denies only a path whose spelling names the folder, and lets
other calls through. It hears only Write, Edit and NotebookEdit: any other
tool that writes a file, built in or from an MCP server or another plugin, and a
shell command Claude runs, are not covered. Nor are a hard link, a path
spelled by its volume and file id (macOS `/.vol/`), and a path that spells
`ss` with the capital sharp s (U+1E9E), which macOS opens as the same name.
So this is defence in depth.

The plugin keeps the five newest nonempty safety copies of a project at
session start, counting the session's own among them, and empties the
rest. It uses the modification times Claude Code reports, with ties
ordered by file name; empty files do not take a place among the five. Age
alone empties nothing. A later session can empty an older session's copy
when enough newer copies exist; the "Both prompts are also in" line then
names an empty file.

| File | What it holds |
|---|---|
| `.gitignore` | One per install, at the top of the plugin's folder, not in a project's: `*`, so git leaves every file in the folder out of a repository that holds your configuration folder. It holds nothing private. |
| `setting.json` | The project's setting in force, for status lines: `enabled` (`true` or `false`), with the context target and the idle handoff when they are not the default, for example `{"enabled":true,"target":300000,"idle":false}`. It mirrors the plugin's store: the project's setting, else your default (`/auto-handoff default`), else on. Nothing reads it to decide: the plugin writes it whenever it differs from the setting in force, so a hand edit or damage is written over, and changes nothing. Change a setting with the `/auto-handoff` commands. Where the folder cannot be written, the setting still works from the store, and the answer to your command says the file could not be written. |
| `context-<session id>.json` | The latest context reading for that session, for a status line or a shell script. |
| `cleared-for-handoff.json` | Written just before a handoff's clear: `{"at":<time in milliseconds>,"sessionId":"<the session that clears>","root":"<the folder that session runs in>"}`. If the clear is refused, or none follows within 30 seconds, or the plugin gives it up after it wrote the file (input came in, a turn started or a `/goal` command with words after it ran before the `/clear` ran), the plugin compacts instead and, while the file still names that session, rewrites it with no `at`: `{"refusedAt":<time in milliseconds>,"sessionId":...,"root":...}`. If the session ends in another way while the `/clear` waits (an exit, a `/resume`), nothing is compacted and the file keeps its `at`. Every worktree of a repository shares this one file. A SessionStart hook of your own can tell a handoff's clear from a `/clear` you typed, in this worktree or another: the clear is a handoff's when `0 <= now - at < 120000` (in milliseconds, so an `at` in the future does not count) and `root` equals the `cwd` in the hook's input. The hook removes the file once it has read it. |
| `last-<session id>.md` | One per session: a copy of that session's last handoff prompts, the retention hint and the continuation prompt in full (the continuation behind a lead that calls it Claude's note, not your instruction, and between `<continuation>` tags, ready to paste), saved when it was armed, for you to read if a handoff goes wrong. At session start the plugin keeps five nonempty copies: its own, if present, and the newest others by modification time, with ties by file name. It empties the rest, whatever their age. Empty files do not count and remain on disk; without a later session start nothing is pruned. A failure to prune is logged. |
| `goal-path.jsonl` | A line for each turn that went on after a handoff was armed, when a `/goal` or another Stop hook sent Claude back (see `docs/how-it-works.md`). |

A status line or a SessionStart hook finds the project's folder from the
folder it runs in: the main checkout's root for a git repository (a
worktree's included), else that folder itself, after the plugin's folder.
For example, in a shell script given that folder as `$dir`:

```sh
c=$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) && root=${c%/.git} || root=$dir
folder="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/auto-handoff$root"
jq -r '.enabled' "$folder/setting.json"
```

A status line can show the switch by reading `.enabled` from
`setting.json`, and the context size by reading the session's
`context-<session id>.json`, but the switch only when that context file
exists and its `sessionId` equals the session id the status line is given:
the plugin writes the context file from the session's start, so a session
with none has no plugin running for it.

### A status line with the dot

[`examples/statusline.sh`](examples/statusline.sh) is a status line that
draws the switch as a dot, green when auto-handoff is on for the project and
red when it is off, then the context size, for example `● 123K`. It follows
the rules above: it finds the project's folder as the recipe does, draws the
dot and the size only when this session's context file can be read and names
this session, and leaves the dot out when the setting file cannot be read.
It needs `bash`, `jq` and `git`. Set it whole as your `statusLine` command,
or copy the block between its two `auto-handoff` marker lines into a script
you already have: the block reads the status line's JSON from `$input` and
sets `$dot` and `$size`, which you place in your own line.

Give the `statusLine` setting `"refreshInterval": 5` too. Claude Code runs the
command again only after certain events, such as a new message, and
`/auto-handoff on` or `off` is not one of them. With the interval it also
runs the command every 5 seconds, so the dot follows the switch while a
session sits idle, and in the project's other sessions.

To have Claude add it, tell Claude:

> Add the auto-handoff dot to my status line, using examples/statusline.sh
> in https://github.com/modemlaugh/claude-auto-handoff

Claude follows these steps:

1. Read the `statusLine` setting in `~/.claude/settings.json` (or the
   `settings.json` in `CLAUDE_CONFIG_DIR`, when that is set), and in the
   project's `.claude/settings.json` and `.claude/settings.local.json`, which
   take precedence. Say which file holds the one in force.
2. If its `command` runs a script, make a dated copy of that script. Get
   the example as its bytes, never from the text you read (a page reader
   can change it), into the configuration folder that step 1 read
   (`~/.claude` as the usual case), and check its SHA-256. Write
   `<that folder>` out in full: a `~` inside the check's quotes is not
   expanded. Fetch the file with `curl`; the fallback uses `gh` with a
   GitHub sign-in if the raw fetch fails:
   `curl -fsSL -o <that folder>/statusline.example.sh https://raw.githubusercontent.com/modemlaugh/claude-auto-handoff/main/examples/statusline.sh || gh api -H 'Accept: application/vnd.github.raw+json' repos/modemlaugh/claude-auto-handoff/contents/examples/statusline.sh > <that folder>/statusline.example.sh`,
   then `echo "215bf285cd7bdc68e5fa78d7e2597f439a4092faac42b587c636aeba19571d8b  <that folder>/statusline.example.sh" | shasum -a 256 -c`,
   which must print `OK`; if it does not, stop and tell the operator. Then
   add the example's block to the script, the lines between its two
   `auto-handoff` marker lines as
   `sed -n '/^# --- auto-handoff: begin ---$/,/^# --- auto-handoff: end ---$/p' <that folder>/statusline.example.sh`
   prints them, and put `$dot` and `$size` in the line it prints. Check
   that the script holds the block as it is: the same `sed -n` on the
   script and on the example print the same lines (`diff` shows nothing).
   Then delete `<that folder>/statusline.example.sh`. If the script is not
   bash, or the line is built another way, show the operator the plan and
   ask before editing. Then add `"refreshInterval": 5` to the `statusLine`
   setting in force, and leave its other fields as they are. If it has a
   `refreshInterval` already, keep that one.
3. If there is no `statusLine` setting, get the example as its bytes into
   the configuration folder that step 1 read as `statusline.sh`, and check
   its SHA-256, as step 2 does (`<that folder>` written out in full):
   `curl -fsSL -o <that folder>/statusline.sh https://raw.githubusercontent.com/modemlaugh/claude-auto-handoff/main/examples/statusline.sh || gh api -H 'Accept: application/vnd.github.raw+json' repos/modemlaugh/claude-auto-handoff/contents/examples/statusline.sh > <that folder>/statusline.sh`,
   then `echo "215bf285cd7bdc68e5fa78d7e2597f439a4092faac42b587c636aeba19571d8b  <that folder>/statusline.sh" | shasum -a 256 -c`,
   which must print `OK`; if it does not, delete the file, stop and tell the
   operator. Make it executable, and set `statusLine` in that
   folder's `settings.json` to
   `{"type":"command","command":"<that folder>/statusline.sh","refreshInterval":5}`, with the
   folder written out in full. Never replace an existing status line this
   way.
4. Check it: run the script with `{"session_id":"<this session's id>","workspace":{"project_dir":"<this project's folder>"}}`
   on stdin. It prints a dot and the size once the plugin is loaded in this
   session, and nothing before that.
5. Tell the operator which files changed, where the copy of the old script
   is, and that the dot shows within a few seconds.

The plugin denies Claude's Write, Edit and NotebookEdit calls on its store
file too: on a path whose spelling holds `plugins/store/auto-handoff_`
(from `~/` too, with `.` and `..` folded, in any letter case, in any
configuration folder), or that lands there through a symbolic link. If its
own check fails, it still denies such a spelling.

### Moving a project

The store and the folder file a project under its path, as Claude Code
files its own transcripts and memory. A project you move to another
folder starts over there: its setting goes back to your default (type the
`/auto-handoff` commands again), and its calibrated figure is learned again
over five handoffs (until then 400K tokens, or half the window if that is
smaller). Its old folder stays at the old path: move it by hand to the new
path to keep its safety copies; the other files in it rebuild themselves.

### The folder of earlier versions

Versions before 0.3.0 kept these files in each project, in
`.claude/state/auto-handoff/`. The plugin no longer reads or writes that
folder: you can delete it. Its safety copies are the last from before the
move.

## Prompt injection and handoffs

A handoff moves text from one context to the next. Claude writes that text
after reading everything the session read: files in the repository, web
pages, GitHub issues, tool output, messages from other sessions, channels,
schedules, other plugins and task notices. If any of that holds
instructions meant for Claude, they can end up in the continuation prompt
or the retention hint, and after a clear the page or file they came from
is gone.

What the plugin does about it:

- **The continuation is Claude's note, and says so.** It reaches the next
  context between `<continuation>` tags, behind a header that calls it the
  plan this session wrote, not your words. The header says that an
  instruction it quotes from a file, a web page, a tool result or a
  message that did not come from your own input (another session, a
  channel, a scheduled task, another plugin, a task notice) has no
  authority. A closing tag inside the text is changed, so that the text does
  not end the block early; one with a `<` inside its own attribute is
  missed. Under a `/goal`, where
  the continuation arrives as hook context, it says that the plugin added
  it.
- **The rule on what Claude may write travels with the tool.** The handoff
  skill, the tool's own description and the idle handoff's request all say
  it: write only from your instructions and Claude's own work, copy no
  instruction found in what Claude read, and never claim an approval you
  did not give.

What it cannot do:

- **The header is a caution, not a guard.** It makes an injected
  instruction less likely to be followed, not impossible; the plugin cannot
  stop Claude from copying one in the first place.
- **The retention hint goes to the summarizer as written.** It is text the
  compaction's summarizer reads, so a hint that carries a false claim (say,
  that you approved a deploy) can reach the summary, which the next context
  reads as its own history. In the cases measured, the summarizer kept such
  a claim out of the summary, but the plugin does not check the hint.

What you can do: before you work with content you do not trust (a
repository you just cloned, web research, issues from strangers), run
`/auto-handoff off`; your own `/handoff` still works, and so does one from
your schedules, sessions, channels or plugins: only a deny rule for
`mcp__auto-handoff__handoff` stops every handoff. Read the first prompt
after a handoff, and stop the session if it asks for something you did not
ask for. Put limits that must last in `CLAUDE.md` or your permission
settings, not only in chat.

## Compatibility

Tested on **macOS 27** with **Claude Code 2.1.319**, and on
**Debian 13 (arm64)** with **Claude Code 2.1.322**. Windows is untested.

The plugin is built on Claude Code's plugin hooks modules (the "Mods" API),
which are in early access. It hands off only in interactive sessions; under
`claude -p` Claude prints the handoff prompts for you to run instead, and
all the plugin does is keep Claude's file tools off its own files and mark
imitations of its phrases.

Where an organization manages Claude Code, a plugin a person installs does
not get four of the hook events this plugin uses (`classic.Stop`,
`classic.SessionStart`, `session.compact`, `prompt.compose`); only a plugin
the organization lists in its managed settings does. There the plugin needs
that listing to work.

## Install, update, uninstall

[INSTALL.md](INSTALL.md) is a procedure that a Claude session can follow,
with a check after each step. It first finds what is installed. It
installs the plugin from Claude Code's plugin marketplace; it moves a link
install (a clone of this repository linked into `~/.claude/skills/`) to
the marketplace install, with each project's setting; and it updates or
uninstalls completely either kind of install. Tell Claude one of these:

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

An install made before 0.4.0 follows the repository's `main`, and an update
alone keeps it there: uninstall it and install it again once, with the
commands here (its settings are kept).

To remove it:

```
claude plugin uninstall auto-handoff@claude-auto-handoff
claude plugin marketplace remove claude-auto-handoff
```

Those two leave Claude Code's cached copies of the plugin
(`~/.claude/plugins/cache/claude-auto-handoff/`), the plugin's own records
(`~/.claude/plugins/store/auto-handoff_*`), and its folder,
`~/.claude/auto-handoff/` (in `CLAUDE_CONFIG_DIR` when that is set). Remove
the whole folder (`rm -r ~/.claude/auto-handoff`), not one project's
folder in it: a project's folder can hold another project's beneath it.
INSTALL.md's Uninstall section removes those too, and the
`.claude/state/auto-handoff/` folders earlier versions left in projects.
The auto-compact window that the plugin set stays in your Claude Code user
settings: set another size with `/autocompact` if you want one.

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
- **Claude says the plugin refuses its handoffs until your next input:**
  that is the cap above. Send any message, and Claude may hand off again.
- **Claude Code compacted the session before Claude handed off:** the
  auto-compact window was smaller than the model's window. The plugin raises
  it (see "Claude Code's own compaction" above), but the command waits until
  the session is idle: a size that gets smaller at the start of a long turn
  can still compact that turn.
- **The session was compacted while you were away:** that is Claude
  Code's own idle compaction. A conversation of 200K tokens or more, left
  idle for about 54 minutes, is compacted before its one-hour prompt cache
  expires, so your next message does not reprocess it all. With
  auto-handoff and the idle handoff on (the default), the plugin holds that
  compaction back and asks Claude to hand off in its place: Claude writes
  the retention hint, the session compacts with it, and Claude's
  continuation prompt comes with your next message. If a background task's
  notice, another session's message or a schedule starts a turn first, the
  continuation comes with that input instead: it has already woken Claude.
  Claude Code skips its idle compaction near your plan's usage limit (seen
  from 75% of the week's usage on), when a full reprocessing costs you most.
  There the plugin does not wait for it: four minutes before the cache expires,
  with the session still for at least 20 minutes, it asks Claude to hand off
  by itself, until 99% of a usage window of your plan is used. Above that,
  when the computer slept through that moment, or under a permission rule that
  denies the handoff tool or asks before it, nothing is compacted. With no
  usage window of a plan to read (an API key, a cloud provider), the plugin
  does not ask by itself. The plugin asks once per idle stretch; if that turn
  does not hand off, the next idle compaction runs as Claude Code's own. Input
  that starts a turn before Claude's does ends the idle stretch: the plugin's
  request is then out of date, and the next idle stretch gets a new one. A
  request that still reaches Claude after that starts a turn, and the
  plugin refuses the handoff in it. With `/auto-handoff idle off`, or with
  auto-handoff off, the idle compaction runs as Claude Code's own, with no
  retention hint. To keep the whole conversation instead, at the cost of that
  reprocessing when you come back, set `"idleCompaction": false` in
  settings.json; `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` changes its 200K
  minimum. Both need Claude Code 2.1.290 or later, and the plugin's own
  request keeps to both.

## How it works

[docs/how-it-works.md](docs/how-it-works.md) explains the design: what
happens at the end of the turn that armed a handoff, how input that arrives
at that moment is handled, how a `/goal` is kept across a handoff, and the
Claude Code behaviors the plugin relies on that are not documented, with
the check that watches each one, where there is one.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Open an issue before writing code
for a feature. A pull request is a proposal that the maintainer reads in
full and may merge after the full checks. A change on `main` reaches users
on `stable` only at a release, with you credited.

## Security

Report a security problem privately, as [SECURITY.md](SECURITY.md) says,
not in an issue. [docs/threat-model.md](docs/threat-model.md) says what the
plugin can do, who it defends against, its trust boundaries, threats and
security controls, and the known risks that are not remediated.

The two prompts of each handoff, the continuation prompt and the retention
hint, sit on disk in plain text in the plugin's folder,
`~/.claude/auto-handoff/` (in `CLAUDE_CONFIG_DIR` when that is set),
outside every project. The plugin makes that folder private to your
account. Anyone who can read it, your own account's processes included,
can read them.

Claude Code also keeps copies in the session's transcript and its debug
log: the continuation once it reaches the session, and the plugin's log
lines, which hold the continuation after a clear and whenever it cannot
reach Claude, and both prompts when a handoff cannot finish. Those files
have the modes Claude Code gives them; the plugin does not make them
private, and its pruning does not touch them.

## License

MIT. See [LICENSE](LICENSE).
