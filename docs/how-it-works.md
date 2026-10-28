# How auto-handoff works

This is the design, for someone who wants to change the plugin. The README
says what the plugin does for a user; this file says how, and which Claude
Code behaviors it depends on that Claude Code does not document.

## The pieces

| Piece | File | Role |
|---|---|---|
| Hooks module | `handoff/hooks/register.ts` | Everything at run time: the tools, the commands, the crossing, the gauge. |
| Skill | `handoff/SKILL.md` | What Claude does to hand off: bring the records up to date, write the prompts, call the tool, end the turn. Typed as `/handoff`. |
| State contract | `handoff/types/index.d.ts` | The types of the session state the module keeps. |
| Tests | `handoff/tests/*.test.ts` | Unit tests on Claude Code's test engine (`claude plugin test handoff`). They are split by behavior into small files, with helpers that several files use in a `*-shared.ts` module: for each planted bug, the mutation gate runs only the file of the test named for it, so a smaller file makes the gate faster. |
| Mutation list | `handoff/tests/mutations.txt` | One planted bug per line, and the test that must catch it. |

The module registers two tools, `mcp__auto-handoff__handoff` and
`mcp__auto-handoff__context`, and two commands, `/handoff` (the skill) and
`/auto-handoff`. It answers its own tools, which skips Claude Code's
permission system, so each tool asks `$.tool.check` first and obeys a deny.
In a session with no person at the prompt (`claude -p`, the SDK) the module
does nothing.

## Arming, and the crossing

The tool only **arms** a handoff: Claude Code cannot compact or clear while a
turn runs, and the model is still inside its tool call when the tool
answers. The call carries the shape (clear or compact), the retention hint
(what the compaction summarizer must keep, at most 4,000 characters) and the
continuation prompt (no length cap: after a clear it is all the next context
gets). A second call in the same turn replaces the first.

When the main turn that armed the handoff ends normally, the handoff
**crosses**:

- **Compact:** the module compacts the session with the retention hint, then
  sends the continuation as the next prompt, behind a fixed header ("You are
  on the other side of a handoff..."). The header also keeps a continuation
  from ever starting with `/` or `!`.
- **Clear:** the module requests `/clear`, and the cleared conversation gets
  the continuation as its first prompt. Under a `/goal`, the module sets the
  goal again with the condition from the transcript's latest goal record,
  and the continuation goes with the goal's first turn.

A clear compacts instead when the module cannot see that nothing a clear
would lose is at stake: input on its way, a prompt typed into the arming
turn, delegated work running (a subagent, a workflow, a teammate, an MCP
task, any kind the module does not know; background shells and monitors
survive a clear), plan mode, a `/goal` whose state it cannot read, or a
`/clear` that does not end the session within 30 seconds. It logs one line
that says why, and the continuation's header says so too.

## Input that arrives at the crossing

Other input can be queued as the arming turn ends: a background task's
notification, a prompt the operator typed. Claude Code dequeues it at the
turn's end, ahead of the module's compaction, and it starts a turn first.
The module handles both orders:

- If that input starts the first turn after the compaction, the row of that
  input carries the continuation as an added text block, with a lead that
  tells Claude to act on it. The module's own queued copy is then dropped
  when it comes up, as a spare. The row claims the continuation before it
  is changed, so of two rows stored at once only one carries it. If the
  claiming row is not stored, the claim is undone, and the next input
  carries the continuation unless the module's own send gets there first;
  if something already acted on the claim (the queued copy was dropped,
  the session ended, or the crossing or a resend stood down), the
  continuation goes in the transcript instead. No test and no live run has
  reached that path: by Claude Code's declarations, an input row's store
  resolves once the row is kept, so the path is there for a failure of the
  engine's own store, which they do not describe.
- If the input starts a turn before the compaction could run, the
  compaction is rejected ("a turn is in flight"). The input is real and is
  not held back: the handoff waits for the end of that turn and crosses
  there, and the loss counts as one failure.

A message for Claude (a retry, a note) is never submitted while a main turn
runs or a prompt is on its way, because it would wait in the queue and land
ahead of the next crossing's compaction. It rides on the next tool result of
the running turn, or goes a few seconds after the turn ends.

## Failures and retries

A failure before the compaction is retried: the module tells Claude why, and
Claude calls the tool again, up to 10 failures in a row, spaced out (at once,
then 30 s, 1, 2 and 5 minutes, then every 10 minutes) so a short outage
passes. A turn that ended in an error is compacted anyway, which cures a
context limit, unless the turn's own last tool results fill the window: then
no compaction can help, and the prompts go back to the operator. A safety
refusal gets one rewrite. Esc is never retried. At the limit,
or on Esc, the prompts go back to the operator in the transcript, and the
prompt box gets the next step when it is empty and nothing else will act on
it. A copy of both prompts is saved when the
handoff is armed, one per session, for the operator only.

## The idle handoff

Claude Code compacts a large session that has sat idle for about 54
minutes, before its one-hour prompt cache expires. With auto-handoff on and
the idle handoff on (the operator's `/auto-handoff idle on|off`, on by
default), the module's `session.compact` hook answers that compaction with a
skip, and submits a request to Claude: the operator is away; call the
handoff tool now, shape compact, with no other work. The request's turn
reads the warm cache once. Its handoff compacts at the turn's end with
Claude's retention hint, in the idle compaction's place, and its
continuation is not sent as a turn of its own: it comes with the next
input, the operator's next message or a background task's notice if that
comes first, whose row carries it as for any crossing. A failure is not
retried, because a retry would start turns with the operator away; the
conversation stays as it is. For the same reason an idle handoff that fails,
that stops at the failure limit, or that is cancelled because auto-handoff
was turned off only logs one line: Claude is not told, and the prompts are
not handed back.

The module tells the idle compaction from the others by its shape and by
when it comes, read from Claude Code 2.1.303's code. The shape alone does
not tell them apart. The idle compactor asks for a compaction with empty
instructions, but the compaction it runs on hands the plugins none (that
line reads the same in 2.1.301 and 2.1.302), so it reaches the hook as
trigger `auto` with no instructions, as the compaction at the window's
threshold does. In the mode that compacts when the operator returns, it is
`precompute`, the summary computed ahead of time. What tells it apart is
time. Claude Code's idle timer fires at the last activity plus a fraction
of the time from then until the prompt cache expires: 0.9 by default, never
under 0.5, and only for the one-hour cache. That the last activity is the
last request, and the expiry that request plus one hour, is read from the
fields' names; it fits a live idle compaction that came about 54 minutes
after the last response. Read so, the timer fires 54 minutes after the last
request by default, and never under 30. The threshold's compaction runs
inside a turn, and a turn starts once its
prompt is through the prompt hooks. So the module holds a compaction of that
shape back only on the main conversation, with no turn running and no
prompt on its way, after the main loop has been still for 20 minutes by the
module's own clock: since the last prompt through its prompt hook, or the
last main turn end. Before it has seen either, it lets the compaction run.
Whenever it is unsure, the compaction runs: a missed idle handoff costs one
summary without a hint, and a threshold compaction held back could stop a
turn. It asks once per idle stretch: another turn ends the stretch, and a
request that started no turn, or whose turn did not hand off, lets the next
idle compaction run as Claude Code's own. Input that starts a turn ahead of
the request (the operator back, a task's notice) ends the stretch, and the
request with it: the module's prompt hook drops the request when Claude Code
dequeues it, since a handoff then would compact a session that is not idle,
and the next idle compaction asks again.

Claude Code runs no idle compaction unless the account's usage-limit status
is `allowed`, and the status leaves `allowed` once the 7-day window passes
its warning threshold (75% when this was seen, on Claude Code 2.1.302). No hook sees a
compaction that never starts, so the session then stays as it is, at its
full size, until the status is `allowed` again.

## Who asked

A handoff is the operator's when the operator typed `/handoff` and the
arming turn is the one that command started (or the retry turn of the
operator's failed handoff, or a re-arm in a turn that already holds it).
Nothing else counts: not the words of a prompt, and not anything Claude says.
A command counts as the operator's only when it comes from the person's own
input: the terminal, a remote control client, or the owner's ping from Slack.

`/auto-handoff on|off` sets, per project, whether Claude may hand off on its
own. Off denies Claude's own handoffs and cancels one already armed; the
operator's `/handoff` always runs. The setting lives in the project's
`.claude/state/auto-handoff/setting.json`, with a backup in the plugin's
store, together with a fixed context target (`/auto-handoff context-target
<size>`). With no file, the backup decides; a backup the store cannot read
counts as none, so the project is on and no hook fails for it.

## The calibrated context target

With no fixed target (`context-target auto`, the default), the plugin sets
the figure in the system-prompt line itself, per project:

- A `turn.step` hook counts each model request of the main conversation
  once its response is whole: its token counts by type and model, and the
  tools it calls. A subagent's requests are not counted.
- At each crossing, the plugin keeps a record in its store: the figure the
  line gave, where the context landed (the compaction's own count, or the
  last request's size for a clear), the requests and their tokens, the
  growth per request, the prep (from the first request of the arming turn
  that loaded the handoff skill or called the handoff tool; the whole turn
  for the operator's `/handoff`), the compaction's own usage, the shape,
  a mark when the idle request started the handoff, and a mark when the
  operator did: the operator's `/handoff` started the arming turn, or the
  arming turn is the one the retry of the operator's failed handoff
  started, or it re-armed in a turn that held the operator's handoff.
  The next context's first request adds the floor (its size) and starts the
  recovery, which runs until the first request that edits a file or
  commits. The store keeps the last 20 records.
- At that first request, the figure is worked out again: per request, a
  context that lands at T costs a + b(F + T)/2 + Hg/(T − F) (a the base
  cost, b the carrying price of a cache read, F the floor, H a handoff's
  cost, g the growth per request), cheapest at F + √(2Hg/b). The figure is
  the smallest T within 2% of the cheapest, less the median gap between the
  figure in force and where handoffs land, rounded to 1K and held to at
  least the latest floor plus 100K. The store keeps that figure for the
  project; 65% of the window holds it where it is used (the line, the
  context tool, status and metrics), against the window of the session
  that uses it, so a figure worked out in a session on a 200K window does
  not hold a session on a 1M window to 130K. Where the floor plus 100K is
  past 65% of the window (a 200K window and a floor over 30K), 65% of the
  window wins. F and H mix the shapes by how often the project uses each.
  It engages at 5 records. The gap's median leaves out the idle handoffs,
  which land where the context stood when the session went idle, and the
  operator's own, which land where the operator chose: neither lands past
  the figure, and one of the operator's well under it would raise the
  figure, and the next, measured against the higher figure, raise it
  again, toward the ceiling. They count toward everything else. With no
  other handoff among the last 20, no gap is subtracted. A record kept
  before idle handoffs were marked has no idle mark, and one kept before
  the operator's were marked has no operator's mark: each counts toward the
  gap, as Claude's own does, since the store cannot tell them apart, and
  the last 20 leave them behind as newer handoffs come. A figure stored
  before this change was held to the ceiling of the window that worked it
  out; the next calculation replaces it.
- Each context takes the project's figure when it starts: at a compaction,
  or else at its first read (after a clear, and in a new session), before
  its first request. So the figure changes only when a new context starts:
  a figure worked out at a handoff applies from the next context, after the
  next handoff or any other compaction or clear.
- Tokens are weighed per model against one input token: list prices,
  parsed strictly from the pricing page's markdown, with a dated snapshot
  shipped. A refresh keeps each model the page no longer lists at the price
  the stored prices had, else the snapshot's, so a retired model that the
  records or a session still name never holds the calibration; metrics names
  where each such price came from. A request's model id is read as the
  page names the model: without its provider's prefix, version suffix or
  date, and with the family first, so a legacy id such as
  `claude-3-5-haiku-20241022` finds the price of Claude Haiku 3.5. On a
  subscription (a rate-limit window other than a gateway's spend limit), a
  cache read counts at 0.28 of its list price, the share measured on Opus
  5.5 against a subscription's usage meter. A cache write is priced at the
  1-hour rate: a request's usage does not split it by lifetime.

Whether `turn.step` reports every main-thread request with its usage, as
the plugin API's types say, has not been measured in a live session.

## The context gauge

Each main-thread prompt carries a `[Context gauge]` line with the context's
size, the context tool reads it on demand, and each main turn end writes it
to `.claude/state/auto-handoff/context-<session id>.json` for status lines
and scripts. The figures are Claude Code's own, as the status line shows
them. They count the input of the last response, so a compaction or a clear
leaves no reading until the next response; the gauge then says there is no
reading, never the old figure.

The guidance in the system prompt (around the calibrated figure, 400K tokens
until there is one, or the operator's fixed target; 65% of the window as the
ceiling) moves only with the switch, the target, the model and a compaction,
so it keeps the prompt cache within a context. Once the module has measured where a fresh context starts, the
figure is at least that plus 100K, and never past the ceiling.

## Claude Code behaviors the plugin relies on

These are not in Claude Code's documentation. Each was seen live on Claude
Code 2.1.29x or 2.1.30x on macOS. Three have a canary, a live check to run
after a Claude Code update; the rest are modeled in the unit tests, so a
change in Claude Code would show only in live use.

| Behavior | What the plugin does with it | What watches it |
|---|---|---|
| A `/goal`'s check reaches a plugin's `classic.Stop` hook as a block ("[condition]: why"), and a block the plugin removes there ends the turn. | Sets the goal's check aside at the end of an arming turn, so the handoff can cross; the goal checks again after. | `bin/canary-goal-path.sh`. The module also records the Claude Code version the path last passed on, and on another version tells Claude to run the canary; a turn that goes on anyway after an arm is noted in the transcript and in `.claude/state/auto-handoff/goal-path.jsonl`. |
| A subagent's run is a turn of its own: its `turn.start`, with `agentId` set, reaches a plugin inside the main turn, for a background subagent and a foreground one; a background one's `turn.complete` may come after the main turn's. A `/goal`'s check that sends Claude back starts no turn and ends none: the main turn keeps one id. | Takes only a main turn's start as the running turn, so a handoff armed after a subagent started crosses at the main turn's end. If a handoff is dropped at a turn end where the goal's check was set aside for it, tells Claude, so the goal's run goes on. | `bin/canary-goal-path.sh --send-back`, and the unit tests (`goal.test.ts`) |
| The transcript holds goal records (`"attachment":{"type":"goal_status"...}`) with the goal's condition and state. | Reads the latest one at a clear, to set a live goal again. An unknown shape, or a transcript it cannot read, makes the handoff compact instead. | `bin/canary-goal-record.sh` |
| Input queued as a turn ends is dequeued at that turn end, ahead of a plugin's compaction, and `$.session.compact` then rejects with "a turn is in flight". | Holds the handoff over to the end of the turn that won. | The unit tests (`queued-input.test.ts`) |
| The SessionStart "compact" hooks run inside the compaction, and the queue drains after them, while the plugin's own turn-end hook may still be running. | Marks the continuation as owed before the compaction, so the row of the first input after it can carry it. | The unit tests (`first-turn.test.ts`) |
| A prompt a plugin submits from a timer, or after its hook has returned, skips that plugin's own `prompt.submit` hook. | Keeps its submits inside the hook's dispatch (one more awaited call), and does not rely on its prompt hook for timer submits. | The unit tests, and the mutation gate's notes on the lines no test can reach |
| `/clear`, `/resume` and `/branch` raise no `session.start`; they raise the classic SessionStart hooks, and `$.session.id()` names the old session until those hooks are done. At a process's start, the classic SessionStart hooks come before `session.start`. | Takes the session id from the hook's input, and writes the gauge's file for the new id at once. | The unit tests (`gauge.test.ts`) |
| A requested `/clear` can end the session before the requesting hook's next line; the session's state resets at a clear, while module variables survive it. | Requests `/clear` as the hook's last act, and keeps the clear crossing in a module variable. | The unit tests (`clear.test.ts`) |
| A line a plugin logs from its `session.end` hook reaches the ending session's transcript, as a notice row: for the operator's `/clear`, in the ended conversation's transcript, not the cleared one's; for `/exit`, in that session's. Measured live on Claude Code 2.1.307 and 2.1.308 with a probe plugin; a closed terminal, a resume and a logout were not measured. A crash runs no hook at all, so the safety copy is then the only trace. | Logs a continuation still owed at a session end (an idle handoff's waits for the next input), with the safety copy's path, before the session's state is cleared. | The unit tests (`idle.test.ts`, `clear.test.ts`) model the log; the transcript it lands in is live behavior only. |
| A plugin's `$.command.run` of `/clear` is queued and runs once the session is idle, through every hook but the calling one (the declarations). Measured live with a probe plugin that made one request from its turn-end hook, the session idle at once: on Claude Code 2.1.307 and 2.1.308, that plugin's own `command.run` hook saw the `/clear`, with the plugin as its origin; on 2.1.308 alone, a hook that answered without passing it on stopped the clear, and the request settled with the hook's text. Not yet measured: a request from another hook, a session that stays busy, and that a `/clear` queued before a compaction the plugin then ran still runs after it. | Stops its own `/clear` when it comes after the 30-second wait in which the plugin compacted instead, so the late clear does not take away the conversation the continuation went to, and logs that it did. | The unit tests (`clear.test.ts`) model the queued clear. |
| A background shell command and a Monitor survive a `/clear`; other kinds of running work may not. | Clears only when the running work is of those two kinds. | The unit tests (`clear-compact.test.ts`) |
| A hook's `additionalContext` over the documented 10,000 characters arrived whole; the terminal draws only the first 2,000 characters of a logged row. | Keeps each context string under 9,000 characters, and logs long lines in rows of 2,000. | Not checked: both choices stay inside the documented or observed limits. |
| A small summarizer model, given only the retention hint, answered the conversation's last request instead of writing the summary. | Starts each compaction's instructions with a line that tells the summarizer not to answer it. | The unit tests pin the line; the behavior was measured live (without the line it answered the request in 11 of 11 runs; with it, it wrote the summary in 3 of 3). |
| Claude Code's idle compaction reaches a plugin's `session.compact` hook between turns as trigger `auto` with no instructions: its idle compactor asks for empty ones, and the compaction it runs on drops an empty string. That is the shape of the compaction at the window's threshold, which runs inside a turn. Its timer fires at the last activity plus a fraction (0.9 by default, never under 0.5) of the time until the prompt cache expires, for the one-hour cache only; read as the last request and that request plus one hour (from the fields' names, which fits the live timing below), that is 54 minutes by default and never under 30. It honours a skip, and a prompt submitted from inside the skipped compaction starts a turn when it ends. It does not run while the usage-limit status is not `allowed`. The skip and that prompt: read from Claude Code 2.1.301's code, the skip again from 2.1.303's. The shape and the timer: read from 2.1.303's code; the line that drops the empty instructions reads the same in 2.1.301 and 2.1.302, and the timer was first read in 2.1.300. The usage check: read from 2.1.302's code, and seen live. Seen live on 2.1.303: the idle compaction ran with trigger `auto` about 54 minutes after the last response, and the plugin, which then matched empty instructions, let it through. Seen live again on 2.1.303 on 2026-10-19, with the plugin as this row describes it: it held the idle compaction back (trigger `auto`, about 54 minutes after the last turn), Claude handed off in its place, the compaction ran with Claude's hint, and the continuation waited for the next input. The plugin also relies on its own `prompt.submit` hook seeing that prompt when Claude Code dequeues it, not when it is submitted, as it does for a prompt submitted at a turn's end; that is not yet seen for a prompt submitted from a compaction. | Holds back only a compaction of that shape that comes after the main loop has been still for 20 minutes by the plugin's clock, with no turn running and no prompt on its way, and asks Claude to hand off in its place; drops its request at dequeue when other input started a turn first. | The unit tests (`idle.test.ts`) model it; a live idle session checks the skip and the turn that hands off, not when the request is dequeued. |

Not measured live: whether a tool call a hook denies keeps the notes a plugin
adds to its result (`context`). Claude Code's declarations give a deny no
`context` field (`context?: undefined`), and say that the model receives the
deny's text as an error result, or, for a deny returned after the tool
answered without error, reads that a plugin withheld the result. The plugin puts no note on
a denied result, so a reminder, a retry or a held message waits for the next result
that is not denied; the unit tests (`gauge-guidance.test.ts`) pin that choice.

## Checks

`CLAUDE.md` lists each check and how to run it: the unit tests, the type
check, plugin validation, the mutation gate, the shell suites and the
canaries.
