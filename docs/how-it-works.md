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
  when it comes up, as a spare.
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
store, together with the context target (`/auto-handoff context-target`).

## The context gauge

Each main-thread prompt carries a `[Context gauge]` line with the context's
size, the context tool reads it on demand, and each main turn end writes it
to `.claude/state/auto-handoff/context-<session id>.json` for status lines
and scripts. The figures are Claude Code's own, as the status line shows
them. They count the input of the last response, so a compaction or a clear
leaves no reading until the next response; the gauge then says there is no
reading, never the old figure.

The guidance in the system prompt (around 400K tokens or the operator's
target, 65% of the window as the ceiling) moves only with the switch, the
target, the model and a compaction, so it keeps the prompt cache within a
context. Once the module has measured where a fresh context starts, the
figure is at least that plus 100K, and never past the ceiling.

## Claude Code behaviors the plugin relies on

These are not in Claude Code's documentation. Each was seen live on Claude
Code 2.1.29x on macOS. Two have a canary, a live check to run after a Claude
Code update; the rest are modeled in the unit tests, so a change in Claude
Code would show only in live use.

| Behavior | What the plugin does with it | What watches it |
|---|---|---|
| A `/goal`'s check reaches a plugin's `classic.Stop` hook as a block ("[condition]: why"), and a block the plugin removes there ends the turn. | Sets the goal's check aside at the end of an arming turn, so the handoff can cross; the goal checks again after. | `bin/canary-goal-path.sh`. The module also records the Claude Code version the path last passed on, and on another version tells Claude to run the canary; a turn that goes on anyway after an arm is noted in the transcript and in `.claude/state/auto-handoff/goal-path.jsonl`. |
| The transcript holds goal records (`"attachment":{"type":"goal_status"...}`) with the goal's condition and state. | Reads the latest one at a clear, to set a live goal again. An unknown shape, or a transcript it cannot read, makes the handoff compact instead. | `bin/canary-goal-record.sh` |
| Input queued as a turn ends is dequeued at that turn end, ahead of a plugin's compaction, and `$.session.compact` then rejects with "a turn is in flight". | Holds the handoff over to the end of the turn that won. | The unit tests (`queued-input.test.ts`) |
| The SessionStart "compact" hooks run inside the compaction, and the queue drains after them, while the plugin's own turn-end hook may still be running. | Marks the continuation as owed before the compaction, so the row of the first input after it can carry it. | The unit tests (`first-turn.test.ts`) |
| A prompt a plugin submits from a timer, or after its hook has returned, skips that plugin's own `prompt.submit` hook. | Keeps its submits inside the hook's dispatch (one more awaited call), and does not rely on its prompt hook for timer submits. | The unit tests, and the mutation gate's notes on the lines no test can reach |
| `/clear`, `/resume` and `/branch` raise no `session.start`; they raise the classic SessionStart hooks, and `$.session.id()` names the old session until those hooks are done. At a process's start, the classic SessionStart hooks come before `session.start`. | Takes the session id from the hook's input, and writes the gauge's file for the new id at once. | The unit tests (`gauge.test.ts`) |
| A requested `/clear` can end the session before the requesting hook's next line; the session's state resets at a clear, while module variables survive it. | Requests `/clear` as the hook's last act, and keeps the clear crossing in a module variable. | The unit tests (`clear.test.ts`) |
| A background shell command and a Monitor survive a `/clear`; other kinds of running work may not. | Clears only when the running work is of those two kinds. | The unit tests (`clear-compact.test.ts`) |
| A hook's `additionalContext` over the documented 10,000 characters arrived whole; the terminal draws only the first 2,000 characters of a logged row. | Keeps each context string under 9,000 characters, and logs long lines in rows of 2,000. | Not checked: both choices stay inside the documented or observed limits. |
| A small summarizer model, given only the retention hint, answered the conversation's last request instead of writing the summary. | Starts each compaction's instructions with a line that tells the summarizer not to answer it. | The unit tests pin the line; the behavior was measured live (without the line it answered the request in 11 of 11 runs; with it, it wrote the summary in 3 of 3). |

## Checks

`CLAUDE.md` lists each check and how to run it: the unit tests, the type
check, plugin validation, the mutation gate, the shell suites and the
canaries.
