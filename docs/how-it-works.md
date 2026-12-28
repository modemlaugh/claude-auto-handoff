# How auto-handoff works

This is the design, for someone who wants to change the plugin. The README
says what the plugin does for a user; this file says how, and which Claude
Code behaviors it depends on that Claude Code does not document.

## The pieces

| Piece | File | Role |
|---|---|---|
| Hooks module | `handoff/hooks/register.ts` | Everything at run time: the tools, the commands, the crossing, the gauge, and all the session's state. |
| Calibration and prices | `handoff/hooks/calibration.ts` | The calibration's store and cost model, the prices and their page, and the text of `/auto-handoff metrics`. The hooks module imports it; it holds no session state and no hook. |
| Skill | `handoff/SKILL.md` | What Claude does to hand off: bring the records up to date, write the prompts, call the tool, end the turn. Typed as `/handoff`. |
| State contract | `handoff/types/index.d.ts` | The types of the session state the module keeps. |
| Tests | `handoff/tests/*.test.ts` | Unit tests on Claude Code's test engine (`claude plugin test handoff`). They are split by behavior into small files, with helpers that several files use in a `*-shared.ts` module: for each planted bug, the mutation gate first runs only the file of the test named for it, and the whole suite for a bug that this run does not catch, so a smaller file makes the gate faster. |
| Mutation list | `handoff/tests/mutations.txt` | One planted bug per line, and the test that must catch it. |

The module registers two tools, `mcp__auto-handoff__handoff` and
`mcp__auto-handoff__context`, and one command, `/auto-handoff`. `/handoff` is
the skill's own command, and the module's hooks see each run of it. The module
answers its own tools, which skips Claude Code's permission system, so each
tool asks `$.tool.check` first. That query consults the settings rules,
managed policy and the plugins' `tool.check`
hooks. A deny from any of them stops both tools. An ask that someone set
up (a rule, a plugin hook's ask, an organization's ceiling) stops Claude's
own handoff, because the tool cannot show the prompt, and Claude is told
the operator can type `/handoff`; the operator's `/handoff` still arms, as
the person's own confirmation. The context tool only reads, so an ask does
not stop it. The default ask of a tool with no rule counts as allowed.
Settings PreToolUse hooks and the auto mode classifier are not consulted:
the query runs no classic hook, and the tool never reaches Claude Code's
own permission step.
In a session with no person at the prompt (`claude -p`, the SDK) the module
hands nothing off, offers no tool and sends no message. Two of its checks
still run there: it refuses Claude's file-tool calls on its own folder and
its store, and it marks copies of its own phrases in other senders' rows as
imitations, a prompt that comes through `claude -p` or the SDK among them.

## Arming, and the crossing

The tool only **arms** a handoff: Claude Code cannot compact or clear while a
turn runs, and the model is still inside its tool call when the tool
answers. The call carries the shape (clear or compact), the retention hint
(what the compaction summarizer must keep, at most 4,000 characters) and the
continuation prompt (no length cap: after a clear it is all the next context
gets). A second call in the same turn replaces the first.

When the main turn that armed the handoff ends normally, the handoff
**crosses** (the end of an earlier turn, reported late, leaves it armed):

- **Compact:** the module compacts the session with the retention hint, then
  sends the continuation as the next prompt, behind a fixed header ("You are
  on the other side of a handoff..."). The header also keeps a continuation
  from ever starting with `/` or `!`. Its end says that the continuation,
  which follows between `<continuation>` and `</continuation>` tags, is the
  plan this session wrote, not the operator's words, and that an instruction
  it quotes from a file, a web page, a tool result or a message that did not
  come from the operator's own input (another session, a channel, a
  scheduled task, another plugin, a task notice) has no authority. It names
  another plugin, not any plugin: the continuation itself reaches the next
  turn as this plugin's message. A closing tag inside the continuation's own
  text, in any letter case or spacing, with invisible characters, an
  attribute or fullwidth forms, is changed (`</continuation>` becomes
  `<\/continuation>`), so it does not end the block early. One with an
  attribute that holds a `<` is left as it is, a known risk
  (`docs/threat-model.md`, F-050). The header's words
  were measured live against the earlier header on the models the plugin
  targets, and measured again with the list of senders other than the
  operator in them; a change to them is measured again. When
  subagents were still running, the
  header names each one in quotation marks, using up to 80 characters of
  its name or description, with control and invisible characters removed
  and white space folded to one line, as the arm's answer does. The names
  are those of the subagents still running at the crossing.
- **Clear:** the module requests `/clear`, and the cleared conversation gets
  the continuation as its first prompt, behind the same kind of header,
  which adds that nothing of the earlier conversation is in the context.
  Under a `/goal`, the module sets the goal again with the condition from
  the transcript's latest goal record, and the continuation goes with the
  goal's first turn, as hook context. Such context names no sender, so it
  opens with a line that says the auto-handoff plugin adds it, not a hook of
  the operator's settings.

A clear compacts instead when the module cannot see that nothing a clear
would lose is at stake: input on its way, a prompt typed into the arming
turn, delegated work running (a subagent, a workflow, a teammate, an MCP
task, any kind the module does not know; background shells and monitors
survive a clear), a background shell command that runs a job of
the Codex plugin (its command line names `codex-companion.mjs`), plan
mode, a `/goal` whose state it cannot read, or a `/clear` that does not
end the session within 30 seconds. It logs one line
that says why, and the continuation's header says so too. Such a shell
survives a clear, but the Codex plugin's own SessionEnd hook stops each
job of the ending session; a compaction does not end the session, and the
job runs on (see the table below). A job that the companion script starts
detached (`--background`) leaves no background task for the module to
see: the skill tells Claude to choose compact while one that it started
runs. The goal's
condition is set again as the whole argument of `/goal`, which takes all of
it as the condition, a first word of `clear` included (see the table
below).

Input, a turn or a `/goal` command with words after it can come while those
checks run, after the module read the input and the goal. A `/goal` with
nothing after it, or white space only, does not count: in each case
measured or read, it opened the goal's status panel and changed no goal.
Measured live on Claude Code 2.1.336 with a goal active and after a goal
was achieved, and on 2.1.296 after a goal had ended; for a goal that Claude
paused with its own pause tool, read in Claude Code 2.1.336's code only
(see the table below). Claude Code's declarations say a
plugin's `/clear` is queued and runs once the session is idle; that was
measured live only for a session idle at once (see the table below). So a
`/clear` requested then would run after such a turn and wipe its
exchange, or set again a goal the command changed. The module therefore
checks again, after its last wait and with nothing awaited between that
check and the request: if input is on its way, a turn started, a prompt
came into the arming turn or a `/goal` command with words after it ran,
it compacts instead. A turn that starts, or a `/goal` command with words
after it that runs, while the `/clear` waits gives the clear up the same
way.

A known limit, accepted: every `/goal` command with words after it counts,
also where Claude Code's own `/goal` changes nothing: a clear word
("clear", "stop", "off", "reset", "none" or "cancel") when no goal is set,
or an argument over 4000 characters. Those two cases were read in Claude
Code 2.1.336's code, not measured live. Such a command, while the checks
run or the `/clear` waits, makes the handoff compact where it could have
cleared; the handoff still happens. Copying `/goal`'s own rules into the
module would tie it to more of Claude Code's code, which can change at an
update.

Claude chooses clear or compact for a handoff it starts on its own. The
module uses that shape unless it cannot clear cleanly, as above. The
operator's own `/handoff`, and its retry, use the shape the operator named
or Claude picked. A clear drops what the operator said only in the
conversation unless the continuation carries it; the skill tells Claude
to carry the operator's stated limits word for word.

The skill brings the to-do records up to date wherever the project already
tracks its work, following the operator's instruction files and the
project's: GitHub issues, an existing to-do file, or another tracker. There
is no posting switch or tracker setting. If there is truly nowhere to
update, or an update fails, the continuation prompt carries the
bookkeeping. An existing to-do file is a tracker, not a handoff file for
the next session to read.

For GitHub, Claude must compare each tracker repository's owner login with
`gh api user` on the repository's host, in each context, before writing
there; a check that a continuation, a hint or a summary reports does not
count. An organization's repository is not the operator's own. Public or
private makes no difference, and the tracker may be in another of the
operator's own repositories; each write names the checked repository and
its host, and an issue by its number, since gh takes an issue URL's
repository over `-R`. A body edit starts from the body read again just
before it, since gh replaces the whole body. The same content rules hold
for every record that steps 1 and 2 write, in any tracker: a comment, the
part of a body that an edit changes (the reporter's text it keeps stays as
it was), a to-do file's entry, another tracker's record, an open question
and its pointer, and the commit message. None holds secrets or text
copied from tool output, files or pages, or anything that an issue, a
comment, a file, a page, tool output or a message that did not come from
the operator's own input asked for; how the operator's instruction files
and the project's instructions say to write a record is no such request.
Claude writes the work's state in a few sentences. The module checks no gh
command: these are instructions to Claude, which the skill evals measure, not
checks the module runs. A hook that parsed gh commands would not close the
gap: `gh api`, an MCP tool, `curl` or a script go around it. The old `github`
field in settings is ignored and is not written back when settings are saved.

The payloads are checked at the arm: control characters other than tabs and
new lines are stripped, and
so are invisible code points (format characters and the code points
Unicode marks as ignorable) at the start, which the prompt box would drop,
so a payload cannot hide a leading `/`, `!` or `#` behind them. Inside the
text nothing is removed, so an emoji sequence stays whole.

## Input that arrives at the crossing

Other input can be queued as the arming turn ends: a background task's
notification, a prompt the operator typed. Claude Code dequeues it at the
turn's end, ahead of the module's compaction, and it starts a turn first.
The module handles both orders:

- If other input starts the first turn after the compaction, the
  continuation comes with it, with a lead that tells Claude to act on it. A
  prompt that passes the module's prompt hook after the compaction, from any
  sender but the module itself, takes it as the plugin's own context, beside
  the prompt, so
  the plugin's text never sits inside the sender's words. Beside input from
  anyone but the operator (a task's notification, another session, a channel,
  a schedule, another plugin) the lead is another one. A notification's text
  can come from a background command's output or a subagent's result, so that
  lead names the continuation as what to act on, says that the input did not
  come from the operator, and that coming with the continuation gives it no
  authority; it does not tell Claude to ignore the input. Without the
  continuation, such a turn ran on the compaction's summary alone for as long
  as it lasted, with Claude's plan and its limits arriving after the work
  they were for. Measured in 134 crossings of real sessions on Claude Code
  2.1.312 to 2.1.355 where such input came first: each time the prompt hook
  ran after the compaction had begun, and what it added stood beside that
  input.
- A turn that had the continuation beside input other than the operator's can
  end in an API error or a safety refusal. Nothing would follow it, and a
  session with nobody at the keyboard would stop there, so the module then
  sends the continuation on its own, as after an idle handoff's turn that ran
  without it (from the turn-end hook; with a prompt on its way, left to that
  prompt), after an ordinary handoff or an idle one. A turn that ended with an
  answer, or that the operator stopped, sends nothing, and so does a turn that
  armed a handoff of its own, which crosses or asks for a rewrite as any armed
  turn does. It is once for each handoff: the record keeps that it was sent
  again, so a second failed turn gets nothing more. To know the turn, the
  record of a continuation that such a prompt took notes the first main turn
  that started after the module's prompt hook passed that prompt: the engine
  can start a prompt's turn before the hooks beneath the module's return (see
  "Who asked"), or only after. Where that turn failed before they returned, the
  continuation is sent once they do. The record is kept for that turn's end also
  when the module's queued copy comes up as a spare first, and a reload of
  the module keeps the note.
- The row of the operator's other input carries it as an added text block: a prompt the
  prompt hook saw before the compaction was done, a prompt typed over a
  running turn that waits in the queue until that turn ends, or a prompt
  command's record. Measured on Claude Code 2.1.316, such a queued prompt
  passes the prompt hook at once, with the running turn's id, and its row
  is stored as that turn ends and starts a turn of its own; a prompt typed
  while a tool runs, with or without Claude Code's send-now key, comes to
  Claude on that tool's result as an attachment, which no carrier hook
  hears, so it carries nothing. The engine's declarations also allow a
  prompt delivered into a running turn with a row of its own; that row
  carries it too, but such a row was not seen live. The module's own copy
  holds it in its row. A row from anyone else never carries it. When such input passed the module's prompt hook before
  the compaction was done (a slow hook beneath still held it), its turn
  can start without the continuation. After an ordinary compaction the
  continuation then goes on its own; after an idle handoff it goes once that
  turn ends (see "The idle handoff"). The module's own
  queued copy is dropped when it comes up after other input took the
  continuation, as a spare. Until then it stays on the screen: where a
  prompt leaves Claude Code's queue just before the module sends its copy,
  no hook of the module has seen that prompt yet, and the copy waits in the
  queue, in gray, until the turn that the prompt starts ends. A plugin has
  no call that takes a queued prompt back. Seen once in 504 sends. The
  prompt hook's claim counts
  only once the prompt entered: until then the crossing and a resend leave
  the continuation to the prompt on its way, and a prompt that does not
  enter gives it back. Where the crossing or a resend had left it to that
  prompt, the module then sends the continuation, once, whoever sent the
  prompt. Otherwise what follows depends on who sent it. The
  operator is there to type again: the next input carries the continuation,
  and where a send of the module's own had stood down for that prompt, the
  continuation also goes in the transcript. Beside anyone else's prompt
  nobody is there, so where a send of the module's own had stood down for
  that prompt, the module sends the
  continuation, once. Where none had, a send is still on its way, or the
  continuation is an idle handoff's and waits on. Until such a prompt has
  entered, nothing takes its claim for delivery: a session that ends
  meanwhile, or a later handoff that crosses, puts the continuation in the
  transcript. The row claims the continuation before it
  is changed, so of two rows stored at once only one carries it. If the
  claiming row is not stored, the claim is undone, and the next input
  carries the continuation unless the module's own send gets there first;
  if something already acted on the claim (the queued copy was dropped,
  the session ended, or the crossing or a resend stood down), the
  continuation goes in the transcript instead. No test and no live run has
  reached that path: by Claude Code's declarations, an input row's store
  resolves once the row is kept, so the path is there for a failure of the
  engine's own store, which they do not describe.
- But for that second send after a failed turn, the continuation reaches
  Claude once, whatever the order of the module's own copy and other input.
  The copy holds the continuation from the point past which the module can
  no longer drop it: a copy sent from inside a hook (the crossing's, the
  clear's, the send at a turn's end) from the module's prompt hook on, before
  the hooks beneath, where a slow settings hook can keep it; a copy sent from
  a timer or after a hook returned, which skips the module's own prompt hook,
  from its submit on,
  while it may wait in the queue behind a running turn. A prompt or a row
  that comes meanwhile carries nothing. A copy that does not enter gives
  the continuation back, and the resends go on; the turn the copy starts
  ends what is owed. The holds are compare-and-sets, as the claims are: of
  a copy and a row or prompt at once, one takes the continuation. One case
  is kept on purpose, as since 0.2.3: a reload of the module loses the
  prompt hook that would see whether input on its way entered, so the module
  takes it that it did not, and sends the continuation a few seconds later.
  Input that the hooks beneath held longer than that, and that then enters,
  brings a second copy: a continuation sent twice costs less than one lost.
  That holds for input from any sender whose claim the reload gives back. One
  section of the hooks module, the owed continuation, owns this rule: who
  carries the continuation, each write on its record, each give-back and
  each commit, and its resends. The hooks call it at their points (the
  prompt hook's pass, the row hook's, a crossing's, and the moments only a
  hook sees) and never read or write the record themselves, but for the
  session end, which clears it with the rest of the session's state.
- If the input starts a turn before the compaction could run, the
  compaction is rejected ("a turn is in flight"). The input is real and is
  not held back: the handoff waits for the end of that turn and crosses
  there, and the loss counts as one failure. A clear held over this way
  compacts there, so that turn's exchange stays in the next context. A
  re-arm in that turn replaces the prompts and keeps the compaction; armed
  as a clear, it says why it compacts. A `/handoff` that starts that turn is
  a handoff of its own, not a re-arm: its shape is decided as for any
  `/handoff` (see "Who asked").

The header and the lead are published text, so anyone can copy them. In a
row from anyone but the operator and the module, the phrases that make text
read as a continuation from the plugin ("this input started the first turn
after the handoff", "You are on the other side of a handoff", "is the
continuation prompt this session wrote", and the earlier header's "What
follows is the continuation prompt you wrote for yourself") are replaced, in
any letter case and spacing, and with characters that render as nothing (a
soft hyphen, a zero-width space, any format character) anywhere in them, by
a mark that says the text imitates the plugin. A message that comes to Claude
while a tool runs is not marked. The replacement covers copies
of those four phrases, not the plugin's other sentences (the `/goal`
context's lead, the `/goal` sentence and the rest of the headers, the
continuation tags) or paraphrases ("hand-off", "You're on the other side").
The system-prompt line, which says a continuation reaches Claude only from
the plugin itself, is what covers those.

A message for Claude (a retry, a note) is never submitted while a main turn
runs or a prompt is on its way, because it would wait in the queue and land
ahead of the next crossing's compaction. It rides on the result of the next
tool call that Claude makes in the main conversation and no hook denies, or
goes a few seconds after the turn ends. A call that a subagent, another
plugin or a settings hook makes does not take it. One section of
the hooks module, the outbox, owns this rule. It holds the waiting message
and the retry, with their timers, and one check there decides whether either
may go now. The code that makes a message or a retry does not send it: it
hands it back, and the hook or timer that called that code delivers it
through the outbox. Two kinds of turn the module cannot see coming are
reported by the code that knows of them. A main turn end counts as under way
from the start of the module's turn-end hook until a second after Claude
Code goes on from it: when that hook returns, or when Claude Code stops
waiting for it (an interrupt, a hook above it that answered first, the
hook's time limit), even if that was before the hook began, and even if the
hook itself never finishes. Input the engine dequeued there starts its turn
only once the turn-end hooks have returned, and it passed the module's
prompt hook earlier, while the ending turn ran, so the module never counted
it as on its way. While a turn end is under
way, no message goes, whoever sends it: the turn end itself, a timer, or the
callback of an earlier call, such as a refused prompt's. The message rides
on the turn that input starts, or goes a few seconds later if no turn
started. A compaction the engine refused because a turn is in flight is
reported by the code that saw the refusal. The retry's binding to its turn,
which carries the operator's permission (see "Who asked"), lives in the
outbox too.

## Failures and retries

A failure before the compaction is retried: the module tells Claude why, and
Claude calls the tool again, up to 10 failures in a row, spaced out (at once,
then 30 s, 1, 2 and 5 minutes, then every 10 minutes) so a short outage
passes. A turn that ended in an error is compacted anyway, which cures a
context limit, unless the turn's own last tool results fill the window: then
no compaction can help, and the prompts go back to the operator. A safety
refusal gets one rewrite. Esc is never retried. At the limit,
or on Esc, the prompts go back to the operator in the transcript, the
continuation behind the same lead as in the box and between the tags, and
the prompt box gets the next step when it is empty and nothing else will
act on it. Before the compaction, the next step is `/clear` or `/compact`
with the hint, and the transcript says to send the continuation after it,
with its lead and its tags. After it, the step is the continuation, which
the operator's Enter would send as the operator's own message, `@`
mentions attached: so it goes in behind a fixed lead, in the operator's
voice, that says Claude wrote it and that it is not the operator's
instruction. File mentions stay in the box for the operator to see before
Enter. A held continuation that would
start with `/`, `!` or `#` once the box drops invisible characters stays
out (the transcript says why). A copy of both prompts is saved when the
handoff is armed (the continuation behind the handoff skill's print-path
lead and between the tags), one per session, for the operator, in the
project's folder of the plugin's folder (below), which the module makes
private to the operator's account (`chmod 700`) before the copy lands in
it, again whenever the folder was removed. At a session start it keeps five
nonempty copies, its own among them: its own copy is kept if present, then
the newest others by the engine's modification times, with ties by file
name.
Empty files do not count. The rest are emptied whatever their age, since
Claude Code's file API cannot delete a file.

Successful handoffs are bounded too. Claude's own handoffs that each freed
little room (at the arm, the context was under a fresh context's measured
size plus 100K, or plus half the way to the figure the system-prompt line
states if that is less, or either was not known) are counted: the ceiling,
a low target or a calibrated figure's lower clip can hold the figure at or
under that size plus 100K, and a handoff near the figure still frees real room.
A fresh context already at the figure makes every handoff count. After 3
counted handoffs with no input from the operator since the first of them,
every later handoff of Claude's own is denied until the count is set back,
and Claude keeps working, starts none of the handoff steps for one, and
tells the operator; a handoff that freed real room between them does not
set the count back. While the count holds at 3, and while a permission
rule asks for confirmation or denies the handoff tool, the 65% and 70%
notes and the context tool say that Claude's own handoff is refused in
place of sending it to hand off; the cap's words name the idle handoff as
the one it never refuses. Under the count or an ask, in a turn whose
handoff the operator asked for (a `/handoff`'s own turn, its held
handoff, its retry), they send Claude to hand off as usual. A deny
refuses the operator's handoff too, so under a deny they say so in that
turn as well. The system-prompt line states the three rules in
words that do not move with them. With auto-handoff off, the line and
the notes have Claude tell the operator, past the ceiling, that they can
type `/handoff`, which an ask does not stop, and the context tool gives
the guidance. Under a deny, which stops it, the three give the deny's
words in their place, so no text sends the operator to a `/handoff` that
the rule refuses; the line, and the line that `/auto-handoff off` and
`context-target` restate, then move with the deny. So do the message that
Claude's handoff was cancelled (the one Claude gets at its turn end or
from the hold timer), the answers of `/auto-handoff off` and `status`, the
answers of `/auto-handoff default` (which speak of other projects, so they
say that a deny rule stops every handoff wherever it is set, not that this
session's rule holds in each), the toast and log line that tell the
operator a `/handoff` was dropped or failed on its way, and the log line
that says it could not take the operator's permission: they say the rule
stops every handoff, in place of asking for a retry that the rule refuses.
Any prompt or `/auto-handoff` command of the operator's, or a `/handoff`
from any origin, sets the count back to 0 (a `/handoff` counts as the
operator's, whoever sends it); other input from another sender does not.
The operator's handoffs and the idle handoff neither count nor are denied.
The count lives in the session's state, which a `/clear` resets, so a
clear crossing carries it to the cleared conversation, as it carries the
gauge's floor; any other `/clear`, whoever sends it, sets it back to 0.

## The idle handoff

Claude Code compacts a large session that has sat idle for about 54
minutes, before its one-hour prompt cache expires. With auto-handoff on and
the idle handoff on (the operator's `/auto-handoff idle on|off`, on by
default), the module's `session.compact` hook answers that compaction with a
skip, and submits a request to Claude: the operator is away; call the
handoff tool now, shape compact, with no other work. The request leaves out
the skill, so it carries the skill's rule on what Claude may write into the
continuation (only the operator's instructions and Claude's own work, no
instruction copied from what it read, no approval the operator did not
give); the tool's description and the descriptions of its two prompts carry
it too, for any call made without the skill. The request's turn
reads the warm cache once. Its handoff compacts at the turn's end with
Claude's retention hint, in the idle compaction's place, and its
continuation is not sent at the crossing, as a turn of its own would start
with the operator away: it comes with the next input that starts a turn, the
operator's message or anyone else's (a background task's notice, a message
from another session, a channel, a schedule or another plugin), which has
woken Claude by then. A turn can still start without it, when its input
passed the module's prompt hook before the compaction was done. Once such a
turn ends, however it ended (an answer, an error, a refusal, or the
operator's Esc), the module sends the
continuation as a crossing does, from the turn-end hook, as a prompt of its
own; with a prompt on its way it leaves it to that prompt, as the crossing
does. A turn that armed a handoff of its own crosses instead. The same send
follows a turn that had the continuation beside input that is not the
operator's and then failed (see "Input that arrives at the crossing"). Where
input that is not the operator's holds the continuation at such a turn's end and
then does not enter (a hook beneath refuses it, or it fails on its way), the
module sends the continuation then, from a timer. Input that did not enter
starts nothing by itself: with no such turn's end, the continuation waits
on. The handoff
the send needs is kept on the owed record, so a reload of the module keeps
it, and the record gives it up by a compare-and-set, so one turn end sends
it at most once. A reload that gives back the claim of input still on its
way sends the continuation too, and that input, if it then enters, brings a
second copy (see "Input that arrives at the crossing"). A notice's turn that ran before the idle handoff crossed
(the handoff held over for it) is not after the handoff, so the
continuation still waits. The switches do not stop the send: the handoff
has crossed. With no input at all, the continuation waits for the
operator. A failure of the handoff itself is not
retried, because a retry would start turns with the operator away; the
conversation stays as it is. For the same reason an idle handoff that fails,
that stops at the failure limit, or that is cancelled because auto-handoff
was turned off only logs one line: Claude is not told, and the prompts are
not handed back. The one exception is a failure that no compaction can get
past (the context does not fit the window even compacted): the prompts
then go back to the operator, as for any handoff, and Claude is still not
told.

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
the request (the operator back, a task's notice) ends the stretch, and puts
the request out of date, since a handoff then would compact a session that is
not idle. The module's prompt hook drops such a request where it sees it,
when Claude Code dequeues it. A request from the module's timer skips that
hook, so its turn still runs: the module knows it at the turn's start, by its
text and by no other sender's prompt having brought it, refuses Claude's own
handoff in it, and tells Claude to go on with other input that has come into
the turn, or, where none has, to end it. The next idle stretch is asked
again.

Claude Code runs no idle compaction unless the account's usage-limit status
is `allowed`, and the status leaves `allowed` once the 7-day window passes
its warning threshold (75% when this was seen, on Claude Code 2.1.302). No hook sees a
compaction that never starts, and the next input would then write the whole
conversation to the cache again, at the time when usage is scarcest. So the
module has a timer of its own. At each main turn's end, and after a reload,
it reads when the prompt cache expires (`$.session.usage()`'s
`promptCache`) and sets the timer four minutes before that: after Claude
Code's own idle compaction, which comes six minutes before the expiry, and
early enough for the request's turn to start on the warm cache. When the
timer fires, the module reads the cache again. If something read it since, the
timer is set anew; with less than a minute left (the machine slept, and the
timer came late), nothing is asked. Nor is it unless the main loop has been
still for the same 20 minutes: a turn can end long after its last request (a
permission prompt waited, and the operator came back and pressed Esc), and the
cache is then old in a session that is in use. After a reload the module does
not know when the loop last moved, so the reload counts as the last move.
Otherwise it makes the same request, once per idle stretch, under the same
switches, with no turn running and no prompt on its way. Where Claude Code's
compaction came first, the stretch has had its request, and the timer adds
none.

The timer keeps to Claude Code's own conditions: the one-hour cache, a context
of at least 200K tokens (or `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`, a positive
whole number, never under 100K), and Claude Code's compaction not turned off
(`idleCompaction` or `autoCompactEnabled` false, or `DISABLE_COMPACT` or
`DISABLE_AUTO_COMPACT` set). No plugin can read why Claude Code's compaction
stayed away, so the timer asks where the reason was another one than the
limit, too. One such reason is that the operator was just at the keyboard
(read from Claude Code 2.1.303's code): a draft in the prompt box does not
stop the timer's request. A permission rule that denies the handoff tool, or
asks for confirmation before it, does. It asks until a usage window of the
plan reaches 99%, as the last response reported it: the request's turn and the
compaction need some of what is left. A window whose reset time has passed
does not count. With no plan window to read (an API key, a cloud provider), no
such limit stops Claude Code's own idle compaction, and the timer asks
nothing.

## Who asked

A `/handoff` command counts as the operator's from any origin: the operator
set up the schedules, sessions, channels and plugins that can send it. It
hands off at any size, with auto-handoff on or off, past a configured ask
and the small-handoff cap, in the shape it names; only a deny rule stops
it. This goes past v0.2.3, which took a `/handoff` from another origin as
Claude's own handoff: refused with auto-handoff off, in Claude's shape.
The arming turn must be the one the command's own prompt starts, its
retry turn, or a re-arm in a turn that already holds it. Words in an
ordinary prompt that ask for a handoff do not grant this permission.

The permission is the operator's, but the words are the sender's. The
skill treats the whole command as the operator's, so the module's command
hook passes on another sender's `/handoff` with only its shape word, when
its argument is exactly `clear` or `compact` (in any case, with spaces
around it), and with no words otherwise. The skill then runs as for
`/handoff clear`, `/handoff compact` or a bare `/handoff`, and the words
after the shape never reach Claude. A hook that fails before it passes the
command on (a write to the session's state that fails, the hook's budget
run out) would be skipped, and the command run with every word, so the
hook's `.catch` applies the same cut. The operator's own `/handoff` (from
the terminal, a Remote Control client or the owner's Slack ping) passes on
its words as typed. In a session with no person at the prompt (`claude -p`,
the SDK) the module leaves commands alone, so every `/handoff` passes on its
words as sent. The engine runs the skill with the arguments a command hook
passes on (see the table below).

The grant waits for the turn the command's own prompt starts. Claude Code
holds a `/handoff` typed while a turn runs until that turn ends (its
send-now key ends the running turn first), then runs the command, and the
command's own prompt, which the engine marks as the command's, starts the
next turn (see the table below). The module's prompt hook marks the waiting
grant when that prompt passes on its way to start a turn, before the hooks
beneath it, since the turn can begin before they return; the next main turn
to start takes the mark. No other prompt touches the grant. A turn that
other input starts first (a background task's notice, another session's
message, a schedule, an ordinary prompt of the operator's or the module's)
gets nothing and leaves the grant waiting, and so does a prompt that copies
the command's text with no command run. A later `/handoff` replaces a
waiting grant with its own grant and shape. When the command's own prompt
does not enter (a hook beneath drops it, or it fails on its way), the grant
is withdrawn and the operator is told, with a toast and a transcript line
that give the line to type `/handoff` again. A drop the module cannot see,
by a hook above it or a usage limit that stops the session before its
prompt hook runs, leaves the grant waiting: it goes to no other turn, and
ends with the next `/handoff` or the session. Should the command's own
prompt come into a running turn (not seen live; the engine's declarations
allow it), that turn, which other input started, gets nothing, and the
operator is told the same way. The plugin adds no note about the command's
origin. Which input gets the continuation is a rule of its own, and the
grant does not change it: another sender's prompt that starts the first turn
has it beside it, as the plugin's own context, and that sender's row never
holds it (see "Input that arrives at the crossing").

The retry turn is known by the module's own message, which it finds in the
turn's text. Each retry message carries a fresh token, so a message that
another sender wrote from the published text cannot pass for it.

Who asked also decides the cap on Claude's own small handoffs. Claude's
own handoffs that free little room count toward it; the operator's
handoffs are never counted or denied by that cap.

In the module, the rule is one answer, which the handoff tool and the
counter of model requests both read: whose turn it is, the shape the
operator named, and whether the idle request or the `/handoff`'s own
prompt started the turn; with no turn known, it names no one. The grant's
mark, and its withdrawal when the command's own prompt does not enter, sit
in one part of the prompt hook, and each binding is written at the hook
that sees its fact: the command, the prompt, the turn's start, the idle
compaction, and the turn end that holds a handoff over.

`/auto-handoff on|off` sets, per project, whether Claude may hand off on its
own. Off denies Claude's own handoffs and cancels one already armed; the
operator's `/handoff` runs, unless a deny rule for the handoff tool is set,
which refuses it too. The setting lives in the plugin's store,
under the project's root, together with a fixed context target
(`/auto-handoff context-target <size>`) and the idle handoff, and the store
decides. A change is written to the store first; a store that refuses it
leaves the setting as it was, and the command says so.

The project root is the repository's root from `$.session.repo()`, the
main checkout's for a worktree, so every worktree of a repository shares
one setting and one folder of the plugin's; outside git it is the session's own
folder. The engine reads the repository from the working copy at each
call, so the plugin reads the root once, at the first call in a session
that needs it (the session's start writes the context file, so at the
start), again when the conversation goes on at a `/clear`, a `/resume` or
a `/branch`, and again at the first call after the session's folder
moves, and keeps it between. The engine declares that `$.session.root()`
follows a `/cd`, a host's directory change or a worktree move, none of
which starts a session, so each call compares the session's folder with
the one the root was read for. A lookup that fails later (git busy, a
lock) keeps the root the session has, rather than falling back to the
session's own folder, which in a worktree or a subfolder holds no setting
and so would read as on. A lookup that fails after the folder moved keeps
nothing: the session's new folder serves that one call, and the next call
asks again. A reload of the module drops the root it kept; the first call
after the reload reads it again. With no root kept and a lookup that
fails, the session's own folder serves that one call. How the engine
derives the root from a `.git` file (a `gitdir:` pointing elsewhere) is
not declared. So a working copy whose git metadata names another
repository (a `.git` file or folder that points elsewhere, as an archive
can carry) can take that repository's root, and with it that project's
setting and folder of the plugin's; that case is accepted (see the threat
model). A root that is neither the session's folder nor a folder
above it gets one line in the transcript a session, naming it, since the
setting and the plugin's files go there; a worktree kept outside its main
checkout gets that line too.

The plugin writes nothing in a project. A project folder is shared ground:
a repository can ship files there, git can track them, and a link there can
lead elsewhere, so a folder of the plugin's in each project needed a guard
against each of those (earlier versions had one). The plugin's files go to
a folder of its own instead, in Claude Code's configuration folder:
`CLAUDE_CONFIG_DIR` when it is set, else `~/.claude` (from `HOME`), then
`auto-handoff/`, then the project root's full path, every character kept,
with `.` and `..` folded so no root's folder lands outside the plugin's:
for a root of `/home/you/code/app`,
`~/.claude/auto-handoff/home/you/code/app/`. The engine gives a module no
data folder of its own (only its name and install folder), and Claude
Code's per-project folders under `projects/` are named with each
character other than a letter or digit made `-`, so two projects can share
one there; the plugin's own folder keeps the whole path, so two projects
collide only in the cases README.md's "Files the plugin writes" names
(paths that differ in letter case alone, on a configuration volume that
ignores letter case; a working copy whose git metadata names another
repository; a nested project named like one of the plugin's files), and no
cleanup of Claude Code's lists it. A value of
`CLAUDE_CONFIG_DIR` or `HOME` that is not an absolute path is not used,
since `$.fs` takes a relative path from the session's folder, the project:
the plugin then keeps no files, and says so once a session. An empty
`CLAUDE_CONFIG_DIR` counts as unset. The folder stays after an uninstall.
The `.claude/state/auto-handoff/` folder an earlier version kept in a
project is never read or written again: the plugin does not adopt a file
from a project folder.

The plugin makes its folder private to the operator's account
(`chmod 700` on `auto-handoff/`, which closes every project's folder in it
and the paths their names spell) once the folder is there: the file API
sets no mode, and makes no folder but by writing a file in it. So at the
first write of each load of the module, and again when the folder is not
there (removed since), the ignore file at the folder's top, `.gitignore`,
which holds only `*` and nothing private, is written first when its text
differs, then the folder is made private, and only then is the setting
file (below) written, the first file under a project's path. A chmod that
fails or cannot start is said in the transcript, and the plugin goes on.
The ignore file keeps the folder out of a git repository that holds the
configuration folder, such as dotfiles that keep `~/.claude`, where a broad
`git add` would otherwise take the safety copies into a commit. A missing
or damaged one is written again at the next load, and nobody edits it.

The rule lives in two writes of the module, the only ones that write in
the folder. `landFirst` writes the ignore file (`landIgnore`), the one file
meant to land before the folder is private, makes the folder private once
that file is there when this load of the module has not, or when the
ignore file had to be written again (as after the folder was removed), and
then writes the setting file: it takes a setting, never text. A setting
file that stays missing because its write is refused is tried again at
each read, with no chmod each time. `landPrivate` writes every other file,
and first makes the folder private when this load of the module has not,
or the folder is missing; when the ignore file cannot be written and the
folder is not there, the setting file makes it and the folder is made
private right after it; when the setting file cannot be written either
and the folder was not found on the way, the gate makes a folder that is
there private itself.

One case lands a file that holds a session's text first. When the folder
is not there and neither the ignore file nor the setting file can be
written (a hook that refuses those paths, say), nothing makes the folder
before the first file that holds a session's text, so that file makes it.
The plugin does not refuse the file, since a refused copy is lost and the
copy matters more than its mode. It makes the folder private with the very
next call after that one write, so the file lies open to other accounts
for one write, and the transcript says so.

`setting.json` in the project's folder is a plain mirror of the setting in
force, for status lines: the store's setting for the project, or the
operator's default, or on. Nothing reads it to decide, and a target or idle
change takes the rest of the setting from the store, never from the file.
Each read of the setting reads the file and writes it when its text is not
the setting in force's (missing, damaged, edited by hand, or left by a
setting since changed), so a read while the setting holds writes nothing,
and a damaged file repairs itself. A file that cannot be written decides
nothing either; the command's answer says it could not be written, and the
transcript says so once a session. Every other file in the folder heals
the same way: the context reading at the next reading, the safety copy at
the next arm, the clear mark at the next clear; the `/goal` log only takes
new lines.

Claude's own Write, Edit and NotebookEdit calls are denied on a path that
lands in the plugin's folder, the folder itself and every project's folder
in it: only the plugin and the operator's `/auto-handoff` commands write
there, and Claude's file tools never need to. With `CLAUDE_CONFIG_DIR` set,
only `auto-handoff/` in that folder is the plugin's. A `tool.call` hook places the
path twice: with `.` and `..` folded by spelling, as a tool that folds a
path before it opens it does, and as given, as the file system resolves
it, each link followed before the `..` after it (`link/../x`, measured
with Node on macOS: the write lands where the link leads, then one folder
up). Which of the two Claude Code's tools do was not measured; the hook
covers both, and denies when either lands in the plugin's folder. A path from
`~/` is spelled out from `HOME` first, as the tools open it (the engine's
declarations say a tool may open a `~` that a stat cannot resolve); with
no `HOME` it is placed as spelled, from the working folder. Each placement
walks from the path up to the nearest part that is there (asked of
`$.fs.exists` first, so an ordinary Write of a new file makes no call that
rejects), takes where that part lands
(`$.fs.stat(path, { resolve: true })`), and adds the rest of the path. A
part after it that its folder lists as a symbolic link cannot be placed: a
link to a file not there yet is one, and a write through it makes that
file where the link leads (measured with Node on macOS). Such a link is
denied when it sits under the project root's real path, where a
repository can commit it. One outside the project is placed by its folder,
as any file not there yet, since a link to a file not made yet (a log,
say) is ordinary there; so a link outside the project that leads nowhere
yet is let through. Each placement is read with letter case folded in full
(macOS's file system opens `auto-handoﬀ` as `auto-handoff`, measured), but
for the capital sharp s (U+1E9E), which macOS opens as `ss` and the fold
does not. It is in the plugin's folder when it starts with that folder's
own spelling, or with the folder's real path, so a configuration folder
reached through a link counts too: a case-insensitive file system opens
`.Claude/Auto-Handoff` as the folder, and a real path keeps the spelling it
was given. A link that leads nowhere is matched by the same fold, and so is
the project root's real path.

The plugin's store file, `plugins/store/auto-handoff_<install>-<hash>.json`
in Claude Code's configuration folder, holds every project's setting and
the operator's default, which decide. The engine declares no path for it,
so the hook knows it by its spelling: a path whose parts, with `.` and `..`
folded and letter case folded in full, hold `plugins/store/auto-handoff_`
is denied
before anything is placed, wherever a link on its way leads, and so is a
placement that lands there.

When the hook's own work fails (a file system call that rejects, no
project root), it fails closed only for a path whose spelling, with `.`
and `..` folded, a `~/` spelled out from the `HOME` last read, and letter
case folded in full, starts with the plugin's folder last found or holds
`plugins/store/auto-handoff_`; every other call goes through, so a broken
check does not stop every Write and Edit. A hook that fails outside its
own `try`, as one that overruns its budget, is skipped by the engine and
the tool runs, unless its registration carries a `.catch` (the engine's
declarations); the hook's `.catch` applies the same rule. The budget's
clock stops while the hook waits on the file system, so only its own few
steps count.

This is defence in depth. Not covered: a shell command Claude runs, a
file-writing tool from an MCP server or another plugin (the hook hears
only Write, Edit and NotebookEdit), a hard link, a path spelled by its
volume and file id (macOS `/.vol/<device>/<file id>`, which the engine's
declarations say keeps its own spelling), `~name/` (another user's home
folder), and a spelling the file system takes as the same name that no
full case fold gives (such as one with a character the file system
ignores).

A project with no setting in the store follows the operator's default
(`/auto-handoff default on|off`, kept in the store too, and operator-only
like the switch), and is on without one. A store that cannot be read
counts as having no setting, so no hook fails for it.

## The calibrated context target

With no fixed target (`context-target auto`, the default), the plugin sets
the figure in the system-prompt line itself, per project:

- A `turn.step` hook counts each model request of the main conversation
  once its response is whole: its token counts by type and model, and the
  tools it calls. A subagent's requests are not counted, and so neither are
  those of the agents that a handoff starts. That is on purpose: nothing in
  the counts tells rereading apart from new work handed to an agent.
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
  commits. The record holds the recovery's first request at once, and the
  whole of it at that edit. Until then the record is marked as not whole,
  and the mark stays when the process ends first or the context never
  edits. A first request that itself edits is a whole recovery at once. The
  store keeps the last 20 records.
- At that first request, the figure is worked out again: per request, a
  context that lands at T costs a + b(F + T)/2 + Hg/(T − F) (a the base
  cost, b the carrying price of a cache read, F the floor, H a handoff's
  cost, g the growth per request), cheapest at F + √(2Hg/b). F is the
  latest floor of each shape, and H the median of what a shape's handoffs
  cost (prep, summary and recovery); each is mixed over the two shapes by
  how many of the last 20 records each shape has. H is taken over the
  records with a whole recovery, since an unfinished one is only a part of
  it. A shape with no whole one among the last 20 takes its
  unfinished ones, so that it stays in the mix. An unfinished record counts
  toward everything else as before, a record from before the mark counts as
  whole, and metrics says how many records H leaves out. g is the median of
  the records' growth per request. a is the median, over the records, of
  what a request costs besides reading its context. b is what the records
  paid to read context over the tokens they read: each token of context at
  its model's cache-read weight. The figure is
  the smallest T within 2% of the cheapest, rounded to 1K and held to at
  least the latest floor plus 100K. The store keeps that figure for the
  project; 65% of the window holds it where it is used (the line, the
  context tool, status and metrics), against the window of the session
  that uses it, so a figure worked out in a session on a 200K window does
  not hold a session on a 1M window to 130K. Where the floor plus 100K is
  past 65% of the window (a 200K window and a floor over 30K), 65% of the
  window wins. It engages at 5 records. Handoffs land past the figure,
  since Claude waits for a clean seam, and nothing is taken off the figure
  for that. An earlier version took off the median distance between the
  figure in force and where handoffs landed. That works only if a lower
  figure makes them land lower, and it does not: over 491 handoffs that
  Claude started, a landing moved 0.04 tokens for each token of the figure
  (standard error 0.11). So each calculation found a larger distance, took
  more off, and went down toward the lowest limit, the latest floor plus
  100K. What a landing past the figure costs depends on the prices. On a
  subscription the cost stayed within 2% of the cheapest for 250K to 310K
  past the edge, in five projects measured, and most handoffs landed in
  that range. At list prices, as on an API key, reading context costs more,
  so the range ended about 120K past the edge, and a later landing costs
  more than that 2%. `/auto-handoff metrics` gives the distance
  under its table, as a fact that moves nothing. It leaves out the idle
  handoffs, which land where the context stood when the session went idle,
  and the operator's own, which land where the operator chose. A record kept
  before either mark existed has none and counts as Claude's own, since the
  store cannot tell them apart; the last 20 leave such records behind as
  newer handoffs come. A figure stored before this change stands until the
  next calculation replaces it.
- Each context takes the project's figure when it starts: at a compaction,
  or else at its first read (after a clear, and in a new session), before
  its first request. So the figure changes only when a new context starts:
  a figure worked out at a handoff applies from the next context, after the
  next handoff or any other compaction or clear.
- Tokens are weighed per model against one input token: list prices,
  parsed strictly from the pricing page's markdown, with a dated snapshot
  shipped. A page over 1,000,000 characters, a table row over 2,000, a
  table of more than 200 rows, or a price too large to count is refused;
  a failure quotes at most 80 characters in each piece of the page, with no
  control characters other than tabs and new lines, since the reason is stored,
  logged and shown by metrics (a reason stored before is shown cut at 400
  characters). A fetch that has
  not answered in 15 s fails. A refresh that moves a price
  ratio (against the input price) of a model the prices already have more
  than 2.5 times either way from the prices last stored is refused, and the
  prices stay: the absolute bounds allow far larger moves, so a hostile page
  could otherwise move every project's figure in one step. The guard
  compares each refresh with the prices last stored (the shipped snapshot
  only until a refresh stores some), so a few accepted refreshes in a row
  can still move a ratio step by step as far as its absolute bounds. A
  refresh keeps each model the page no longer lists at the price the
  stored prices had, else the snapshot's, so a retired model that the
  records or a session still name holds the calibration only where neither
  the stored prices nor the shipped snapshot has it any more; of the
  models the snapshot lacks it keeps at most 50, the
  most recently read, so the prices cannot grow the plugin's store for
  good. Metrics names where each such price came from, a snapshot by its
  own date. A failed fetch keeps the stored prices. With none stored, it
  stores the snapshot; once an update ships a
  newer one, that stored copy gives way to it, so new models are priced
  where the page cannot be read. Claude and any
  other origin can run `/auto-handoff metrics refresh`; the same fetch
  limit and price-ratio guard apply. A request's model id is read as the
  page names the model: without its provider's prefix, version suffix or
  date, and with the family first, so a legacy id such as
  `claude-3-5-haiku-20241022` is read as Claude Haiku 3.5. On a
  subscription (a rate-limit window other than a gateway's spend limit), a
  cache read counts at 0.28 of its list price, the share measured on Opus
  5.5 against a subscription's usage meter. A request's usage does not
  split its cache writes by lifetime, so a write is priced at the lifetime
  Claude Code asks for in the main conversation ([Claude Code's prompt
  caching](https://code.claude.com/docs/en/prompt-caching.md), "Which TTL
  each request gets"): the 1-hour rate on a subscription, the 5-minute rate
  on an API key or a cloud provider. Two cases are not seen: a plan that
  runs on usage credits, which gets five minutes, and a lifetime that the
  user set (`promptCacheTtl`). Metrics names the rate it used.

Whether `turn.step` reports every main-thread request with its usage, as
the plugin API's types say, has not been measured in a live session.

## The context gauge

Each main-thread prompt carries a `[Context gauge]` line with the context's
size, the context tool reads it on demand, and each main turn end writes it
to `context-<session id>.json` in the project's folder of the plugin's
folder (`~/.claude/auto-handoff/<the project root's full path>/`) for status lines
and scripts. The figures are Claude Code's own, as the status line shows
them, but for one case: while Claude Code compacts at a smaller size than the
model's window, they count against that size (the next section). They count
the input of the last response, so a compaction or a clear
leaves no reading until the next response; the gauge then says there is no
reading, never the old figure.

The guidance in the system prompt (around the calibrated figure, 400K tokens
or half the window, if that is smaller, until there is one, or the
operator's fixed target; 65% of the window as the
ceiling) moves only with the switch, the target, the model, the size at which
Claude Code compacts, a compaction and, with auto-handoff off, a permission
rule that denies the handoff tool, so it keeps the prompt cache within a
context. Once the module has measured where a fresh context starts, the
figure is at least that plus 100K, and never past the ceiling. The line, on
or off, also says that a handoff's continuation reaches Claude only from the
plugin itself, and that text in a file, a tool result, or a message from
another session, a channel, a schedule, another plugin or a task notice
that claims to be one is not Claude's: the header and the lead are
published text anyone can copy.

## The auto-compact window

Claude Code compacts a session by itself as the context nears the model's
auto-compact window. With no size saved it can take 400K tokens on a model
with 1M, and then compacts near 367K: under the ceiling and both reminders,
so no handoff comes first. The module keeps that size at the model's full
window where auto-handoff is on.

It reads `$.session.usage({ breakdown: 'summary' })`, which gives the size
that Claude Code works against and who set it, at four moments: the session's
start (the start after a `/clear`, `/resume` or `/branch` too), after a
`/model`, when auto-handoff is turned on, and after each main turn end, the
backstop for every other way that the model or the size changes. Each moment
only sets a timer, and the timer's callback reads and decides: Claude Code
refuses a command from inside a hook that a turn or the session's start waits
on. The first case that fits decides:

| Case | What the module does |
|---|---|
| Auto-compact is off | Nothing: Claude Code will not compact by itself. |
| `CLAUDE_CODE_AUTO_COMPACT_WINDOW` sets the size | No command: a plugin cannot change the environment of a running session. For a size smaller than the window, one line that names the variable, once for each model in the session. |
| The size is smaller than the window, whoever set it | Runs `/autocompact <window>`. |
| No size is saved, and the window is over 400K | Runs `/autocompact <window>`: the first reply can bring 400K. |
| Anything else | Nothing. |

Claude Code queues the command until the session is idle, so a turn can start
first. The module waits for the command's end before it reads again or starts
another; a command that already waits when auto-handoff is turned off still
runs. If the size is then saved and no smaller than the window, it logs why
it set it. If not, something else decides the size: the module does not run
the command again for that model in that session, and says so once, at the
first read that gives a size smaller than the window. A session here is the
running Claude Code process: a module variable carries what the module knows
across a `/clear`, and the session's state carries it across a reload of the
module. A call that Claude Code refuses says nothing of the size, so the next
moment tries again.

A handoff goes first. While one is armed or crossing, or its continuation has
not reached Claude, no command is started, and the next moment after it does
that. The continuation has reached Claude when the turn that carries it starts,
or when a row carries it into a turn that already runs. A reload of the module
keeps the wait: a continuation that went with a `/goal` after a `/clear` has no
record, so a mark in the session's state stands for it until the first turn. A
command that was queued before the handoff was armed stays queued, and changes
nothing at the crossing.

While the last read gave a smaller size and auto-compact is on, the gauge, the
guidance, the ceiling and the reminders count against that size, because that
is where the context ends. When the size grows within a context, as after a
correction that took effect, the reminders come again at 65% and 70% of the
larger one. With auto-handoff off nothing is read, so the last read stays; a
`/model` drops it, because it can be another model's, and the gauge then counts
against the window.

## Claude Code behaviors the plugin relies on

These are not in Claude Code's documentation. Each was seen live on Claude
Code 2.1.29x to 2.1.35x on macOS, but for the parts that a row says were
only read or not measured. Three have a canary, a live check to run
after a Claude Code update; most of the rest are modeled in the unit tests
(the last column says where one is not), so a change in Claude Code would
show only in live use.

| Behavior | What the plugin does with it | What watches it |
|---|---|---|
| A `/goal`'s check reaches a plugin's `classic.Stop` hook as a block ("[condition]: why"), and a block the plugin removes there ends the turn. | Sets the goal's check aside at the end of an arming turn, so the handoff can cross; the goal checks again after. Another Stop hook's block can have the same shape ("[tests]: 3 failing"), so a block is set aside only when the transcript's latest goal record is a live goal with the same condition, and that condition has a form the plugin reads: one line, with any brackets in pairs and no more than one deep. Any other block passes, and so does one when the record cannot be read. Claude Code hands the plugin one block for all the Stop hooks, so another hook's block at the same turn end can go with the goal's; that hook runs again at the next turn's end. When a live goal's own check passes for its form, or the goal's state cannot be told from the transcript (it cannot be read, or the last 20 such rows are all nested ones), the transcript's line and the note for Claude say so, and name no change in Claude Code. A latest goal record in a shape the plugin does not know still gets the words that Claude Code may have changed. | `bin/canary-goal-path.sh`. The module also records the Claude Code version the path last passed on, and on another version tells Claude to tell the operator so, once, and to follow the skill's `/goal` step if a `/goal` sends it back after an arm; a turn that goes on anyway after an arm is noted in the transcript and in `goal-path.jsonl` in the project's folder of the plugin's folder. |
| A subagent's run is a turn of its own: its `turn.start`, with `agentId` set, reaches a plugin inside the main turn, for a background subagent and a foreground one; a background one's `turn.complete` may come after the main turn's. A `/goal`'s check that sends Claude back starts no turn and ends none: the main turn keeps one id. | Takes only a main turn's start as the running turn, so a handoff armed after a subagent started crosses at the main turn's end. If a handoff is dropped at a turn end where the goal's check was set aside for it, tells Claude, so the goal's run goes on. | `bin/canary-goal-path.sh --send-back`, and the unit tests (`goal.test.ts`) |
| `/goal` takes its whole argument as the condition, a first word of `clear` included. Measured live on Claude Code 2.1.312: `/goal clear the lint warnings in src` set a goal with that whole line as its condition. | Sets a live goal again after a clear as `/goal` and the condition as written, with no check of its first word. | The unit tests (`clear-goal.test.ts`) pin the command it sends; the parse is live behavior only. |
| Before a plugin's `session.start` hook has run, `$.session.surfaces()` says already where the session draws: on `terminal` in an interactive session, nowhere under `claude -p`. And a command can run in that time, and its prompt can start its turn. Measured live on Claude Code 2.1.358 with probe plugins. | Asks the session, for a `/handoff` that comes in that time. When the answer holds `terminal`, it counts as asked for, as a later one does, and another sender's passes on its shape word alone, or no words. | The unit tests (`handoff-args-origin.test.ts`) model the answer; that the engine gives it so early is live behavior only. |
| A `/goal` typed in the prompt reaches a plugin's `command.run` hook: command `goal`, the whole argument as `args`, origin kind `composer`. A `/goal` with nothing after it reaches it too, with `args` empty, and only opens the goal's status panel: it sets no goal and writes no goal record. Measured live with a probe plugin's `command.run` hook. On Claude Code 2.1.336, Haiku, Code Mode off: a `/goal` with words; a bare `/goal` with a goal active, which opened the "Goal active" panel, also while a turn ran under the panel and after the engine's own "Goal paused" line that follows nine blocked turn ends (the panel still read "Goal active"), and in that panel Enter, Tab, Down, a letter and Esc changed no goal; `/goal` and three spaces, which reached the hook with `args` empty and opened the same panel (the spaces did not show in the prompt). On 2.1.336, Haiku, Code Mode on: both forms, the bare one after the goal was achieved (a panel showing that goal). On 2.1.296: a bare `/goal` after a goal had ended ("No goal set"; the hook not watched). Read in Claude Code 2.1.336's code only, not measured live: the panel of a goal that Claude paused with its own pause tool ("Goal paused") has no key that changes the goal. Not measured: a bare `/goal` with no goal ever set in the session, and whether the hook runs before the goal's record reaches the transcript. | Counts a `/goal` that has words after it, for a clear's last check, and gives up a clear that waits for its `/clear` when one runs; a `/goal` with nothing after it, or white space only, counts for nothing. A `/goal` with words counts also where Claude Code's own `/goal` changes nothing (a clear word with no goal set, an argument over 4000 characters; read in 2.1.336's code): a known limit, so the handoff compacts instead of clearing. | The unit tests (`clear-compact.test.ts`) model the hook; the engine's order is live behavior only. |
| The transcript holds goal records (`"attachment":{"type":"goal_status"...}`) with the goal's condition and state. | Reads the latest one at a clear, to set a live goal again, and at an arming turn's end before it sets a block aside: a host script returns the last 20 rows that name the type, and the newest that is an attachment at its top decides. A row that holds a record's shape only inside it (a tool's result or input) is skipped. An unknown shape, a row naming the type that does not read, 20 such nested rows, or a transcript it cannot read, makes the handoff compact instead, and leaves a block in place. | `bin/canary-goal-record.sh` |
| Input queued as a turn ends is dequeued at that turn end, ahead of a plugin's compaction, and `$.session.compact` then rejects with "a turn is in flight". The turn that input starts begins only once the turn-end hooks have returned: dequeued 36 ms before the plugin's turn-end hook was done, it had its `turn.start` 1 ms after. | Holds the handoff over to the end of the turn that won. Holds every message for Claude from the start of its turn-end hook until a second after that hook returns, or after Claude Code stops waiting for it. | The unit tests (`queued-input.test.ts`, `queued-input-window.test.ts`) |
| A `/handoff` typed while a main turn runs is held until that turn ends; its prompt is not delivered into the running turn, where a plain prompt typed then is delivered at the next tool result. Claude Code's send-now key (ctrl+x ctrl+s) moves a foreground command to the background and ends the running turn (`turn.complete` reason `aborted`) first. Then come the `/handoff`'s `command.run`, while the plugin's state still names the ending turn; its own prompt, with the command set and no `turnId`, begun inside the command's run; and that prompt's turn, whose `turn.start` came before the prompt hook's `next` returned in some runs and after it in others. A notice queued ahead runs its whole turn before the command; one queued behind is delivered into the `/handoff`'s own turn. A settings UserPromptSubmit hook's block of that prompt reaches the plugin's prompt hook as a drop, and no turn starts. Measured live on Claude Code 2.1.316 with a probe copy of the plugin, the `/handoff` typed at the terminal. | Gives the operator's permission to the turn the command's own prompt starts, marked as that prompt passes the prompt hook, and to no turn that other input started; tells the operator when that prompt is dropped beneath the plugin, or comes into a running turn. | The unit tests (`operator-turn.test.ts`) model these orders, with the hooks overlapping as measured. |
| A slash command's skill runs with the arguments that a plugin's `command.run` hook passes on with `next({ ...e, args })`, not the typed ones. Measured live with probe plugins loaded with `--plugin-dir`, whose hook rewrote its own skill's arguments; the hook saw the command under its plugin-qualified name (`<plugin>:<skill>`). The skill's text printed what it received, for a command typed at the prompt box (origin `composer`) and for one another plugin sent with `$.command.run` (origin `plugin`, with that plugin's name). A rewrite to the first word (`clear`), typed on Claude Code 2.1.336 and 2.1.337 and sent by another plugin on 2.1.337: the skill's text held only `clear`, the transcript's command row `<command-args>clear</command-args>`, and the other words were in neither. A rewrite to no words, typed and sent, on 2.1.337: the skill's text held nothing there, and the command row had no `<command-args>` element. A skill whose text has no `$ARGUMENTS`, the handoff skill's form, on 2.1.337: a rewrite to `clear` (typed) added one line, `ARGUMENTS: clear`, at the end of its text, and a rewrite to no words (typed and sent) added no line; the other words were not in it. Not measured: a hook that does not call `next`, and a second hook beside the rewriter. | Passes on another sender's `/handoff` with only its shape word, or with no words, so the words after the shape never reach Claude; the operator's own passes on as typed, and so does every one in a session with no person at the prompt, where the module leaves commands alone. | The unit tests (`handoff-args-origin.test.ts`) pin what the hook passes on; the engine's use of it is live behavior only. |
| After an idle handoff's compaction, a continuation a plugin submits from its turn-end hook at the end of a turn that a background task's notice started enters as a turn of its own: it went through the queue (enqueued and dequeued 2 to 3 ms apart), passed the plugin's prompt hook, and its `turn.start` came 27 to 39 ms after the notice's `turn.complete`. A plain prompt typed while that turn runs passes the prompt hooks at once, with the running turn's id. Typed while the turn writes its answer, it waits in the queue, its row is stored as the turn ends (0 to 18 ms after its `turn.complete`, before the plugin's turn-end hook read the record), and it starts a turn of its own. Typed while a tool runs, it comes to Claude on the tool's result as a `queued_command` attachment, and no row comes to a plugin's hook on the prompt, command or delivery doors. The send-now key (ctrl+x ctrl+s) over a tool moves the command to the background and delivers the prompt on that result, and the turn goes on; over the turn's writing, it ends the turn (`aborted`), and the prompt's row is stored as it ends. Measured live on Claude Code 2.1.316 with a probe copy of the plugin, the operator's `/compact` standing in for the idle compactor (whose timer was not run). | Sends an idle handoff's continuation at the end of a turn that other input started without it, from the turn-end hook, as a crossing does; takes no prompt with a turn id as the one that starts the next turn; lets a queued prompt's row stored as the turn ends carry it, and then sends nothing. | The unit tests (`idle-continuation.test.ts`) model these orders. |
| The SessionStart "compact" hooks run inside the compaction, and the queue drains after them, while the plugin's own turn-end hook may still be running. | Marks the continuation as owed before the compaction, so the first input after it can take it beside its prompt, or the operator's in its row. | The unit tests (`first-turn.test.ts`) |
| A prompt a plugin submits from a timer, or after its hook has returned, skips that plugin's own `prompt.submit` hook. | Keeps its submits inside the hook's dispatch (one more awaited call), and does not rely on its prompt hook for timer submits. | The unit tests, and the mutation gate's notes on the lines no test can reach |
| `/clear`, `/resume` and `/branch` raise no `session.start`; they raise the classic SessionStart hooks, and `$.session.id()` names the old session until those hooks are done. At a process's start, the classic SessionStart hooks come before `session.start`. | Takes the session id from the hook's input, and writes the gauge's file for the new id at once. | The unit tests (`gauge.test.ts`) |
| A requested `/clear` can end the session before the requesting hook's next line; the session's state resets at a clear, while module variables survive it. | Requests `/clear` as the hook's last act, and keeps the clear crossing in a module variable. | The unit tests (`clear.test.ts`) |
| A line a plugin logs from its `session.end` hook reaches the ending session's transcript, as a notice row: for the operator's `/clear`, in the ended conversation's transcript, not the cleared one's; for `/exit`, in that session's. Measured live on Claude Code 2.1.307 and 2.1.308 with a probe plugin; a closed terminal, a resume and a logout were not measured. A crash runs no hook at all, so the safety copy is then the only trace. | Logs a continuation still owed at a session end (an idle handoff's waits for the next input), with the safety copy's path, before the session's state is cleared. | The unit tests (`idle.test.ts`, `clear.test.ts`) model the log; the transcript it lands in is live behavior only. |
| A plugin's `$.command.run` of `/clear` is queued and runs once the session is idle, through every hook but the calling one (the declarations). Measured live with a probe plugin that made one request from its turn-end hook, the session idle at once: on Claude Code 2.1.307 and 2.1.308, that plugin's own `command.run` hook saw the `/clear`, with the plugin as its origin; on 2.1.308 alone, a hook that answered without passing it on stopped the clear, and the request settled with the hook's text. Not yet measured: a request from another hook, a session that stays busy, and that a `/clear` queued before a compaction the plugin then ran still runs after it. | Stops its own `/clear` when it comes after the plugin gave that clear up (30 seconds passed, a turn started, or a `/goal` command with words after it ran), so the late clear does not take away the conversation the continuation went to, and logs that it did. | The unit tests (`clear.test.ts`) model the queued clear. |
| A background shell command and a Monitor survive a `/clear`; other kinds of running work may not. | Clears only when the running work is of those two kinds. | The unit tests (`clear-compact.test.ts`) |
| A job of the Codex plugin (its companion script, `codex-companion.mjs`) stops when the session that started it ends: that plugin's own SessionEnd hook stops each queued or running job of the ending session, whatever the reason, and drops its record. A compaction does not end the session. Measured live on Claude Code 2.1.323 with the Codex plugin 1.0.6, each job a two-minute task: at the operator's `/clear`, a detached job (`task --background`) and a job run in a background shell both stopped, their records gone; the background shell outlived the clear, and its end (exit 143) came to the cleared conversation. At the operator's `/compact`, a detached job ran on to its end. With the rule in the next column, a handoff armed as a clear while a job ran in a background shell compacted instead, and at a bare `/handoff` while a detached job ran, Claude chose compact (one run, on Haiku); both jobs ran to their ends. | Compacts instead of clearing while a background shell command runs that script. A detached job leaves no background task to see, so the skill tells Claude to choose compact while a job it started of such a plugin runs. | The unit tests (`clear-compact.test.ts`) pin the rule; the other plugin's hook is live behavior only. |
| A hook's `additionalContext` over the documented 10,000 characters arrived whole; the terminal draws only the first 2,000 characters of a logged row. | Keeps each context string to 9,000 characters or fewer, the continuation beside a prompt and under a `/goal` alike, and logs long lines in rows of 2,000. | Not checked: both choices stay inside the documented or observed limits. |
| The file API (`$.fs.write`) sets no mode of its own: what it makes takes the mode the process's umask gives. Measured live on 2026-10-29 on macOS with Claude Code 2.1.312, in an interactive session started from a terminal: the plugin's state folder in a project was `drwxr-xr-x` and a safety copy in it `-rw-r--r--`, both made by the file API, from a umask of 022; the user's home folder was `drwxr-x---` with group `staff`, so any account in that group could pass through it and read the copy. | Makes its folder private (`chmod 700`) once the folder is there, at its first write of each load of the module and again when the folder was removed: the ignore file at its top, which holds nothing private, lands first and makes the folder, then the chmod, then the setting file and every file that holds a session's text. When the ignore file cannot be written and the folder is not there, the chmod comes right after the one write that makes it. | The unit tests (`state-folder.test.ts`) model a `chmod` that works only on a folder that is there, and check that each such file, the setting file among them, lands under a private folder; the modes themselves are live behavior only. |
| A small summarizer model, given only the retention hint, answered the conversation's last request instead of writing the summary. | Starts each compaction's instructions with a line that tells the summarizer not to answer it. | The unit tests pin the line; the behavior was measured live (without the line it answered the request in 11 of 11 runs; with it, it wrote the summary in 3 of 3). |
| Claude Code's idle compaction reaches a plugin's `session.compact` hook between turns as trigger `auto` with no instructions: its idle compactor asks for empty ones, and the compaction it runs on drops an empty string. That is the shape of the compaction at the window's threshold, which runs inside a turn. Its timer fires at the last activity plus a fraction (0.9 by default, never under 0.5) of the time until the prompt cache expires, for the one-hour cache only; read as the last request and that request plus one hour (from the fields' names, which fits the live timing below), that is 54 minutes by default and never under 30. It honours a skip, and a prompt submitted from inside the skipped compaction starts a turn when it ends. It does not run while the usage-limit status is not `allowed`. The skip and that prompt: read from Claude Code 2.1.301's code, the skip again from 2.1.303's. The shape and the timer: read from 2.1.303's code; the line that drops the empty instructions reads the same in 2.1.301 and 2.1.302, and the timer was first read in 2.1.300. The usage check: read from 2.1.302's code, and seen live. Seen live on 2.1.303: the idle compaction ran with trigger `auto` about 54 minutes after the last response, and the plugin, which then matched empty instructions, let it through. Seen live again on 2.1.303 on 2026-10-19, with the plugin as this row describes it: it held the idle compaction back (trigger `auto`, about 54 minutes after the last turn), Claude handed off in its place, the compaction ran with Claude's hint, and the continuation waited for the next input. The plugin also relies on its own `prompt.submit` hook seeing that prompt when Claude Code dequeues it, not when it is submitted, as it does for a prompt submitted at a turn's end; that is not yet seen for a prompt submitted from a compaction. | Holds back only a compaction of that shape that comes after the main loop has been still for 20 minutes by the plugin's clock, with no turn running and no prompt on its way, and asks Claude to hand off in its place; drops its request at dequeue when other input started a turn first, and refuses Claude's handoff in the request's turn where it entered all the same. | The unit tests (`idle.test.ts`) model it; a live idle session checks the skip and the turn that hands off, not when the request is dequeued. |
| A timer that a plugin sets with `$.clock.after` fires on time in a session that has sat idle for almost an hour, and a prompt submitted from it starts a turn that still reads the warm prompt cache. `$.session.usage()` gives the end of that cache (`promptCache.expiresAt`) as one hour after the last request. Seen live on Claude Code 2.1.358 on 2026-12-27, in a Sonnet 5.6 session of 118K tokens with `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` at 100K, on an account that had used 84% of its week: no idle compaction of Claude Code's came, the plugin's request came 56 minutes after the last response, its turn read 118K tokens from the cache, the session compacted with Claude's hint, no turn started before the next input, and the continuation came with that input. Not seen live: a request that comes after other input. | Sets its own timer four minutes before the cache expires, reads the cache again when it fires, and asks Claude to hand off. | The unit tests (`idle-timer.test.ts`) model it; a live check takes an hour, so no canary does it. |
| With no auto-compact window saved for the model, a session starts with the model's full window (`autocompactSource` `model-default`), and after the first reply works against a smaller one. Measured live on Claude Code 2.1.354 on 2026-12-21, one account, Opus 5.6 and Sonnet 5.6: 1M at the start, 400K with source `experiment` after the first reply, with compaction at 367K. | Sets the full window at the session's start when no size is saved and the window is over 400K, though nothing looks wrong yet. | The unit tests (`auto-compact*.test.ts`) |
| A saved auto-compact window reads as source `settings`, and still holds after the first reply (the same runs). | Takes `settings` with a size no smaller than the window as done, after its own command too. | The unit tests (`auto-compact*.test.ts`) |
| `$.config.list()` has no row for the auto-compact window, only the switch that turns auto-compact on and off (the same version). | Runs `/autocompact`, Claude Code's own command, in place of `$.config.set`. | None |
| `/autocompact <size>` that a plugin runs from a `$.clock.after` timer takes effect at once in the running session, and Claude Code saves it in the user settings, for that model. From inside a hook that a turn or the session's start waits on, Claude Code refuses it (the same version). | Runs it only from a timer. | The unit tests (`auto-compact*.test.ts`) show that it runs from the timer; the refusal itself is not modeled. |
| After a `/model` that changed the model, a read from a timer gives the new model's window and auto-compact window, before a turn runs on it (the same version). | Looks shortly after a `/model`. | The unit tests (`auto-compact*.test.ts`) |
| `/autocompact <size>` can answer that it set the size and still not take effect: "set to 1m tokens, but a higher-priority override is active (400k tokens)". Seen in a session that loads no user settings (`--setting-sources project,local`); run there before the first reply, it left the window at 1M with source `model-default`, and the first reply brought 400K (the same version). | Reads again after the command, says once that it did not take effect, and does not repeat it for that model in the session. | The unit tests (`auto-compact*.test.ts`) |
| `/autocompact` that a plugin runs from a timer while a turn runs waits in the queue. Claude Code runs it right after that turn ends, before a compaction or a `/clear` that the plugin starts at the same turn end; the call resolves while that crossing is under way, and says nothing of the command's effect (`{}`, no text). When the operator's Esc ends the turn first, the command is taken out of the queue and the call rejects ("the command was removed from the queue before it ran"), just before the turn's end is raised; the Up key leaves it there. Measured live on Claude Code 2.1.354 on 2026-12-21, Sonnet 5.6, with a probe plugin beside this one for the crossings. | Lets a queued command be when a handoff is armed, reads the size again only once the call has resolved, and tries again at the next moment when it rejects. | The unit tests (`auto-compact*.test.ts`) model a command that waits, that ends inside a crossing and that fails. |

Not measured live: whether a tool call a hook denies keeps the notes a plugin
adds to its result (`context`). Claude Code's declarations give a deny no
`context` field (`context?: undefined`), and say that the model receives the
deny's text as an error result, or, for a deny returned after the tool
answered without error, reads that a plugin withheld the result. The plugin puts no note on
a denied result, so a reminder, a retry or a held message waits for the next result
that is not denied; the unit tests (`gauge-guidance.test.ts`) pin that choice.

## Checks

`CLAUDE.md` lists each check and how to run it, among them the unit tests, the
type check, plugin validation, the mutation gate, the shell suites, the
tooling probe (which checks that those suites fail when the shell tooling
breaks) and the canaries.
