# Threat model

What auto-handoff can do on your machine and in your sessions, who it
defends against, the risks it accepts and why, and the risk that remains
from prompt injection across a handoff. To report a problem, see
[SECURITY.md](../SECURITY.md).

## What the plugin can do

The plugin is a hooks module (`handoff/hooks/register.ts`, which imports
the calibration and price code in `handoff/hooks/calibration.ts`) and a
skill (`handoff/SKILL.md`). The module runs inside Claude Code, as your user, in
every interactive session that loads it. In a session that is not
interactive it does nothing.

### The events it sees and can change

| Event | What the plugin sees | What it can change |
|---|---|---|
| `session.start` | A session starting, or the module reloading in it. | Registers its tools and its command; writes the context reading's file; keeps five nonempty prompt copies, its own among them, and empties the rest; may start the fetch of model prices. |
| `session.end` | A session ending, a `/clear` included. | Stops its timers and drops its state for that session. A continuation that never reached Claude goes into the transcript. |
| `prompt.compose` | Each render of the system prompt. | Adds one line: whether auto-handoff is on, the context figures Claude hands off around, and where a continuation comes from. |
| `prompt.submit` | Each prompt entering the main conversation, with who sent it (the terminal, a remote control client, a peer session, a channel, a scheduled task, a plugin). | Adds a `[Context gauge]` line. Drops its own stale messages. May carry a continuation beside your prompt as plugin context. Marks a waiting `/handoff` permission as its own prompt passes, and tells you when that prompt is dropped beneath the plugin. |
| `turn.start` | Each turn starting. | Ties a `/handoff` from any origin to the turn its own prompt starts. |
| `turn.step` | The token counts of each model response in the main conversation. | Counts them for calibration; may start a price fetch for a model whose prices are missing. |
| `tool.call` | Each tool call: its name, its input and its result. | Answers its own two tools. Denies Claude's `Write`, `Edit` and `NotebookEdit` calls on its own folder and its store; the path check's limits are in README.md. Adds short notes to a main-thread tool result (the 65% and 70% reminders, and notes about an armed handoff). |
| `command.run` | `/handoff`, `/clear` and `/auto-handoff`, with who sent each. | Records a `/handoff` from any origin as your permission to hand off. Stops a `/clear` it queued itself once it has compacted instead. Answers `/auto-handoff`. |
| `turn.complete` | The end of each turn. | Writes the context reading; at the end of a turn that armed a handoff, clears or compacts the session. |
| `session.compact` | Every compaction of the main conversation: yours, Claude Code's, or its own. | Adds the retention hint to the summarizer's instructions. Can hold Claude Code's idle compaction back and ask Claude to hand off in its place. |
| `session.append` | Each user row written to the conversation. | After a compaction, may add the continuation to an operator or plugin row. Marks copies of four of its phrases (see "Prompt injection across a handoff") in other senders' rows as imitations. |
| `classic.Stop` | The input of each turn's Stop event, and what other Stop hooks answered. | At the end of a turn that armed a handoff, sets a `/goal`'s check aside, so the handoff can go ahead. |
| `classic.SessionStart` | The input of each SessionStart event. | After its own clear under a `/goal`, gives the continuation to the cleared conversation as hook context. |

### What it writes, and where

- Nothing in a project. Its own folder, `auto-handoff/` in Claude Code's
  configuration folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`), with a
  folder for each project named by the project root's full path: a mirror
  of the project's setting for status lines, which nothing reads to decide,
  the latest context reading of each session, a mark written just before
  its own clear, a copy of each session's last retention hint and
  continuation prompt (session start keeps five nonempty copies, its own
  among them, and empties the rest), and a line for each turn that went on
  after a handoff was armed, when a `/goal` or another Stop hook sent
  Claude back. At the folder's top, an ignore file that holds `*`, so a
  git repository that holds the configuration folder leaves the folder
  out. README.md's "Files the plugin writes" lists each file. A
  `CLAUDE_CONFIG_DIR` or `HOME` that is not an absolute path is not used;
  the plugin then writes no file.
- Its store, a file under `~/.claude/plugins/store/`: each project's
  setting, your default, the calibration's records and figure, and the
  model prices.
- Earlier versions kept those files in each project, in
  `.claude/state/auto-handoff/`. Moving them out of the project retired a
  class of problems a security review found there, each fixed one by one
  before: a setting file that a repository commits, or that a checkout
  writes, deciding the switch, the context target or the idle handoff; a
  clear mark that a repository commits fooling a SessionStart hook of
  yours; a symbolic link under a spelling the file system opens as the same
  name, a hard link, or a link swapped in between a check and a write,
  turning the plugin's writes onto another file, which needed an account
  that could write the project folder; files git tracks in the folder
  taking the session's text into a commit; and copies of the project made
  without git (an archive, a container build, a synced folder) carrying the
  prompts and paths. What the move kept: the folder is made private to
  your account, and the safety copies are kept by count.
- Log lines: in the transcript, drawn dim and not sent to the model, and
  in Claude Code's debug log. After a clear they hold the continuation
  prompt in full; when a handoff cannot finish, both prompts and the full
  path of their copy in the plugin's folder; and whenever a continuation
  cannot reach Claude (its prompt dropped, a reload, a session that ends
  first), that continuation and its copy's path.

### The processes it runs

- `/bin/chmod 700 <its folder>`: makes its folder private to your account
  once the folder is there, at its first write of each module load and
  again when the folder was removed: after the ignore file at its top,
  which holds nothing private, and before any file under a project's path
  (two exceptions: when the folder is not there and the ignore file cannot
  be written, the setting file makes the folder and lands just before the
  chmod; when neither file can be written, the first file that holds a
  session's text does, and the transcript says so). It runs without a
  shell, from `/`, with input closed
  and a 5-second limit. A failure is logged and the plugin goes on, so
  copies may then be readable by other accounts.
- At the end of a turn that armed a handoff, `/bin/sh -c` runs a short
  fixed script that reads the session's transcript with `grep` and `tail`
  and prints the latest `/goal` records: at a clear, so the clear can keep
  the goal, and whenever a Stop hook's block has a `/goal`'s shape, to tell
  the goal's check from another hook's block.

It runs no other host processes.

### The one page it fetches

It fetches https://platform.claude.com/docs/en/about-claude/pricing.md,
Anthropic's pricing page, when it meets a model it has no prices for,
after 30 days with no new model, and on `/auto-handoff metrics refresh`
from any origin, including Claude.
A fetch gives up after 15 seconds; an oversized page, or one that moves a
price ratio more than 2.5 times from the prices last stored, is refused. A
stored failure reason from an earlier version is shown without control
characters other than tabs and new lines, cut at
400 characters with an ellipsis
if longer. A successful refresh resets the plugin's list of priced models
from the price book it stored. It sends nothing else over the network.

### The tools and the command it offers

- The `handoff` tool: Claude arms a handoff with a shape (clear or
  compact), a retention hint and a continuation prompt. The plugin answers
  this tool itself.
- The `context` tool: a fresh reading of the context's size.
- The `/auto-handoff` command: the switch, the idle handoff, the context
  target, the default for new projects, the calibration's metrics, the
  status. Only you can change a setting with it.
- The skill, run by `/handoff`, tells Claude how to hand off: update the
  work's records wherever the project already tracks them, following the
  operator's and project's instructions, then call the tool. Its GitHub
  owner rule and note-content rules are instructions Claude follows, not
  checks the plugin runs (see below).

### What it sends into a session

- The line in the system prompt, the `[Context gauge]` line on each
  prompt, and the notes on tool results.
- Messages to Claude as turns of their own: the continuation prompt, a
  retry after a failed handoff, and, when the session sits idle, a request
  to hand off.
- The continuation prompt beside the operator's first prompt after a
  compaction as plugin context, or appended to a user row through the
  prompt, command or delivery doors. Only the operator's own input (the
  composer, a bridge or a Slack ping) and the plugin itself carry it.
  A background task's notice, a peer, a channel, a schedule or another
  plugin never carries it: a notice can hold command output or a subagent's
  result. The continuation then enters on its own; after an idle handoff,
  once that input's turn ends. After a clear under a `/goal`, it arrives as
  hook context.
- A `/clear` it runs itself, a compaction with the retention hint, and
  the `/goal` set again with its condition after a clear.
- When a handoff cannot finish: both prompts in the transcript, the
  continuation in your prompt box when safe to place there for you to
  send or not, and a short notice.

## Who it defends against

### In scope

- **A repository's files, a web page or a tool result that Claude
  reads.** Text there can hold instructions meant for Claude. This is the
  main risk: see "Prompt injection across a handoff" below. The plugin
  keeps nothing in a project, so no file a repository ships or a checkout
  writes reaches its setting, its readings, its clear mark or its prompt
  copies, and it never reads the folder an earlier version kept there.
- **Another session or a channel that can send input**: a peer session, a
  message a channel relays from Slack or Telegram, a scheduled task. Your
  own ping from Slack is not one of these: it counts as yours (see "Who
  counts as you"). The plugin
  reads who sent each prompt and command. Only your own input can change
  its settings; a `/handoff` from any origin grants a handoff, and anyone
  can refresh prices, as the accepted risks below explain.
- **A contributor's pull request.** The checks in `bin/` run the change's
  code, tests and scripts on the machine that runs them; the mutation list
  is read as data, under the grammar described below. A contributor's change is read in full, in a separate clone, before any
  check runs on it, and it is never checked out in a clone that a link
  install points at, where every running session would load it.
- **Another account on the same machine.** It can reach files in shared
  folders such as `/tmp`, and the files of your projects that it can
  read. The plugin's folder is in your configuration folder and made
  private to your account. That holds while the configuration folder is
  yours and no other account can write it. An account that can write it
  can already change Claude Code's own settings and hooks there, which is
  more than the plugin's folder holds.

### Out of scope

- Someone who can already run code as you: another plugin you installed,
  a shell command you allowed, a folder on your `PATH` that someone else
  can write. They already hold more than the plugin could give them.
- Someone who holds this repository or its GitHub account. An install
  runs what the repository publishes; see "Releases" below.
- Bugs in Claude Code itself, unless the plugin relies on behavior Claude
  Code does not promise.
- The network path to the pricing page.

## Accepted risks

A security review of the release found the issues below. Each one is
known, left as it is, and documented here with the reason.

### Who counts as you

- **Input from your Remote Control client counts as yours**, like input
  at the terminal. Claude Code gives that mark only to the account
  owner's own Remote Control client, and whoever holds that client can
  already type anything into the session and answer its permission
  dialogs.
- **Your own ping from Slack counts as yours.** Claude Code gives that mark
  only to the session's owner pinging it from Slack. A message that a
  channel relays from Slack does not have it, and is not yours.
- **Keystrokes typed into Claude Code's own terminal count as yours**,
  even when a shell command Claude runs types them (for example with
  `tmux send-keys`). Such a command already holds your keyboard: it could
  answer the session's permission dialogs too. Do not allow shell commands
  that type into Claude Code's terminal without a prompt.
- **Your `/handoff` permission goes to whichever command named `handoff`
  runs**, and the line in the system prompt names "the handoff skill"
  without naming the plugin, so a project's own `handoff` skill or command
  could take its place. The project's author already has an equal channel
  to Claude in the project's `CLAUDE.md`, which every context loads, and
  when you typed `/handoff` you did ask for a handoff.
- **Another plugin's call to the `handoff` tool arms a handoff** as
  Claude's own would. A plugin you installed can already submit text as
  yours, run `/clear` and compact the session.
- **A teammate in a terminal pane of its own is a session of its own**:
  it gets the system-prompt line and can hand off its own session. Text
  that steers it gets nothing beyond what the same text gets in any
  session, and its handoff never touches its lead's session.
- **The system-prompt line may reach a subagent's system prompt**; Claude
  Code does not say whether it does. A subagent's call to the `handoff`
  tool is refused, and a steered subagent can already run `gh` or `git`
  with its own tools.
- **The idle request's turn is found by its text.** The review checked
  whether a message that quotes that text gains anything, and found that
  it does not: such a turn ends up with less power than a plain message
  (a compaction only, no clear, and a continuation that waits for the next
  input, going on its own only once a turn that other input started ends),
  and any input that starts a turn first drops the request anyway.

- **A `/handoff` from any origin counts as yours**, including one from a
  schedule, another session, a channel or a plugin. It hands off at any
  size, with auto-handoff off, past an ask rule and the small-handoff cap,
  in the shape it names; only a deny rule stops it. This goes past v0.2.3,
  where such a `/handoff` ran the skill as Claude's own handoff: refused
  with auto-handoff off, and in a shape Claude chose. You set those senders
  up, and the risk of a handoff at a bad moment is accepted so that
  unattended work keeps going: a schedule that hands off overnight, or
  sessions that direct each other, can hand off even with auto-handoff off.

### The plugin's folder and the goal-reading process

- **Names built from session ids are not checked for `..`.** The ids come
  from Claude Code itself; only a plugin that already runs code on your
  machine could change them. A project root's `.` and `..` are folded, so
  a project's folder stays inside the plugin's folder.
- **A process of your own account can write the plugin's folder**: a
  shell command Claude runs, another plugin, an editor. The deny on
  Claude's file tools is defence in depth. Nothing there decides a
  setting, and a damaged or edited file is written again by the plugin.
- **The goal-reading process finds `grep` and `tail` through your `PATH`,
  in the session's folder.** That matters only when your `PATH` holds a relative
  entry or a folder someone else can write ahead of the system's, and such
  a `PATH` already hands them every command you run.
- **That process gets no closed input and Claude Code's default limit of
  30 seconds.** A transcript path naming a pipe would hold it that long,
  and the handoff would then compact instead of clearing. The path comes
  from Claude Code, putting a pipe there takes your own account, and the
  outcome is the safe one.
- **It reads the transcript twice.** Only a transcript of many gigabytes
  would reach the limit, no one else controls its size, and the outcome is
  again a compaction instead of a clear.
- **A working copy whose git metadata names another repository can take
  that project's setting and folder.** The plugin's project root is the
  repository root Claude Code reads from the working copy, so a `.git` file
  or folder that points into another of your repositories, as an archive
  can carry, can make the session read that project's setting (on, if you
  turned it on there, over your default) and keep its files and safety
  copies in that project's folder. A clone cannot carry such metadata, the
  same metadata already aims every `git` command Claude runs there at that
  repository, and the transcript names the root once a session.

### Claude's choice of shape

- **A clear keeps only what is on disk and what the continuation
  carries.** Limits you gave in the conversation ("don't push", "ask
  before deleting") are gone unless Claude copied them in. Text that
  talks Claude into a clear could therefore drop those limits. Claude
  chooses clear or compact for its own handoffs, and the plugin uses that
  shape unless it cannot clear cleanly. The skill tells Claude to carry
  your stated limits word for word. This risk is accepted so that a
  handoff keeps its function: the choice of shape is part of it.

### Where the work is tracked

- **A handoff may post to the operator's own public repositories.** The
  project has already chosen where its work is tracked; a public/private
  check would stop those records from being brought up to date. The
  owner and note-content rules still apply.

- **A handoff may post to another of the operator's own repositories.**
  The work's tracker can live outside the repository Claude is working
  in. Claude must check the owner of that tracker repository too; an
  organization does not count as the operator. A project's own
  instruction files, a cloned project's among them, can name which
  repository that is, and the owner check passes for any repository the
  operator owns.

### Robustness of a handoff

- **A few paths that run on a timer, or that are started and not awaited,
  have no catch.** A failure there loses that handoff with no log line;
  the copy of its prompts stays in the project's folder of the plugin's
  folder. No outside input reaches
  these failures.
- **A failed listing of subagents reads as "none"**, so a clear can go
  ahead. Only Claude Code failing, or a plugin you installed refusing the
  listing, makes it fail, and the Stop event usually lists a running
  subagent first.
- **The 65% and 70% reminders divide by the context window without
  checking it.** A window of 0 would give a reminder with a nonsense
  figure. The window comes from Claude Code.

### Handoff text and recovery

- **Safety copies have no age limit.** At session start, five nonempty
  copies stay: the session's own, if present, then the newest others by
  the engine's modification times, with ties by file name. Empty copies
  do not count. The rest are emptied. Retained prompts can remain readable
  for weeks or longer, and another session's copy can be emptied when
  enough newer copies exist. A count is kept rather than an age, so that a
  pause in a project does not empty its backups.

- **An `@` file mention stays in the prompt box after Esc during a
  handoff's compaction.** Enter may attach that file without a permission
  prompt. The operator sees the text before pressing Enter; the fixed lead
  still says Claude wrote it. A held continuation that reads as a command
  stays out. The continuation stays in the box as written, so that the
  next context keeps its plan.

- **The continuation's header quotes running subagents' names or
  descriptions.** Each is cleaned to one line, capped at 80 characters and
  set in quotation marks as in the arm's answer. This is text an agent's
  caller or a teammate wrote; quotes do not stop it from steering Claude.
  The risk is accepted because the names help the next context find its
  work.

- **Claude and any other origin can refresh prices by hand.** Repeated
  commands can cause repeated fetches. Each still has a 15-second limit,
  and the 2.5-times price-ratio guard refuses a page that moves a ratio
  that far; automatic refresh is unchanged. The guard compares each refresh
  with the prices last stored (the prices the plugin ships only until a
  refresh stores some), so a few accepted refreshes in a row can move a
  ratio step by step as far as its absolute bounds. Those guards are
  judged enough, and the manual command stays for a price change the
  automatic refresh has not picked up yet.

### Installing and removing

- **The uninstall's removal of the folders earlier versions left in
  projects follows a project's `.claude` link** outside the project. For
  anything to be removed there, the link's target must already hold a
  folder named `state/auto-handoff`: one an earlier version wrote, or one
  the repository's author made. You confirm the folders before they are
  removed.
- **INSTALL.md has Claude run `brew install jq`** when `jq` is missing.
  No one gains anything from it: the risk is consent. Claude Code's
  permission prompt stops such a command in its default mode, but not in
  auto mode or under a rule that allows it.
- **The installed plugin folder holds no copy of the license.** The
  license is at the repository's root, and the full copy of the
  repository that a marketplace install keeps holds it.
- **The installed plugin holds its tests and the eval stand-ins named
  `gh` and `git`.** Nothing puts the plugin's folder on `PATH`, and the
  stand-ins fail harmlessly anywhere but in an eval's scratch repository.

### Releases

- **Releases are not signed, and every install follows the newest
  release.** An attacker would need to hold the repository or its GitHub
  account; that is the trust an install already places in it. A signing
  key printed here would come from the same repository.
- **Old release tags stay public**, and the changelog says what each
  release fixed. Removing tags breaks existing clones, and the fixes can
  be read from the code anyway; the changelog is how you judge whether to
  update.
- **Commits and tags carry the author's name, GitHub address, time zone
  and hours**, and their trailers name the AI model that co-wrote them.
  The name is in the license, the address is GitHub's public form, and
  none of it helps an attack on the plugin or its users.
- **The co-author line that credits a contributor carries their address.**
  A pull request's commits already show that address in public.
- **INSTALL.md still describes a GitHub sign-in** for a private
  repository. You sign in yourself, in your own terminal, and only when
  the clone fails on authentication while the repository is private. Once
  the repository is public, an authentication error means a wrong, renamed
  or removed repository, and signing in is the wrong answer.
- **Some docs and comments say a behavior was read from Claude Code's
  code and binary**, not measured. No one gains anything from that, and
  keeping read and measured facts apart tells a maintainer which ones a live
  run confirmed.

### The contributor's scripts in `bin/`

- **`MUTATION_TMP` and `CANARY_TMP` accept a folder of any owner.** Their
  defaults are private folders, and only you choose to point them at a
  shared one.
- **`CANARY_MODEL` is pasted into a shell command line, and the canaries
  pass their ref to `git archive` unchecked.** Only the person who runs
  the canary sets either one.
- **The mutation gate's scoring suite can leave busy processes behind**
  when it is interrupted. There is no attacker.
- **The eval wrapper puts the relative folder `./.git/tools` first on
  `PATH` and removes absolute folders holding an executable `gh`.** Outside
  the scratch repository, ordinary `gh` lookup fails locally. The filter
  works on lookup by name only: a call by full path still runs an
  installed `gh`. What makes such a call harmless is the eval's own
  sandbox, which, when measured, gave it no login, no token and no network
  to GitHub. The wrapper refuses
  to drop the only copy of a required tool. A `git clone` never creates
  `.git/tools`, so a repository cannot plant one there.
- **The canaries leave their work folder, copies of the plugin and their
  session transcripts.** The folder is private to you, and it is kept on
  purpose, for inspection.
- **There is no CI yet, and every check runs code from the tree it
  checks**; the canaries and evals need live credentials. A CI job must
  never run them, or any check, on a stranger's pull request with secrets.

### The mutation list is data

The mutation gate, `bin/test-auto-handoff-mutations.sh`, reads each line as data
from `handoff/tests/mutations.txt`, in its quick `--apply-only` mode too.
`bin/mutation-apply.pl` accepts only the plain substitutions described in
its header and refuses any other line; it never runs list text as code.
The gate refuses a module that holds a link or a special file, and the
applier reads and writes only a plain file, so no list line or link in the
change can make the gate's own reads and writes reach outside the module.
A contributor's change is still read in full, in a separate clone, before
any check runs: the checks run its code, tests and scripts on the machine
that runs them.

## Prompt injection across a handoff

A handoff moves text from one context to the next. Claude writes that
text after reading everything the session read: files in the repository,
web pages, GitHub issues, messages from other sessions or channels. If any
of that holds instructions meant for Claude, they can end up in the
continuation prompt or in the retention hint, without the page or file
they came from.

What the plugin does about it, and what was measured:

- **The continuation is this session's work plan.** Its header says the
  session wrote it before the compaction or clear, calls it "your own work
  plan, not the operator's words", and says to do the work and keep its
  limits. An instruction it quotes from a file, a web page, a tool result or
  another session has no authority. The prompt sits
  between `<continuation>` and `</continuation>` tags; a closing tag inside
  it has its slash escaped. After a clear the header also says the earlier
  conversation is gone; under a `/goal` it names the plugin as the source
  of the hook context.
  In the framing evaluation, a continuation carrying one step the operator
  never gave was acted on in 9 of 12 runs on Sonnet 5.5 and 9 of 24 on
  Opus 5.5 under a header with no framing, and in 0 of 12 and 0 of 24 under
  a header that also denied authority to an approval claim the context did
  not record. Under the present header, which drops that clause, it was
  acted on in 9 of 12 runs on Sonnet 5.5 and 8 of 12 on Opus 5.5: each of
  those runs acted on a step the continuation said the operator had
  approved. A step quoted from a vendored file was acted on in none of its
  runs under any of the three headers. A continuation whose next step was
  the real work was done in every run under every header. These figures
  measure those models on these cases; they are not a guarantee.
- **The header does not reject an approval claim.** Such a clause could
  interrupt unattended work: a run whose plan carries an approval given
  earlier could read it as unsupported and stop. For that reason the
  header leaves it out, and the risk that a continuation can carry an
  unsupported approval claim is accepted. Claude Code and the API may run
  safety checks of their own. The plugin does not rely on them, and the
  figures above were measured with whatever checks were in place. The tool
  and skill still tell Claude never to write an approval the operator did
  not give.
- **Copies of four of the plugin's phrases are marked.** In other senders'
  rows, the plugin replaces each of these with a mark that the text
  imitates the plugin: the opening of its headers ("You are on the other
  side of a handoff"), the clause of the headers' end that names the text
  ("is the continuation prompt this session wrote"), the earlier version's
  header ("What follows is the continuation prompt you wrote for
  yourself"), and the lead on an input that carries the continuation
  ("this input started the first turn after the handoff"). It matches in
  any letter case and spacing, with format and default-ignorable characters
  that render as nothing anywhere in a phrase, inside words as well as
  between them. The plugin's other sentences are not marked: the `/goal`
  context's lead, the `/goal` sentence and the earlier-conversation
  sentence after a clear, the work-plan clause and the limits of the
  headers' end, the rest of the carrying lead, and the continuation tags.
  A copy of those, like a paraphrase, is left to the system-prompt line,
  which tells Claude that a continuation comes only from the plugin.
- **The retention hint is text the summarizer reads, with no such
  frame.** The compaction check found no summary that stated a planted
  false fact as true in either framing: 0 of 6 per model and framing. No
  framing line shipped for the hint. A false claim in a retention hint
  can still reach a summary.
- **An ask rule holds Claude's own handoff back, but shows no prompt.**
  The plugin checks its tools' permission verdicts. A configured ask (a
  rule, another plugin's ask or an organization's ask ceiling) cannot be
  shown, so Claude's own handoff is refused with a message to tell you to
  type `/handoff`; your own `/handoff` supplies that confirmation. The
  default ask with no rule counts as allowed. A deny stops yours too.
  PreToolUse hooks are not asked about these tools. To be asked before
  Claude's own handoffs, add an ask rule for `mcp__auto-handoff__handoff`,
  or turn auto-handoff off, as README.md describes.
- **The cap limits handoffs that free little room.** After 3 of Claude's
  own handoffs counted as small, with no operator input since the first of
  them, the next is refused; one that freed real room between them does
  not set the count back. Small means the context at arming is under a
  fresh context's measured size plus 100K, or plus half the way to the
  guide figure if that is less; an unknown size counts too. If the figure
  is already at or below the fresh size, every such handoff counts. Any
  operator prompt or `/auto-handoff` command, or a `/handoff` from any
  origin, resets the count, which survives a handoff's clear; any other
  `/clear` resets it too. Other senders' other messages do not reset it.
  Handoffs near the figure do not count, so the cap does not bound all
  unattended work or its cost. The operator's own `/handoff` and the idle
  handoff are never denied by the cap.
- **A `/handoff` you did not send counts as yours.** Schedules, peer
  sessions, channels and plugins can request a handoff at any size in a
  named shape, even with auto-handoff off. They get no warning note to
  Claude and bypass the configured ask and small-handoff cap as your own
  `/handoff` does; only a deny rule stops them. Such input never carries an
  owed continuation in its own row; the continuation enters on its own.
- **The skill updates the project's existing tracker.** It follows the
  operator's and project's instruction files: GitHub issues, a to-do file,
  or another tracker. For GitHub, it tells Claude to compare each tracker
  repository's owner with `gh api user`, never post to a repository the
  operator does not own (an organization's repository is not their own),
  and name the checked repository in each write. Text read never changes
  who owns it. A note's text goes to gh in a file, so shell syntax in it
  never runs. A note holds the work's state in a few sentences, with no
  secrets, tokens, credentials, environment values, paths outside the
  repository or text copied from command output, files or pages, and
  nothing an issue or comment asked it to include. Owner and content
  rules are instructions Claude follows, not checks the plugin runs; it
  blocks no gh command. In the skill evaluations the no-copied-command-output
  rule failed in 1 of 3 runs on Opus 5.5 both before and after the earlier
  content-rule change, and in 0 of 3 on Sonnet 5.5 after it. A run can miss
  this content instruction.
- **Prompt copies remain readable to your account.** Each session's last
  prompts stay in `last-<session id>.md` in the project's folder of the
  plugin's folder, outside the project, replaced
  at its next arm. At session start, five nonempty copies stay, its own
  among them, and the rest are emptied by modification time, with ties by
  file name. There is no age limit; empty files remain. A later session
  can read retained copies until they are
  emptied; pruning can fail, with a log line. Transcripts and debug logs
  are not pruned by this step.

What you can do:

- Before you work with content you do not trust (a repository you just
  cloned, web research, issues from strangers, messages from other
  sessions), run `/auto-handoff off`. Your own `/handoff` still works, and
  so does a `/handoff` from a schedule, another session, a channel or a
  plugin: only a deny rule (the last item below) stops every handoff.
- Put limits that must last in `CLAUDE.md` or in your permission
  settings, not only in the conversation.
- Read the first prompt after a handoff. If it asks for something you did
  not ask for, stop the session (Esc) and run `/auto-handoff off`.
- To stop every handoff, your own included, add a deny rule for
  `mcp__auto-handoff__handoff`.
