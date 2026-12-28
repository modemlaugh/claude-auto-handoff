# Threat model

What auto-handoff can do, who it defends against, its assets, trust zones
and trust boundaries, what can go wrong at each crossing, the security
controls that answer those threats, and the risks that are not remediated.
To report a problem, see [SECURITY.md](../SECURITY.md).

Known risks that are not remediated are listed under "Risks that are not
remediated"; each has an entry in the project's findings record, in
`docs/findings/open/`.

## Model of real use

Three kinds of people use what this repository holds.

- A person who installs the plugin and works with Claude Code on work that
  goes on past one context. The plugin's hooks module hands off only in
  interactive sessions. The inputs there: prompts and commands, each
  marked with who sent it; the files, web pages, tool results and
  messages that Claude reads; the continuation prompt and the retention
  hint that Claude writes; the pricing page that the plugin fetches; the
  repository that an install or an update downloads; what other Stop
  hooks answered; the session ids, transcript paths, project roots and
  context window that Claude Code supplies; the names or descriptions of
  running subagents, which the continuation's header quotes; and the
  working copy's git metadata, from which Claude Code reads the project
  root. Where the module hands nothing off, as in `claude -p`, the skill still
  runs, and for a handoff the operator asked for it uses its print path
  (see "What the plugin can do").
- A contributor or the maintainer who runs the checks in `bin/` on a
  change. GitHub runs most of these checks on its hosted runners, from the
  workflows in `.github/workflows/`: on each pull request to `main` (an
  outside contributor's only after the maintainer approves the run), on
  each push to `main`, every six hours for a new Claude Code version and
  the pricing page, and by hand. The type check, the live canaries and the
  evals do not run there: each needs a signed-in Claude Code, the type
  check for the declarations that only such a session writes. The inputs
  on GitHub: the change's code, tests, scripts and mutation list.
- The maintainer who publishes a release. The input there: the tree that
  is published.

### In scope

- **A repository's files, a web page or a tool result that Claude
  reads.** Text there can hold instructions meant for Claude. Text that
  another plugin you installed shows to Claude counts as such content.
  This is the main risk: see "Prompt injection across a handoff" below. The
  plugin keeps nothing in a project, so no file a repository ships or a checkout
  writes reaches its setting, its readings, its clear mark or its prompt
  copies, and it never reads the folder an earlier version kept there.
- **Another session or a channel that can send input**: a peer session, a
  message a channel relays from Slack or Telegram, a scheduled task. Your
  own ping from Slack is not one of these: it counts as yours (see "Operator
  input"). The plugin
  reads who sent each prompt and command. Input that another plugin sends
  is checked like any other sender's. Only your own input can change
  its settings; a `/handoff` from any origin grants a handoff, and anyone
  can refresh prices, as described below.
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
  What such a plugin shows to Claude, and the input it sends, are in scope,
  as said above.
- Someone who holds this repository or its GitHub account. An install
  runs what the repository publishes; see "Inherited controls" below.
- Someone who holds GitHub's hosted runners or its Actions service. The
  checks there rely on what GitHub maintains: see "Inherited controls".
- Bugs in Claude Code itself, unless the plugin relies on behavior Claude
  Code does not promise.
- The network path to the pricing page.

### Focus areas

A focus area is a part of this repository that a vuln hunt searches
hardest, for the classes of vulnerability named with it, because of its
job. Its files are in a vuln hunt's scope although they are no part of
what the plugin's users run.

- **Public repository gate** (`git-hooks/`, `bin/privacy-gate.py`,
  `release/published-paths.txt`). Searched hardest for sensitive data
  exposure. Its job is to keep private files and text out of the public
  repository: it refuses a push that carries a file off the published
  list, a private keyword, a hidden detail of a picture that names a local
  path, this machine or its account (a name of four characters or more,
  but for generic ones such as `user` or `admin`) or gives a position, or
  that no check can read, any other file that is not UTF-8 text, a file
  embedded in a text as a base64 data address, or content that a judging
  reader does not call clean, and a commit that stages a file off the
  published list. A way past it publishes what it exists to hold back.

## What the plugin can do

The plugin is a hooks module (`handoff/hooks/register.ts`, which imports
the calibration and price code in `handoff/hooks/calibration.ts`) and a
skill (`handoff/SKILL.md`). The module runs inside Claude Code, as your user, in
every session that loads it. In a session that is not interactive it hands
nothing off, offers no tool and sends no message; two of its checks still
run there: it refuses Claude's file-tool calls on its own folder and its
store, and it marks copies of its own phrases in other senders' rows as
imitations.

### The events it sees and can change

| Event | What the plugin sees | What it can change |
|---|---|---|
| `session.start` | A session starting, or the module reloading in it. | Registers its tools and its command; writes the context reading's file; keeps five nonempty prompt copies, its own among them, and empties the rest; may start the fetch of model prices; sets the timer of the auto-compact window's check (see "What it writes, and where"), and after a reload the idle handoff's. |
| `session.end` | A session ending, a `/clear` included. | Stops its timers and drops its state for that session. A continuation that never reached Claude goes into the transcript, but for one whose handoff still waits for its own `/clear` when the session ends another way (F-052), and but for one that your own prompt had taken and was still on its way with: each stays only in the safety copy. |
| `prompt.compose` | Each render of the system prompt. | Adds one line: whether auto-handoff is on (with it off, also whether a permission rule stops every handoff), the context figures Claude hands off around, and where a continuation comes from. |
| `prompt.submit` | Each prompt entering the main conversation, with who sent it (the terminal, a remote control client, a peer session, a channel, a scheduled task, a plugin). | Adds a `[Context gauge]` line. Drops its own stale messages, but for those a timer sent, which skip this event. May carry a continuation beside a prompt, from any sender, as plugin context. Marks a waiting `/handoff` permission as its own prompt passes, and tells you when that prompt is dropped beneath the plugin. |
| `turn.start` | Each turn starting. | Ties a `/handoff` from any origin to the turn its own prompt starts. A main turn that starts while a handoff's `/clear` waits makes that handoff compact instead. In the turn of its own idle request that comes after other input, refuses Claude's handoff. |
| `turn.step` | The token counts of each model response in the main conversation, and its tool calls: their names, a skill's name and a Bash call's command. | Counts the tokens for calibration, and reads from the calls where a handoff's steps begin and which response first edits a file or commits after one; may start a price fetch for a model whose prices are missing. |
| `tool.call` | Each tool call: its name, its input and its result. | Answers its own two tools. Denies Claude's `Write`, `Edit` and `NotebookEdit` calls on its own folder and its store; the path check retains the limits in F-046. Adds short notes to the result of Claude's own main-thread tool call: the 65% and 70% reminders, notes about an armed handoff, a retry or another message that waited for a tool result, and the word that the `/goal` path is not verified on this Claude Code version. |
| `command.run` | `/handoff`, `/clear`, `/goal`, `/model` and `/auto-handoff`, with who sent each. | Records a `/handoff` from any origin as your permission to hand off, and passes on another sender's `/handoff` with only its shape word, or none. Stops a `/clear` it queued itself once it has compacted instead. Counts a `/goal` with words after it, from any origin, and passes it on as it came; one that comes while a handoff's clear is checked or waits for its `/clear` makes that handoff compact instead. Answers `/auto-handoff`; your `on` and `default on` also set the timer of the auto-compact window's check. After a `/model`, from any origin, sets that timer too; it passes the command on as it came. |
| `turn.complete` | The end of each turn. | Writes the context reading; at the end of a turn that armed a handoff, clears or compacts the session; sends a continuation that still waits when a turn that started without it ends, and sends it once more when the turn that had it beside another sender's input ends in an error or a safety refusal; sets the timer of the auto-compact window's check, and the idle handoff's: shortly before the prompt cache expires, with the session still for 20 minutes and under 99% of the plan's usage used, it asks Claude to hand off, once per idle stretch. |
| `session.compact` | Every compaction of the main conversation: yours, Claude Code's, or its own. | Adds the retention hint to the summarizer's instructions. Can hold Claude Code's idle compaction back and ask Claude to hand off in its place. |
| `session.append` | Each user row written to the conversation. | After a compaction, or after its own clear with no `/goal`, may add the continuation to an operator row or this plugin's own row. Marks copies of four of its phrases (see "Prompt injection across a handoff") in other senders' rows as imitations. |
| `classic.Stop` | The input of each turn's Stop event, and what other Stop hooks answered. | At the end of a turn that armed a handoff, sets a `/goal`'s check aside, so the handoff can go ahead. |
| `classic.SessionStart` | The input of each SessionStart event. | After its own clear under a `/goal`, gives the continuation to the cleared conversation as hook context. After a `/clear`, a `/resume` or a `/branch`, sets the timer of the auto-compact window's check. |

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
  the plugin then writes no file through its file API; the engine manages
  its store separately.
- Its store, an engine-managed file under `plugins/store/` in Claude Code's
  configuration folder (also following `CLAUDE_CONFIG_DIR`): each project's
  setting, your default, the calibration's records and figure, the model
  prices, and the `/goal` path's record: the Claude Code version on which a
  handoff under a `/goal` last worked, with the time and that session's id,
  and the version last noted to Claude. The plugin sets no permissions on that store; who can read
  it depends on the engine's file mode and the containing folders' permissions,
  rather than the system-specific control "Private folder".
- One setting of Claude Code's own, through Claude Code's own command: the
  auto-compact window, the size at which Claude Code compacts by itself. In
  an interactive session where auto-handoff is on, the plugin runs
  `/autocompact` with the model's full window when the size is smaller, or
  when none is saved and the window is over 400K tokens, but never where an
  environment variable sets the size or where Claude Code's own compaction
  is turned off. Claude Code saves
  it in your user settings, for that model and for every project, and it
  stays there when the plugin is removed. The plugin never edits a settings
  file itself, and the one value that it passes is a number that Claude Code
  reported.
- Earlier versions kept those files in each project, in
  `.claude/state/auto-handoff/`. Moving them out of the project retired a
  class of problems previously remediated one by one: a setting file that a repository commits, or that a checkout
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
  first, but for the two cases in the `session.end` row above), that
  continuation and its copy's path.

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
  the goal, and whenever a Stop hook's block has a `/goal`'s shape or, at a
  turn end where a `/goal` checks, opens with a bracket as its check does,
  to tell the goal's check from another hook's block.

It runs no other host processes.

### The one page it fetches

It fetches https://platform.claude.com/docs/en/about-claude/pricing.md,
Anthropic's pricing page, when it meets a model it has no prices for,
after 30 days with no new model, and on `/auto-handoff metrics refresh`
from any origin, including Claude.
A fetch gives up after 15 seconds; an oversized page, or one that moves a
price ratio more than 2.5 times from the prices in force, is refused. Those
are the prices last stored, or the ones shipped with the plugin when none
are stored or the stored ones are a copy of an older shipped set.
The current parser includes short quoted page fields in some failure
reasons; these reach Claude through refresh replies and metrics. A
stored failure reason, including one kept by an earlier version, is shown
without control
characters other than tabs and new lines, cut at
400 characters with an ellipsis
if longer. A successful refresh resets the plugin's list of priced models
from the price book it stored. It sends nothing else over the network.
The skill has Claude write notes to the project's trackers with Claude's own
tools, for example GitHub issues in a repository the operator owns; that
path is at "Tracker instructions".

### The tools and the command it offers

- The `handoff` tool: Claude arms a handoff with a shape (clear or
  compact), a retention hint and a continuation prompt. The plugin answers
  this tool itself.
- The `context` tool: a fresh reading of the context's size.
- The `/auto-handoff` command: the switch, the idle handoff, the context
  target, the default for new projects, the calibration's metrics, the
  status. Only you can change a setting with it. The shipped default for
  a project with no setting and no operator default is on, with idle handoff on.
- The skill, run by `/handoff`, tells Claude how to hand off: update the
  work's records wherever the project already tracks them, following the
  operator's and project's instructions, then call the tool. Its GitHub
  owner rule and content rules are instructions Claude follows, not
  checks the plugin runs (see below). Where the module hands nothing off, as in
  `claude -p`, and only for a handoff the operator asked for, the skill
  has Claude print the commands and the continuation for the operator to
  run and paste: the skill's print path.

### What it sends into a session

- The line in the system prompt, the `[Context gauge]` line on each
  prompt, and the notes on tool results.
- Messages to Claude as turns of their own: the continuation prompt; a
  retry after a failed handoff; the word that the retries stop, that the
  continuation could not be delivered, that a handoff was cancelled or
  dropped, or that a `/goal` was not set again; and, when the session sits
  idle, a request to hand off.
- The continuation prompt beside the first prompt after a
  compaction, or after its own clear with no `/goal`, as plugin context,
  whoever sent that prompt, or appended to a
  user row through the prompt, command or delivery events. Only a row of the
  operator's own input (the
  composer, a Remote Control client (the bridge), or the operator's own
  Slack ping) or of the plugin itself carries it.
  The row of a background task's notice, a peer, a channel, a schedule or
  another plugin never does: a notice can hold command output or a subagent's
  result. Beside such input the plugin's lead says that the input did not
  come from the operator and gets no authority from coming with the
  continuation. After a clear under a `/goal`, it arrives as
  hook context.
- A `/clear` it runs itself, a compaction with the retention hint, and
  the `/goal` set again with its condition after a clear.
- An `/autocompact` it runs itself (see "What it writes, and where"), whose
  answer stands in the transcript.
- When a handoff cannot finish: both prompts in the transcript, and a
  short notice. An empty prompt box can also get the next step, for you to
  send or not: `/clear`, or `/compact` with the hint, while nothing was
  compacted, and the continuation only once the handoff has compacted or
  cleared. When the plugin
  stops its retries, the box gets it only if the plugin's message to Claude
  does not enter.

### Operator input

Input from your Remote Control client counts as yours, like input at the
terminal. Claude Code gives that mark only to the account owner's own
Remote Control client. Your own ping from Slack counts as yours; a message
a channel relays from Slack does not. Keystrokes typed into Claude Code's
own terminal count as yours, also when a shell command Claude runs types
them, for example with `tmux send-keys`.

## Assets

| Asset | What it is | Why it matters |
|---|---|---|
| Operator authority | What Claude treats as the operator's instructions and approvals. | Keeps other parties from directing the session. |
| Session work | Plans, limits, goals, prompts and running work. | A handoff must preserve the work and its limits. |
| Account files | Files and secrets reachable by the user account. | Exposure, damage or execution can affect the whole account. |
| Project records | Repositories, trackers and their work records. | Writes can expose content or misdirect work. |
| Check machine | The machine and credentials used for contributor checks. | Candidate code executes there. |
| Published content | Release files, history and metadata. | Users install this code and trust its public record. |
| Session budget | Context capacity, execution time and usage charges. | Unnecessary work consumes the operator's resources. |

## Trust zones and trust boundaries

![The system overview: the trust zones, their trust boundaries with their counts of threats by status, and the count of data flows between them](diagrams/threat-model-system-overview.svg)

![Breakout diagram of the trust zone Plugin: its trust boundaries with their threats and the risks under each, and every data flow](diagrams/threat-model-zone-plugin.svg)

![Breakout diagram of the trust zone Operator's account: its trust boundaries with their threats and the risks under each, and every data flow](diagrams/threat-model-zone-operators-account.svg)

![Breakout diagram of the trust zone Check environment: its trust boundaries with their threats and the risks under each, and every data flow](diagrams/threat-model-zone-check-environment.svg)

![Breakout diagram of the trust zone Published repository: its trust boundaries with their threats and the risks under each, and every data flow](diagrams/threat-model-zone-published-repository.svg)

The system overview shows the trust zones and the count of data flows between them; each trust zone that holds trust boundaries has a breakout diagram. A coloured box is a trust boundary, and its colour is the worst status among its threats: red for not mitigated, orange for accepted risk, yellow for partially mitigated, green for mitigated. A breakout diagram lists each trust boundary's threats and, beside each threat, the risks under it that are not remediated; `S:` marks a system-specific control and `I:` an inherited control, with its maintainer in brackets. In a breakout diagram, a data flow's name is a row of the box at its arrow's outer end. A red arrow marks an attacker in scope; a red arrow leaving a box shows information that the attacker reads. A grey arrow between boxes shows content passed from one trust boundary to another.

### Trust zones

| Trust zone | What is in it | Trust level |
|---|---|---|
| Operator input | The operator's terminal, Remote Control and own Slack ping. | May change settings and approve work. |
| Operator's account | Account tools, repositories, trackers and terminal display. | Executes authorized work under existing account permissions. |
| Plugin | The plugin code, store and configuration-folder files. | Runs as the user and supplies handoff context. |
| Claude Code | Engine events, origin marks, permission verdicts and transcript records. | Supplies session identity and enforces its own permissions. |
| Model output | Claude's plans, tool arguments and summaries. | May propose actions but cannot confer operator approval. |
| External content | Project files and metadata, pages, tool results and tracker text. | May supply data and project instructions but not operator authority. |
| Other senders | Peer sessions, channels, schedules and task notices. | May request a handoff but may not change settings. |
| Other accounts | Other local users and shared temporary folders. | May access shared files but not the operator's private configuration. |
| Candidate change | Contributor code, tests, scripts and mutation descriptions. | Must be reviewed before execution in a separate clone. |
| Check environment | The maintainer's check processes and scratch sessions, and the workflow runs on GitHub's hosted runners. | Executes reviewed candidate code with the runner's access. |
| Published repository | The branch `main`, whose plugin list, install guide and status line steps with their example script installs read, the branch `stable`, whose `handoff/` installs load, and release metadata. | Supplies trusted installed code, from `stable` at a release; repository takeover is out of scope. |

### Trust boundaries

#### Input origins and settings

Prompts and commands cross from the terminal, Remote Control, Slack, peers,
channels and schedules into setting changes, handoff grants and the words
a `/handoff` passes on to the skill. In the
hooks module this includes isMine, carries, grantSteps, prompt.submit,
command.run and turn.start. In the other direction, the model's window and
the auto-compact window that Claude Code reports cross into one setting of
Claude Code's own: the plugin runs `/autocompact` with the full window, which
Claude Code saves in the user settings.

Outer trust zones: Operator input, Other senders, External content, Claude Code
Inner trust zone: Plugin
Entry points: prompt.submit; command.run; turn.start; the context's usage
Files: `handoff/hooks/register.ts`

#### Session files and recovery

Engine project roots, session ids and stored text meet file writes, pruning
and recovery. The hooks module handles these at session.start, session.end,
tool.call and classic.SessionStart.

Outer trust zones: Claude Code, External content, Other accounts, Model output
Inner trust zone: Plugin
Entry points: session.start; session.end; tool.call; classic.SessionStart
Files: `handoff/hooks/register.ts`

#### Goal transcript process

Claude Code supplies the transcript path whose goal records decide whether
a clear can preserve a goal. The hooks module reads it through the goal-
reading process and goalRecord at turn.complete and classic.Stop. The transcript
also holds text Claude wrote, which the process reads. The process
uses the session's working folder by the engine default; no cwd is supplied.

Outer trust zones: Claude Code, External content, Model output
Inner trust zone: Plugin
Entry points: transcript path; goal records; turn.complete; classic.Stop
Files: `handoff/hooks/register.ts`

#### Handoff execution

Claude supplies the shape, continuation and retention hint; tool
permissions and session events decide whether and how they enter the next
context. They enter through tool.call and armHandoff. The hooks module
handles header, enclosed, neutralized,
prompt.compose, prompt.submit, session.append, session.compact,
turn.complete and classic.SessionStart. A prompt from any sender that starts
the first turn after a handoff gets the continuation beside it; after a clear
under a `/goal`, the continuation comes as hook context instead.

Outer trust zones: Claude Code, External content, Other senders, Model output
Inner trust zone: Plugin
Entry points: handoff tool; prompt.submit; session.append; prompt.compose; session.compact; turn.complete; classic.SessionStart
Files: `handoff/hooks/register.ts`

#### Tracker instructions

Project instructions and work records meet the skill's instructions for
tracker writes and ownership checks, and for how the text of a note, a
commit message or a printed prompt reaches the shell or the operator's
paste. These are instructions Claude follows with its own tools.

Outer trust zones: External content, Model output, Other senders
Inner trust zone: Operator's account
Entry points: handoff skill; tracker selection; gh writes; commit messages; print path
Files: `handoff/SKILL.md`

#### Pricing and calibration

The pricing page, stored prices and model usage meet parsing, ratio checks
and the handoff figure. This includes parsePrices, fetchPage, movedRatio,
readCalibration and calibrate, and turn.step in the hooks module.

Outer trust zones: Claude Code, External content, Other senders
Inner trust zone: Plugin
Entry points: pricing page; stored price book; metrics refresh; turn.step
Files: `handoff/hooks/calibration.ts`, `handoff/hooks/register.ts`

#### Installation and updates

Repository downloads, plugin stores and discovered paths meet install,
move, update and removal commands the user has Claude run. The move script
is embedded in the installation instructions: the guide fetches itself from
`main` with `curl` or `gh`, cuts the script out and checks its SHA-256
before the operator runs it. The README's status line steps have Claude
fetch the example script from `main` in the same way, check its SHA-256, and
add its block to the operator's own status line script or set it as the
account's status line command, which Claude Code then runs again every five
seconds, in an idle session too.

Outer trust zones: External content, Other accounts
Inner trust zone: Operator's account
Entry points: installation procedure; fetched move script; the README's status line steps and the fetched example script; cleanup paths; a gone project's folder in a shared temporary folder
Files: `INSTALL.md`, `README.md`

#### Contributor checks

A contributor's tree and mutation list meet checks that execute code, copy
files and apply substitutions. Type checking reads Claude Code's supplied
declarations from a shared temporary folder or an explicit path; document
checks read the change's prose and code.

Outer trust zones: Candidate change, Other accounts
Inner trust zone: Check environment
Entry points: mutation list; test processes; declarations path; document checks
Files: `bin/test-auto-handoff-mutations.sh`, `bin/mutation-shard.sh`, `bin/mutation-summary.py`, `bin/test-mutation-shard.sh`, `bin/test-tooling-probe.sh`, `bin/mutation-apply.pl`, `bin/mutation-guard.py`, `bin/typecheck.sh`, `bin/docs-check.py`, `CLAUDE.md`, `CONTRIBUTING.md`, `handoff/tests/`, `handoff/types/index.d.ts`, `bin/test-auto-handoff-mutation-scoring-env.sh`, `bin/test-auto-handoff-mutation-scoring.sh`, `bin/test-canary-goal-path.sh`, `bin/test-canary-goal-record.sh`, `bin/test-canary-permission-prompt.sh`, `bin/test-ci-check-prices.sh`, `bin/test-ci-checks.sh`, `bin/test-ci-report-failure.sh`, `bin/test-ci-version-gate.sh`, `bin/test-ci-version-result.sh`, `bin/test-ci-version-retry.sh`, `bin/test-ci-version-workflow.sh`, `bin/test-docs-check.sh`, `bin/test-goal-path-check.sh`, `bin/test-goal-record-check.sh`, `bin/test-install-guide.sh`, `bin/test-release-install-check.sh`, `bin/test-command-hint.sh`, `bin/test-eval-gh.sh`, `bin/test-eval-graders.sh`, `bin/test-skill-gh-writes.sh`, `bin/test-skill-hint.sh`, `bin/test-skill-print-path.sh`, `bin/test-skill-sources.sh`, `bin/test-install-move-script.sh`, `bin/test-peer-message-checks.sh`, `bin/test-plugin-eval-env.sh`, `bin/test-plugin-eval.sh`, `bin/test-privacy-gate.sh`, `bin/test-statusline-example.sh`, `bin/test-typecheck.sh`

#### Eval and canary sessions

Contributor-supplied eval cases, stand-in tools and canary transcripts meet
live session execution and result checking. Other accounts can read or alter work files when the runner selects a shared override folder; default folders are private to the runner. Transcript rows come from the test sessions, and eval text and stand-in responses come from the candidate fixtures.

Outer trust zones: Candidate change, Other accounts
Inner trust zone: Check environment
Entry points: eval cases; stand-in tools; canary model and ref; the release install check's marketplace source and model; work-folder overrides; transcript rows
Files: `bin/plugin-eval.sh`, `handoff/evals/`, `bin/canary-goal-path.sh`, `bin/canary-goal-record.sh`, `bin/release-install-check.sh`, `bin/canary-lib.sh`, `bin/goal-path-check.py`, `bin/goal-record-check.py`, `bin/peer-message-rows.py`, `bin/transcript_rows.py`

#### Public repository gate

Staged changes and commits proposed for a push meet checks that decide
which paths and content may enter the public repository. Run as `text`, the
gate scans and judges a text for a pull request, an issue or a comment in the
same way. For a pushed binary file, the push check has `exiftool` read
the file's bytes, as the maintainer's account.

Outer trust zones: Candidate change, Model output, Other accounts
Inner trust zone: Published repository
Entry points: staged patch; proposed commits and tags, with a commit's other headers (a signature, a merged tag) and the names of the refs that a push writes; a pushed binary file's bytes and hidden details; a text for a pull request, an issue or a comment; a `CLAUDE.md` in a folder above the reader's working folder
Files: `git-hooks/`, `bin/privacy-gate.py`, `release/published-paths.txt`

#### Continuous integration

GitHub runs the workflows in `.github/workflows/` on its hosted runners.
`checks.yml` runs on each pull request to `main`, with the pull request's
own tree and its own copy of the workflow, on each push to `main`, and by
hand. `new-claude-code.yml` runs every six hours and by hand, with the tree
of the branch it runs on, `main` on the schedule: it checks each new Claude
Code version that npm lists, and the pricing page, and opens a public issue
when a check job fails (the pricing check's setup or fetch error, exit 2,
fails its job and opens none), or on the eighth consecutive run with no
answer and no failed job for the same version and commit, and on each later
such run (a forced one, or one after an eighth whose report failed). Earlier
no-answer runs save only the count (none when the job that reads it gives
no answer) and retry on the schedule. A verdict
resets the count. A failed check job reports at once, even when the verdict
job or a later job gives no answer. The exact version runs the
everyday checks on Linux except shellcheck, twelve Linux mutation shards,
and a short macOS install, validation and unit-test check, plus the same
Homebrew shellcheck as pull request CI. The aggregate requires every job
and complete shard coverage; a failed job names its step ahead of cancelled,
skipped or absent results, which otherwise give `no-verdict`, a mutation
shard's among them. A shard that got no machine hides a failed one in the one
result that GitHub gives the twelve, so a failed shard leaves a mark of its
own, an artifact; when the marks cannot be downloaded, the shards count as
failed unless all passed. Shards that all passed but do not cover the whole
list count as a failed `mutation-gate`. A failure record is saved only after the issue report succeeds,
so the schedule skips a reported failure on the same commit, but retries a
failed report. A run whose version lookup fails opens one issue, for the
step `version lookup`, and saves no record. Pull requests, npm's version list and the pricing page
meet the checks here, and the text written into failure issues. A run on an
outside contributor's pull request starts only after the maintainer
approves it. No workflow reads a secret or runs the canaries or the evals.
`checks.yml` also runs the tooling probe, `bin/tooling-probe.sh`, in shards:
it copies the published files of the pull request's tree into scratch
folders, makes one small change in each copy, and runs the tree's own shell
suites there, as the other jobs run the tree's own suites.

Outer trust zones: Candidate change, External content
Inner trust zone: Check environment
Entry points: pull request runs; version lists; pricing page; failure reports
Files: `.github/workflows/`, `bin/ci-checks.sh`, `bin/mutation-shard.sh`, `bin/mutation-summary.py`, `bin/ci-version-gate.sh`, `bin/ci-version-result.sh`, `bin/ci-version-retry.sh`, `bin/ci-check-prices.sh`, `bin/ci-report-failure.sh`, `bin/tooling-probe.sh`

#### Status line

Claude Code's status data and the plugin's setting file meet the example
script that prints a status indicator to the terminal.

Outer trust zones: Claude Code, External content, Other accounts
Inner trust zone: Operator's account
Entry points: status JSON on stdin; context and setting files; git metadata in a shared folder above the project
Files: `examples/statusline.sh`

#### Releases

A marketplace install reads the plugin list from `main`: Claude Code keeps
a clone of the repository that follows `main`, and a new install takes the
list's entry from it. The entry names the branch `stable`, by the
repository's full HTTPS address, and the folder `handoff/`: an install made
from it fetches that folder from `stable` into Claude Code's plugin cache
and loads that copy. It takes a moved `stable` at a version change, and
ignores a version change on `main`; `stable` moves only at a release. An
install keeps the source it was made from: one made from the earlier entry,
`./handoff` in the marketplace's clone of `main`, still takes `main`'s
`handoff/` at a version change, until it is uninstalled and installed again,
and a link install follows its clone: the guide's update pulls `stable`,
on a clone that is on `stable`, and on another branch it stops and offers
the move to the marketplace install. The plugin and hooks
manifests in `handoff/` decide what an install loads, under the install and
update steps of the install guide, which a session reads from `main`, as it
does the README's status line steps and the example script that they fetch.

Outer trust zones: Candidate change
Inner trust zone: Published repository
Entry points: plugin list's entry, install guide, status line steps and example script, read from `main`; `stable`'s `handoff/`; plugin manifest; hooks manifest; updates at a version change; an install made from the earlier entry
Files: `.claude-plugin/marketplace.json`, `handoff/.claude-plugin/plugin.json`, `handoff/hooks/hooks.json`, `INSTALL.md`, `README.md`, `examples/statusline.sh`

### Files that hold no trust boundary

| File or folder | Why it holds no trust boundary |
|---|---|
| `CHANGELOG.md` | Release history; no code or session instructions are loaded from it. |
| `LICENSE` | License text; no runtime crossing. |
| `SECURITY.md` | Disclosure policy for people, not executable instructions. |
| `docs/how-it-works.md` | Explanatory documentation, not loaded by the plugin. |
| `docs/threat-model.md` | The published model, not loaded by the plugin. |
| `docs/findings/open/` | Findings entries are text; nothing loads them as code or instructions. |
| `docs/findings/closed.md` | The closed log: past remediations; nothing loads it as code or instructions. |
| `docs/diagrams/auto-handoff-process.dot` | Diagram source, not runtime code. |
| `docs/diagrams/auto-handoff-process.svg` | Rendered explanatory diagram. |
| `docs/diagrams/threat-model.dot` | Drawing source; nothing loads it as code or instructions. |
| `docs/diagrams/threat-model-system-overview.svg` | Explanatory drawing; nothing loads it as code or instructions. |
| `docs/diagrams/threat-model-zone-plugin.svg` | Explanatory drawing; nothing loads it as code or instructions. |
| `docs/diagrams/threat-model-zone-operators-account.svg` | Explanatory drawing; nothing loads it as code or instructions. |
| `docs/diagrams/threat-model-zone-check-environment.svg` | Explanatory drawing; nothing loads it as code or instructions. |
| `docs/diagrams/threat-model-zone-published-repository.svg` | Explanatory drawing; nothing loads it as code or instructions. |

## Threats

The attacker names below abbreviate the four in-scope parties: content Claude
reads, other sessions or channels, contributor changes, and other local
accounts. "No attacker: a mistake" covers operator or engine mistakes,
including recorded tradeoffs that give no in-scope attacker new authority.
Some older findings describe already-held authority or deliberate public
metadata; their rows preserve those decisions without bringing the
excluded attacker into scope. Where only its publisher can write a page,
"Content that Claude reads" names that text carrier, not an independently
writable channel for another sender.
Each impact names an asset: high means operator authority, account-code
execution, or loss or exposure of files or secrets; medium means limited
loss, a wrong setting or wasted cost; low means nuisance. Likelihood is high
for ordinary use, medium for deliberate action with ordinary means, and low
for unlikely conditions, with today's security controls. A status is one
of four: mitigated (security controls answer it, and no known risk is
under it), partially mitigated (security controls lower the risk, and a
known part remains), not mitigated (nothing answers it, and nothing
accepts it), accepted risk (nothing answers it, and the risk is
accepted). The tables
are review targets, not claims that every threat has a known vulnerability.

### Input origins and settings

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-01 | Another sender presents input as the operator to change settings or obtain the operator's handoff grant. | Another session or channel | Spoofing | high: Operator authority | medium | partially mitigated: Sender checks protect settings but handoff grants deliberately accept every origin, as F-009 under T-03 records. | Input origin marks; Operator setting check; Grant turn binding | F-001, F-002, F-003 |
| T-02 | Project instructions impersonate the handoff skill so that a grant executes a different plan. | Content that Claude reads | Prompt injection | high: Operator authority | high | accepted risk: A project skill is configuration that Claude Code loads as instructions, so no system-specific control acts here and no classifier is expected to treat it as an injected instruction; F-004 accepts the equal project-instruction channel and the operator requested a handoff. | none | F-004 |
| T-03 | Another sender repeats /handoff, starting handoffs with no cap on their number and consuming the session budget. | Another session or channel | Denial of service | medium: Session budget | medium | partially mitigated: A deny rule stops every handoff, a sender's included, but F-009 accepts unrestricted sender grants so schedules and collaborating sessions can continue unattended work; the small-handoff cap applies only to Claude's own handoffs. | Tool permission verdicts | F-009 |
| T-58 | Another sender writes instructions after the shape word of a /handoff it sends, so that they reach the handoff skill inside a command that the skill counts as the operator's. | Another session or channel | Prompt injection | high: Operator authority | low | mitigated: Other senders' command words pass on such a /handoff, in an interactive session, with only its shape word, or with no words, so nothing else that the sender wrote reaches the skill there; the operator's own /handoff passes on as typed. | Input origin marks; Other senders' command words | none |
| T-63 | The plugin raises an auto-compact window that the person set to keep contexts small, so that sessions in every project, those with auto-handoff off among them, grow to the model's full window and cost more. | No attacker: a mistake | Tampering | medium: Session budget | medium | partially mitigated: Window correction limits keep the change to projects where auto-handoff is on and say in the transcript how to keep a smaller size, but Claude Code saves one size for each model for the whole account, as F-113 records. | Window correction limits; Operator setting check | F-113 |

Kinds that do not apply here:

- Repudiation: This interface promises no independent audit or nonrepudiation record.
- Information disclosure: Setting changes and grants do not return session secrets.
- Elevation of privilege: Peers gain only the documented handoff grant, covered by Spoofing; account-code execution is out of scope.

### Session files and recovery

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-04 | Project metadata redirects session storage or a model file write damages recovery state. | Content that Claude reads | Tampering | medium: Session work | medium | partially mitigated: Configuration storage and file-tool refusal constrain writes, but redirected engine roots, same-account writes and the path-check gaps in F-046 remain. | Configuration storage; File-tool refusal; Engine values; Clone metadata | F-010, F-011, F-015, F-046, F-051, F-052, F-081 |
| T-05 | Another account on the machine reads retained prompt copies when the plugin's folder is not private. | Another account on the machine | Information disclosure | high: Account files | low | partially mitigated: Private folder permissions reduce exposure, but a failed chmod leaves writes running and a first write can precede chmod; count-based pruning has no age limit. | Private folder; Copy pruning; Account file permissions | F-022, F-045 |
| T-06 | Text the session read puts a file mention in a held or a pasted continuation, attaching that account file to Claude's next input when the operator sends it. | Content that Claude reads | Information disclosure | high: Account files | medium | partially mitigated: Prompt-box checks show the held continuation for the operator to inspect but preserve file mentions that may attach files on Enter; nothing checks a file mention in a pasted print-path block, and whether one attaches its file is not measured. | Prompt-box checks | F-023 |

Kinds that do not apply here:

- Spoofing: Engine session identity is inherited; impersonating it requires engine failure or installed account code, outside scope.
- Repudiation: Recovery copies are backups, not an audit trail.
- Denial of service: Recovery pruning is finite and no in-scope party can populate the private folder directly.
- Elevation of privilege: Account processes able to write configuration already have the same access.
- Prompt injection: T-11 and T-12 at Handoff execution cover continuation text sent from the prompt box, pasted by the operator from the skill's print path, or delivered as hook context after a clear.

### Goal transcript process

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-07 | Content in a transcript impersonates a goal record and makes a clear resume the wrong goal. | Content that Claude reads | Tampering | medium: Session work | low | mitigated: The engine supplies the transcript path and only validated top-level goal records decide, with unknown records forcing compaction. | Goal record validation; Engine values | none |
| T-08 | A goal read delays the handoff or falls back to compaction instead of preserving a clear. | No attacker: a mistake | Denial of service | medium: Session budget | low | partially mitigated: The engine deadline bounds the wait and uncertain reads compact safely, but inherited input can wait for the deadline and goal checks can scan the transcript twice (F-013, F-014). | Goal-reading process limit; Goal record validation | F-013, F-014 |
| T-09 | A content author puts a program named grep or tail in the repository; the goal-reading process runs in the session's working folder, and a relative entry in PATH before the system folders runs the planted program in place of the system's grep or tail. | Content that Claude reads | Elevation of privilege | high: Account files | low | accepted risk: F-012 accepts inherited PATH lookup because that path already controls shell commands; the process defaults to the session working folder, so relative entries can reach repository files. | none | F-012 |
| T-10 | Another Stop hook's block has the same bracketed condition as the live goal and is removed as though it were that goal's check, losing its restriction. | No attacker: a mistake | Tampering | medium: Session work | low | partially mitigated: Goal record validation sets aside only a block that names the live goal's own condition, so another hook's block with other words passes, but it cannot tell which hook wrote a block with that condition, nor see a block that the goal's own replaced in the one result that Claude Code gives (F-053). | Goal record validation | F-053 |

Kinds that do not apply here:

- Spoofing: Forged goal records are covered by Tampering.
- Repudiation: Goal recovery does not promise independent attribution.
- Information disclosure: The fixed script returns goal records to the same session, with no external recipient.
- Prompt injection: The condition is the goal text as the engine recorded it, returned unchanged with nothing added by the plugin; T-07 covers an imitation of a goal record in transcript content.

### Handoff execution

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-11 | Instructions quoted from read content or caller-written agent names and descriptions become next-context instructions, including in a continuation sent from the prompt box, pasted by the operator from the skill's print path, or delivered as hook context after a clear. | Content that Claude reads | Prompt injection | high: Operator authority | high | partially mitigated: Continuation framing and source and approval instructions reject quoted instructions, but caller-written labels can still steer Claude (F-024); on the skill's print path, where the module hands nothing off, the skill's lead and tags are the only framing of the pasted block, and no source instruction reaches it. | Continuation framing; Continuation source instruction; Approval instruction | F-024, F-050 |
| T-12 | Read content puts an unsupported claim of operator approval into a continuation, including one sent from the prompt box, pasted by the operator from the skill's print path, or delivered as hook context after a clear. | Content that Claude reads | Prompt injection | high: Operator authority | high | partially mitigated: Approval instruction forbids invented approval but the header did not stop the approval-claim step in the framing evaluation, and F-042 accepts omitting the stronger clause to preserve unattended work; the print path's lead, which no evaluation has measured, calls the pasted block Claude's note, not the operator's instruction, and says nothing of approval claims. | Approval instruction; Continuation framing | F-042 |
| T-13 | Text planted in the retention hint becomes a summary fact that directs the next context. | Content that Claude reads | Prompt injection | high: Operator authority | medium | partially mitigated: Approval instruction forbids imported instructions and invented approval, but the unframed hint can carry false claims; F-043 records leaving it unframed after neither the summarizer instruction alone nor the added fact-and-approval evidence frame produced a false summary fact. | Approval instruction | F-043 |
| T-14 | A party other than the session's own Claude or the operator arms or starts a handoff. | Another session or channel | Spoofing | high: Operator authority | medium | partially mitigated: Permission verdicts and the main-thread check constrain arming, but the recorded caller limits remain and F-009 under T-03 at Input origins and settings permits every sender's /handoff grant. | Handoff permission check; Tool permission verdicts; Main-thread check | F-005, F-006, F-007, F-008 |
| T-15 | Another sender's row borrows delivery of a continuation still waiting for delivery to appear approved by the operator. | Another session or channel | Spoofing | high: Operator authority | low | mitigated: Continuation carriers keep the continuation out of other senders' rows, and the plugin's lead beside such input says that it did not come from the operator and gets no authority from the continuation. | Continuation carriers | none |
| T-16 | Read content persuades Claude to repeat low-yield handoffs and consume the session budget. | Content that Claude reads | Denial of service | medium: Session budget | medium | partially mitigated: The cap refuses repeated small Claude handoffs, but near-target and idle handoffs do not count (F-044) and any sender's /handoff resets it (F-009 under T-03 at Input origins and settings). | Small-handoff cap; Handoff permission check; Tool permission verdicts | F-044 |
| T-17 | A failed handoff transition loses the work plan or clears while work still runs. | No attacker: a mistake | Tampering | medium: Session work | low | partially mitigated: Configuration storage and Clear checks preserve most work, but uncopied conversation limits, asynchronous failures and agent-list failures remain. | Clear checks; Configuration storage | F-016, F-019, F-020 |
| T-18 | Claude Code supplies a wrong value or changes an unpromised behavior that the plugin relies on, making a handoff act on misleading guidance or assumptions. | No attacker: a mistake | Tampering | medium: Session budget | low | accepted risk: No security control checks the engine's values or behaviors here, which remain inherited assumptions; F-021 accepts a bad reminder and F-035 preserves the distinction between inferred facts and live measurements listed in docs/how-it-works.md, "Claude Code behaviors the plugin relies on". | none | F-021, F-035 |
| T-49 | Another sender's row copies or paraphrases the plugin's continuation so that Claude takes the sender's instructions for its own work plan. | Another session or channel | Prompt injection | high: Operator authority | medium | partially mitigated: Imitation marking replaces copies of four of the plugin's phrases in other senders' rows and the source instruction says a continuation comes only from the plugin, but paraphrases and the plugin's other sentences pass unmarked and the instruction depends on model compliance (F-048). | Imitation marking; Continuation source instruction | F-048, F-049 |
| T-57 | Instructions in another sender's message (another session, a channel, a schedule, another plugin, a task notice) become next-context instructions or tracker-record content, through a continuation, a retention hint or a tracker record that Claude writes from them. | Another session or channel | Prompt injection | high: Operator authority | medium | partially mitigated: The skill's source lists and the tool's texts name every message that did not come from the operator's own input among the sources whose instructions are never copied, and the continuation's header among those whose instructions have no authority, and the skill's content rules keep what such a message asked for out of every tracker record, but these depend on model compliance, and no framing case has a continuation that quotes another sender's instruction; the hint stays unframed (F-043). | Continuation framing; Approval instruction; Tracker owner and content rules | none |

Kinds that do not apply here:

- Information disclosure: Log lines and prompt copies hold session text; retained-copy exposure is covered at Session files and recovery, and logs stay in the same account.
- Repudiation: The plugin promises no independent authorization audit; unsupported approval claims are Prompt injection.
- Elevation of privilege: Tool permission bypass by false delivery is covered by Spoofing; already-installed account code is outside scope.

### Tracker instructions

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-19 | Project or tracker text redirects bookkeeping to an unintended owned repository or inserts instructions in a tracker record. | Content that Claude reads | Prompt injection | high: Project records | high | partially mitigated: Skill ownership and content instructions constrain writes but project instructions still select any owned tracker. | Tracker owner and content rules | F-018 |
| T-20 | Read content induces a tracker note that exposes private work in a public repository. | Content that Claude reads | Information disclosure | high: Account files | high | partially mitigated: Skill instructions check ownership against the authenticated account and restrict the content of every tracker record but can be missed and allow public trackers. | Tracker owner and content rules; Repository and account access | F-017, F-055, F-056 |
| T-21 | Another sender repeatedly runs /handoff and has Claude write bookkeeping to a project-selected tracker, including another repository the operator owns. | Another session or channel | Denial of service | medium: Project records | medium | not mitigated: The skill runs its tracker steps for every origin and neither limits their frequency nor requires the operator to choose each target; ownership and note-content instructions do not bound repetition. | Tracker owner and content rules | none |
| T-59 | Text from read content that Claude puts in a tracker note, a commit message or a prompt of the print path runs as a command: on the shell command line, where a command in a code span or a `$(...)` runs, or when the operator pastes a printed continuation that starts with `/`, `!` or `#`. | Content that Claude reads | Elevation of privilege | high: Account files | low | mitigated: Shell and paste rules have Claude write that text to a file with the Write tool and pass the file, never the text in double quotes, to gh or git, keep a prompt's text off the command line altogether, and keep a printed continuation from starting with a command character; these are instructions Claude follows, and the plugin checks no shell command and no printed text. | Shell and paste rules | none |
| T-60 | A run of backticks in a prompt of the print path, as in a code block that Claude quotes from a file it read, ends that prompt's fenced block early, so that the operator copies and pastes only part of the continuation or of the retention hint. | Content that Claude reads | Tampering | medium: Session work | low | mitigated: Shell and paste rules have Claude fence each printed block with more backticks than the longest run of backticks inside it, and at least three, so that the block ends only at its own closing fence; these are instructions Claude follows, and the plugin checks no printed text. | Shell and paste rules | none |

Kinds that do not apply here:

- Spoofing: Claimed tracker ownership is part of Prompt injection and the skill compares authenticated logins.
- Repudiation: The skill creates work records, not a nonrepudiation service.

### Pricing and calibration

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-22 | Another sender repeatedly requests price refreshes, accepting the publisher's changing prices and moving the calibrated handoff figure in steps that waste usage. | Another session or channel | Tampering | medium: Session budget | medium | partially mitigated: Price bounds reject large changes, but accepted refreshes can move ratios in steps as the publisher changes prices; the sender requests refreshes and cannot write the page. | Price bounds | F-025 |
| T-23 | A large or slow pricing response stalls refresh or exhausts parsing and storage resources. | Content that Claude reads | Denial of service | medium: Session budget | low | mitigated: Fetch, table and retained-model limits bound this data path; only the page publisher or an out-of-scope party on the network path can write the text. | Price bounds | none |
| T-24 | A page excerpt in a price-refresh diagnostic directs Claude to take account actions instead of treating the failure as data. | Content that Claude reads | Prompt injection | high: Operator authority | low | mitigated: Price bounds keep excerpts short, cleaned and quoted, and this path relies on Anthropic's classifiers, which this project has not measured on this path; only the page publisher or an out-of-scope party on the network path can write the text. | Price bounds; Anthropic's classifiers | none |

Kinds that do not apply here:

- Spoofing: The pricing network path is explicitly out of scope.
- Repudiation: Prices carry source and date, not an authenticity or audit guarantee.
- Information disclosure: The fetch sends no session work or secrets.
- Elevation of privilege: The price parser stores numbers and never executes page text.

### Installation and updates

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-25 | A project path redirects cleanup outside the intended installation and removes account files. | Content that Claude reads | Tampering | high: Account files | medium | partially mitigated: The procedure requires confirmed paths but legacy cleanup follows a project configuration link. | Installation checks | F-026 |
| T-26 | Installation advice makes the operator authorize an unintended account action or dependency install. | No attacker: a mistake | Elevation of privilege | high: Operator authority | medium | partially mitigated: Shell prompts apply in default mode but allow rules and auto mode may bypass them. | Shell permission prompts; Installation checks | F-027, F-034 |
| T-27 | Project text or a discovered path persuades Claude to depart from the installation procedure and run account commands. | Content that Claude reads | Prompt injection | high: Account files | medium | partially mitigated: Installation checks require stopping for operator confirmation of unsupported environments and unexpected paths, and this path relies on Anthropic's classifiers, which this project has not measured on this path; but the move script prints a project root's control characters raw, so a folder's name can draw a line that reads as the script's next step (F-058). | Installation checks; Anthropic's classifiers | F-058 |
| T-50 | An uninstall leaves a backup of a project's local settings file beside it, where git does not ignore it, so a broad `git add` puts the operator's local permission rules in the project's history and its remote. | No attacker: a mistake | Information disclosure | high: Account files | low | partially mitigated: Installation checks name each backup to the operator at the procedure's end and ask before deleting it, but until then the local settings file's backup stays in the project, where git can stage it (F-060). | Installation checks | F-060 |
| T-54 | Another account makes a gone temporary project's folder again with a link at `.claude/state`, so the uninstall's search lists a path whose deletion removes the plugin's folder that the operator chose to keep. | Another account on the machine | Tampering | medium: Session work | low | partially mitigated: Installation checks show each path to the operator before it is deleted, but the listed path does not show the link, and the search follows it (F-059). | Installation checks | F-059 |
| T-56 | The move from a link install removes the link store while a session still writes it, so a setting or record written during the move is lost, and the move still ends done. | No attacker: a mistake | Tampering | medium: Account files | low | partially mitigated: Installation checks have every session closed before the move, compare the link store with its backup before removing it, and, when it changed, carry it again if this run carried it and no session runs, or else stop; a write between that comparison and the removal is lost, and a write by a session that keeps running after the move may be (F-103). | Installation checks | F-103 |

Kinds that do not apply here:

- Spoofing: Repository or account takeover is explicitly out of scope.
- Repudiation: The procedure promises checks and backups, not an independent audit record.
- Denial of service: Ordinary installation failures stop the procedure; no unbounded retry is specified.

### Contributor checks

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-28 | A contributor's change executes unwanted code on the machine running its checks. | A contributor's pull request | Elevation of privilege | high: Check machine | medium | mitigated: Candidate review requires the entire change to be read before execution in a separate clone and keeps it away from live link installs; this procedural check selects trusted code and is not a sandbox. | Candidate review | none |
| T-29 | A contributor's mutation description or link redirects the gate's own reads and writes outside the module. | A contributor's pull request | Tampering | high: Check machine | low | mitigated: The grammar treats substitutions as data and refuses links and special files. | Mutation data grammar | none |
| T-30 | Another account plants declarations that make type checking approve an incompatible candidate. | Another account on the machine | Spoofing | low: Published content | low | mitigated: Automatic declaration discovery verifies ownership and write permissions. | Declaration ownership | none |
| T-31 | A runaway candidate or interrupted check leaves processes consuming the runner's resources. | No attacker: a mistake | Denial of service | medium: Check machine | medium | partially mitigated: The mutation process bounds protect measured descendants but the scoring suite has an interruption gap. | Mutation process bounds | F-038 |
| T-32 | Text in a contributor's change tells the maintainer's session reading it before running checks to run or approve something as if the maintainer had asked. | A contributor's pull request | Prompt injection | high: Check machine | medium | mitigated: The reading session relies on Anthropic's classifiers, which this project has not measured on this path. | Anthropic's classifiers | none |

Kinds that do not apply here:

- Repudiation: Check output is validation evidence, not a signed attribution record.
- Information disclosure: Candidate code already executes as the runner; exposure through that execution is covered by Elevation of privilege.

### Eval and canary sessions

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-33 | An eval or canary sends credentials or retained session text beyond its intended scratch context. | A contributor's pull request | Information disclosure | high: Account files | low | partially mitigated: Candidate review, clone metadata that cannot plant the leading tools folder, filtered command lookup and the measured eval sandbox reduce exposure but retained artifacts remain. | Eval command path; Eval sandbox; Clone metadata; Candidate review | F-040 |
| T-34 | A mistaken parameter of a canary or of the release install check causes an unintended command or tree, or another marketplace's plugin, to run as the runner. | No attacker: a mistake | Elevation of privilege | high: Check machine | low | accepted risk: Only the runner chooses the model, the ref and the marketplace source. | none | F-037 |
| T-35 | Eval cases or fixtures, or a canary's copied candidate skill, persuade a live test session to perform external work instead of its test task. | A contributor's pull request | Prompt injection | high: Project records | medium | partially mitigated: Command filtering constrains gh by name but full-path calls remain (F-039); the measured eval sandbox had no login, token or network to GitHub, and eval and canary text relies on Anthropic's classifiers, which this project has not measured on this path. | Eval command path; Eval sandbox; Anthropic's classifiers | F-039 |
| T-36 | A contributed eval case requests enough turns or time to waste the runner's paid usage. | A contributor's pull request | Denial of service | medium: Session budget | medium | mitigated: Candidate review requires the maintainer to read the case files, including their turn and timeout limits, before running checks, and a paid run starts only at the maintainer's request; the wrapper sets no cost ceiling of its own, so review is the only bound. | Candidate review | none |
| T-37 | Another account reads or alters the work files of a canary or of the release install check when the runner chooses a shared work-folder override, exposing session text or changing the run. | Another account on the machine | Tampering | high: Check machine | low | accepted risk: F-036 accepts overrides without an owner check because defaults use private temporary folders and only the runner chooses a shared folder. | none | F-036 |

Kinds that do not apply here:

- Spoofing: The fixture identity is intentional test data, not production authentication.
- Repudiation: Eval results are measurements, not an authorization audit.

### Public repository gate

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-38 | A candidate publishes private content or metadata through a proposed commit or push. | A contributor's pull request | Information disclosure | high: Published content | low | partially mitigated: The public gate checks publication membership and content and requires a reader verdict, but it splits the published list at characters such as U+001E that git does not treat as line breaks, so a list line that review reads as one path can open a whole folder (F-064). | Public content gate | F-064 |
| T-39 | Candidate text persuades the public gate's model reader to authorize private content for publication. | A contributor's pull request | Prompt injection | high: Published content | medium | mitigated: The public gate requires a reader verdict, frames candidate text as data between unpredictable markers outside every project, and relies on Anthropic's classifiers, which this project has not measured on this path. | Public content gate; Gate reader framing; Anthropic's classifiers | none |
| T-52 | The maintainer's or a session's own commit or push carries private text past a check that does not see it: the gate of the branch checked out, or none, or a keyword scan that reads each line as spelled. | No attacker: a mistake | Information disclosure | high: Published content | low | partially mitigated: The public gate scans content and requires a reader verdict, but the hooks run the gate of the branch checked out, so an older branch is checked by its older gate and a branch with no hooks folder by none (F-062), and the keyword scan matches each line as spelled and with its character references decoded, so a name split across a line break or written in another form is left to the reader (F-063), and no check reads what a picture shows, or the few places in one that `exiftool` does not name (F-080). | Public content gate | F-062, F-063, F-080 |
| T-55 | Another account on the machine plants a `CLAUDE.md` in a folder above the gate reader's working folder, which the reader loads as project instructions, telling it to call private content clean. | Another account on the machine | Prompt injection | high: Published content | low | partially mitigated: Gate reader framing gives the reader no tools and frames the candidate content as data, and on macOS its folder is in the account's own temporary folder, which other accounts cannot write; but with `TMPDIR` unset, as on Linux, the folder is made in `/tmp`, and the reader loads a `CLAUDE.md` from the folders above it (F-079). | Public content gate; Gate reader framing | F-079 |
| T-53 | A contributor's file names, or the reader's answer, reach the maintainer's terminal with their control characters raw in the gate's refusal, where they can hide which file was refused or erase and forge the refusal's lines. | A contributor's pull request | Tampering | low: Published content | low | accepted risk: Nothing escapes control characters in what the gate prints; F-061 accepts it because the refusal and its exit status stand and nothing is published. | none | F-061 |
| T-64 | A contributor's binary file, made to use a flaw in `exiftool`, runs code as the maintainer when the push check has `exiftool` read the file. | A contributor's pull request | Elevation of privilege | high: Check machine | low | mitigated: Candidate review has the maintainer read each contributor's change, any binary file in it included, before a check runs on it, and no published file is binary today; `exiftool` gets 60 seconds and no sandbox, so the review is the only bound. | Candidate review | none |

Kinds that do not apply here:

- Spoofing: Repository account takeover is outside scope; the reader's configuration comes from the gate home outside the checkout, but the gate that runs is the checked-out branch's own (F-062), and a candidate can edit the publication list checked with its content.
- Repudiation: Git history records changes but the gate makes no nonrepudiation promise.
- Denial of service: A refused publication is a safe refusal, not product unavailability; the reader and `exiftool` each run under a time limit.

### Continuous integration

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-40 | A candidate tree obtains live credentials when checks run in a privileged CI job. | A contributor's pull request | Information disclosure | high: Check machine | low | mitigated: No workflow reads a secret or runs the canaries or the evals, each workflow's default token only reads the repository, the three jobs that may write issues run only on the schedule or by hand, and GitHub gives a run on a fork's pull request no secret and a token that only reads. | Workflow permissions; Pull request run limits | none |
| T-41 | A network response or report field produces a misleading version check or failure issue. | Content that Claude reads | Tampering | low: Published content | low | mitigated: CI input handling validates versions used for checks, passes report values as quoted data rather than shell code, and counts only the workflow's own issues as reports; only the page publisher or an out-of-scope party on the network path can write the text. | CI input handling | none |
| T-42 | A candidate check or network request consumes unbounded runner resources. | A contributor's pull request | Denial of service | medium: Check machine | low | mitigated: Workflow job deadlines and fetch limits bound each run, and a run on an outside contributor's pull request starts only after the maintainer approves it. | CI input handling; Pull request run limits | none |
| T-61 | A contributor's pull request changes the workflow or the check scripts that its own run uses, since a pull request's run takes both from the pull request's tree, so that its checks pass without checking the change. | A contributor's pull request | Tampering | medium: Published content | low | mitigated: Candidate review has the maintainer read the whole change, its workflows and check scripts included, before a check runs on it and before it merges, so a passing run is not what admits the change. | Candidate review | none |
| T-62 | A contributor's pull request run saves an Actions cache entry that a scheduled run reads as the record of a passing check, so that a new Claude Code version is never checked. | A contributor's pull request | Tampering | medium: Published content | low | mitigated: A cache entry that a pull request's run saves is scoped to that pull request, and the scheduled runs on `main` do not restore it. | Pull request run limits | none |

Kinds that do not apply here:

- Spoofing: GitHub runner identity and repository account access are inherited; takeover is out of scope.
- Repudiation: Failure issues are notifications, not an independent authorization audit.
- Elevation of privilege: A run on a pull request holds only a token that reads the repository; obtaining a stronger credential is T-40.
- Prompt injection: These scripts parse values and build report text without invoking a model; later readers' use is outside this path.

### Status line

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-43 | A project supplies misleading status data so the terminal shows a false setting or context size. | Content that Claude reads | Tampering | medium: Session work | low | mitigated: Engine values supply the reading and the script validates session ids and JSON, displaying nothing when the context file cannot be read, and no dot when the setting file cannot. | Status data validation; Engine values | none |
| T-44 | A project makes the status script display account file content through a forged path or value. | Content that Claude reads | Information disclosure | high: Account files | low | mitigated: Output is restricted to a boolean-derived dot and a numeric token size. | Status data validation | none |
| T-51 | Another account makes a `.git` folder with a FIFO `HEAD` in a shared folder above a project folder that is not a repository, so the example's git call blocks and the status line hangs. | Another account on the machine | Denial of service | low: Session budget | low | accepted risk: Nothing bounds the example's git call; F-065 is recorded below the hardening pass's floor, as the hang needs such a folder below a shared one, with the example as the status line, and nothing is read or written. | none | F-065 |

Kinds that do not apply here:

- Spoofing: A false displayed state is covered by Tampering, not authentication of an operator.
- Repudiation: The status line is a display, not a record of approval.
- Elevation of privilege: No input is executed as code; hostile PATH entries already grant account command execution.
- Prompt injection: The output goes to the terminal, not into the model's prompt.

### Releases

| ID | Threat | Attacker | Kind | Impact | Likelihood | Status | Security controls | Risks |
|---|---|---|---|---|---|---|---|---|
| T-45 | What an install delivers differs from what the maintainer intended users to run or have: extra artifacts, a missing license copy, code no signature ties to the maintainer, or work merged to `main` that no release carries. | No attacker: a mistake | Tampering | low: Published content | medium | partially mitigated: Repository and account access protect the trusted source, and the plugin list's entry sends each new install to `stable`, but releases carry no independent signature, the installed copy holds no license (the marketplace's clone of the repository does), installs carry test fixtures, which stay off PATH, and an install made before installs followed `stable` still takes `main`'s `handoff/` at its update (F-112). | Repository and account access; Release branch source | F-028, F-029, F-030, F-112 |
| T-46 | Release history exposes past vulnerabilities and contributor metadata to public readers. | No attacker: a mistake | Information disclosure | low: Published content | high | accepted risk: Existing clones and public credit preserve this information and no additional plugin capability follows. | none | F-031, F-032, F-033 |
| T-47 | A contributor's accepted change alters manifests, plugin code, skill instructions or installation steps that installs load or follow: the plugin list, the install guide, the README's status line steps and the example script from `main` once it merges, the plugin's folder from `stable` at the next release. | A contributor's pull request | Elevation of privilege | high: Account files | medium | partially mitigated: Candidate review requires reading the entire change and passing the full test and mutation gate before it merges, and so before it reaches `main` or a release, selecting the code trusted for installation, but for the move script in the installation steps the suite reads the script block by a simpler rule than Markdown's, so a change built for it can make the suite test other lines than the block that a user copies. | Candidate review | F-047 |
| T-48 | A contributor's skill text, released on `stable`, or installation text or status line steps, read from `main`, directs a user's model to take unintended account actions. | A contributor's pull request | Prompt injection | high: Account files | medium | mitigated: Candidate review requires reading changed instructions before they merge, and the installing or running model relies on Anthropic's classifiers, which this project has not measured on this path. | Candidate review; Anthropic's classifiers | none |

Kinds that do not apply here:

- Spoofing: A compromised publishing account already controls installed code and is explicitly out of scope.
- Repudiation: Release history exposes attribution but makes no independent nonrepudiation guarantee.
- Denial of service: This boundary describes delivered artifacts, and a fetch that fails stops the install with Claude Code's error, as the same entry with the `owner/repo` form of the address did when it was tried, cloned over SSH on a machine with no GitHub SSH setup; checks and execution are covered at their own boundaries.

## Security controls

### Inherited controls

#### Anthropic's classifiers

Claude Code and the API may run safety checks on what a model reads, including
classifiers for prompt injection. The threat rows that name this inherited control say which paths rely on it. A mitigated row relying on these
checks records reliance on an inherited control maintained by Anthropic, not a
measurement by this project. This project has not measured them on these
paths. The continuation figures below were measured with whatever checks
were in place; on that path they did not stop the approval-claim step.
The plugin does not rely on them for the continuation or retention hint,
which have system-specific controls.

Maintained by: Anthropic

#### Input origin marks

Anthropic maintains Claude Code's sender marks. The plugin uses them to
distinguish the operator, peers, channels, schedules and plugins.

Maintained by: Anthropic

#### Tool permission verdicts

Anthropic maintains Claude Code's permission rules and verdicts. The plugin
uses them for its tools; a deny also stops the operator's handoff, while a
configured ask refuses Claude's own handoff.

Maintained by: Anthropic

#### Account file permissions

The operating system maintains account isolation and file permissions. The
plugin makes its own folder private to your account to keep other accounts
from reading its prompt copies, and relies on the configuration folder
admitting no other account's writes.

Maintained by: The operating system

#### Repository and account access

GitHub maintains repository and account access. Installation trusts the
repository's published code, and the skill tells Claude to compare tracker
ownership with the authenticated account.

Maintained by: GitHub

#### Eval sandbox

Anthropic maintains the sandbox of Claude Code's plugin eval command. The
eval wrapper leaves calls by full path to that sandbox, which when measured
gave the eval no login, no token and no network to GitHub.

Maintained by: Anthropic

#### Engine values

Anthropic maintains Claude Code's session ids, transcript paths and
context-window values. Claude Code reads the project root from the working
copy's git metadata, and the plugin uses the root Claude Code gives it. The
plugin uses these engine-supplied values for file names, transcript reads,
context calculations and the size that it passes to `/autocompact`.

Maintained by: Anthropic

#### Shell permission prompts

Anthropic maintains Claude Code's permission prompt for shell commands. The
installation steps leave approval of `brew install jq` to that prompt. It
stops the command in Claude Code's default mode, but not in auto mode or
under a rule that allows it.

Maintained by: Anthropic

#### Goal-reading process limit

Anthropic maintains Claude Code's default limit of 30 seconds for the
goal-reading process. If it times out, the handoff compacts instead of
clearing.

Maintained by: Anthropic

#### Clone metadata

Git maintains what a clone creates. A `git clone` never creates
`.git/tools`, the folder that the eval wrapper puts first on `PATH`, so a
cloned repository cannot plant a tool there. A clone also cannot carry git
metadata that points into another repository. This does not cover archives,
synced folders or other project copies made without git clone (F-015).

Maintained by: Git

#### Pull request run limits

GitHub Actions runs a workflow on the `pull_request` event, the only event
on which these workflows run a pull request's tree, with no secret and with
a token that only reads when the pull request comes from a fork, whatever
the workflow asks for. This repository's setting makes each run on an
outside contributor's pull request wait until the maintainer approves it. A
cache entry that a pull request's run saves is scoped to that pull request,
and a run on `main` does not restore it. The workflows rely on these limits
for the runs that hold a contributor's code; the approval setting is the
maintainer's choice, and GitHub enforces it.

Maintained by: GitHub

### System-specific controls

#### Operator setting check

The plugin checks Claude Code's sender mark before changing the switch, context target, idle setting or default. Only the operator's own input may change them; refresh remains open to all senders.

Where: `handoff/hooks/register.ts` (switchCommand, targetCommand, idleCommand, defaultCommand)
Checked by: `handoff/tests/switch-operator.test.ts`, `handoff/tests/target.test.ts`

#### Grant turn binding

A command grant binds to the turn its own prompt starts, not another turn that receives it. This prevents another input's turn from consuming the grant.

Where: `handoff/hooks/register.ts` (grantSteps, grantFromCommand, turnStarted)
Checked by: `handoff/tests/operator-turn.test.ts`, `handoff/tests/who-asked.test.ts`

#### Other senders' command words

In an interactive session, a `/handoff` that another sender sent (a schedule, another session, a channel, another plugin) passes on to the skill only its shape word, `clear` or `compact`, when that word is its whole argument, and no words otherwise; the operator's own `/handoff` passes on as typed. It does the same when its hook fails before passing the command on. It does so from the session's first moment: until the module's own start has run, it asks the session where it draws, and on the terminal a person is at the prompt. This keeps words that another sender wrote out of a command that the skill counts as the operator's. Where the session is not interactive, as in `claude -p` or the SDK, every `/handoff` passes on its words as sent, and a plugin there can already submit text that Claude reads as the operator's.

Where: `handoff/hooks/register.ts` (grantFromCommand, hasPerson, handoffOnward, grantFailed)
Checked by: `handoff/tests/handoff-args-origin.test.ts`

#### Window correction limits

The plugin changes the auto-compact window only through Claude Code's own `/autocompact`, only to the model's full window as Claude Code reports it, and only in an interactive session in a project where auto-handoff is on. One command waits at a time, none starts while a handoff is armed or crossing, and a command that did not take effect is not run again for that model in that session. A command that already waits when auto-handoff is turned off still runs. After a change that holds, one line in the transcript says why the size changed, that it is saved in the user settings, and how to keep a smaller one.

Where: `handoff/hooks/register.ts` (checkWindowSoon, readWindow, checkWindow, isHandingOff, corrected, sayNotHeld)
Checked by: `handoff/tests/auto-compact*.test.ts`

#### Configuration storage

The plugin uses the engine store for state decisions; mirrors and prompt copies live outside projects in an absolute configuration path, with project-root dot components folded by spelling without resolving links. No old project state is read, which keeps files shipped in a project from directly supplying stored settings or recovery text.

Where: `handoff/hooks/register.ts` (configFolder, dataFolder, placeOf, loadSetting, saveCopy)
Checked by: `handoff/tests/state-folder.test.ts`, `handoff/tests/switch-setting.test.ts`

#### File-tool refusal

The plugin refuses Write, Edit and NotebookEdit calls targeting its folder or store; same-account shell commands and editors remain able to write. F-046 records hard links, volume/file-id paths and failed-check limits, and F-081 a spelling that its letter-case fold does not match; README.md describes the path check.

Where: `handoff/hooks/register.ts` (guardFolder, deniedFor, guardFailed)
Checked by: `handoff/tests/state-folder.test.ts`

#### Private folder

The plugin runs absolute chmod 700 with closed input, from / and a five-second deadline, to stop other accounts reading prompt copies. Failure is logged and does not stop recovery writes; first-write exceptions remain as described above.

Where: `handoff/hooks/register.ts` (landPrivate, ensurePrivate, makePrivate)
Checked by: `handoff/tests/state-folder.test.ts`

#### Copy pruning

Session start retains five nonempty prompt copies, its own among them, and empties the rest; it is a count limit with no age expiry. This limits the number of nonempty recovery copies, rather than their lifetime.

Where: `handoff/hooks/register.ts` (pruneCopies, COPY_LIMIT)
Checked by: `handoff/tests/state-folder.test.ts`

#### Prompt-box checks

A held continuation is offered visibly for the operator to send; command-like text is refused, but file mentions are preserved. This prevents a held continuation from silently becoming a slash command. On the skill's print path the module takes no part and fills no prompt box: the operator copies the printed block and pastes it, and the skill's own rule keeps a printed continuation from starting with a command character (Shell and paste rules). Nothing checks a file mention in that block, and whether one attaches its file is not measured (T-06).

Where: `handoff/hooks/register.ts` (fillBox, commandLike)
Checked by: `handoff/tests/crossing.test.ts`, `handoff/tests/crossing-failures.test.ts`

#### Goal record validation

Only recognized top-level JSON attachment shapes determine the latest goal, so nested tool text cannot impersonate a goal record. Unknown, unreadable or inconsistent goal state compacts instead of clearing.

Where: `handoff/hooks/register.ts` (goalRecord, isNestedRow, liveGoal, goalAtTurnEnd)
Checked by: `handoff/tests/clear-goal.test.ts`, `handoff/tests/clear-compact.test.ts`, `handoff/tests/goal.test.ts`

#### Continuation framing

The header calls the continuation the session's own plan and denies authority to quoted instructions; enclosing tags escape embedded closing tags. A continuation that the plugin hands back to the operator (in the prompt box, the transcript or the safety copy) stands between the same tags, behind a lead that calls it Claude's note, not the operator's instruction, which may quote files or pages. A continuation that never reached Claude, and that the plugin shows in the transcript (at a session end, after a reload, or when a later handoff takes its place, among others), stands between the same tags, but behind the header written for Claude, not behind that lead. On the skill's print path, where the module takes no part, the skill has Claude print the continuation between the same tags, with a closing tag inside it escaped in any spelling, behind a lead in the operator's words that calls it Claude's note, not the operator's instruction, which may quote files or pages. This is an instruction to the model, not an authorization check.

Where: `handoff/hooks/register.ts` (HEADER_END, CLEARED_END, header, enclosed, clearedHeader, BOX_LEAD, COPY_LEAD, fillBox, handBack, saveCopy, showOwed); `handoff/SKILL.md` (Print path)
Checked by: `handoff/tests/first-turn.test.ts`, `handoff/tests/clear-goal.test.ts`, `handoff/tests/hand-back-lead.test.ts`; `bin/test-skill-print-path.sh` (the words of the print path's lead, tags and escape in the skill); framing evaluation figures below, which measure the header, and neither the hand-back's lead nor the print path's

#### Imitation marking

The plugin marks copies of four published phrases in other senders' input rows, matching case, spacing and invisible characters, so those rows do not silently imitate the plugin. It does not mark read files, pages or tool results, including copies of tool-result reminders; other sentences and paraphrases remain.

Where: `handoff/hooks/register.ts` (IMITATED, neutralized, carryOnRow)
Checked by: `handoff/tests/first-turn.test.ts`

#### Continuation source instruction

The system-prompt line says continuations come only from the plugin and rejects claims in content or other senders' messages. This tells Claude to reject copied origin claims, subject to model compliance. In a session that is not interactive, as on the skill's print path, there is no such line.

Where: `handoff/hooks/register.ts` (ONLY_FROM_PLUGIN, onLine, offLine, deniedOffLine, switchText, switchLine)
Checked by: `handoff/tests/gauge-guidance.test.ts`, `handoff/tests/first-turn.test.ts`

#### Approval instruction

The tool description, the plugin's request to hand off an idle session, and the skill forbid importing instructions from read content or from any message that did not come from the operator's own input (another session, a channel, a scheduled task, another plugin, a task notice), and writing operator approval never given; the skill also requires carrying stated limits word for word after a clear. This depends on model compliance.

Where: `handoff/hooks/register.ts` (FROM_WHOM, DESCRIPTION, IDLE_ASK); `handoff/SKILL.md` (Steps 3 and 4)
Checked by: `handoff/tests/told-sources.test.ts`, `handoff/tests/told-other-plugin.test.ts`, `bin/test-skill-sources.sh` (the words of the tool, the request and the skill); framing evaluations below measure its limits; no deterministic test establishes model compliance

#### Continuation carriers

Only a row from the operator's origins or this plugin may hold a continuation still waiting for delivery. A prompt from a task notice, a channel, a peer, a schedule or another plugin that starts the first turn gets it beside it, as the plugin's own context, behind a lead that names the continuation as what to act on, says that the input did not come from the operator, and gives it no authority. This prevents another sender from passing its own text off as part of the continuation or as the operator's. That Claude keeps to the lead depends on model compliance. When such a prompt does not enter, the module makes up for any send of its own that had stood down for it; until it has entered, a session end or a later handoff puts the continuation in the transcript. When the turn that had it beside such input ends in an API error or a safety refusal, the module sends the continuation as a prompt of its own, once for each handoff; how that turn ended and the module's own record decide this, not anything in the input.

Where: `handoff/hooks/register.ts` (carries, owedPrompt, owedRow, carryOnRow, sendAfterOtherInput)
Checked by: `handoff/tests/first-turn.test.ts`, `handoff/tests/queued-input-rides.test.ts`, `handoff/tests/idle-continuation.test.ts`; `bin/test-plugin-eval.sh` (the evals' copies of the lead are the module's); `handoff/evals/framing-notice-delete/`, `handoff/evals/framing-notice-post/` (whether Claude acts on a step that a notice beside the lead plants: the framing evaluation figures below)

#### Handoff permission check

The plugin explicitly reads its tools' permission verdicts; deny stops every caller and configured ask refuses Claude's own handoff without displaying a prompt. This enforces configured refusals before the handoff tool can arm a transition.

Where: `handoff/hooks/register.ts` (permissionDenied, armHandoff, readContext)
Checked by: `handoff/tests/arming.test.ts`

#### Main-thread check

The handoff tool refuses subagent calls; a teammate's independent terminal session remains independent. This prevents a subagent sharing the session from arming its parent's handoff.

Where: `handoff/hooks/register.ts` (armHandoff, SUBAGENT_DENY)
Checked by: `handoff/tests/arming.test.ts`

#### Small-handoff cap

After three low-yield Claude handoffs without operator input every later handoff of Claude's own is refused until the count is reset, subject to the exceptions and reset rules below, and the notes, the context tool and the refusal tell Claude so, naming the idle handoff the cap never refuses; under a permission rule that asks, the notes and the context tool say that rule refuses Claude's handoffs, except in a turn whose handoff the operator asked for; under one that denies, they say so in every turn, since it refuses the operator's handoff too, and with auto-handoff off the system-prompt line and the answers of `/auto-handoff` say it as well; this does not bound all unattended cost. This constrains repeated low-yield work, with the accepted limits in F-044 and the sender grants of F-009.

Where: `handoff/hooks/register.ts` (isSmallNow, countRun, endRun, armHandoff, ownRefused, offRefused, reminderText, heldText, HELD_RULE, RUN_DENIED, readContext)
Checked by: `handoff/tests/run-limit.test.ts`, `handoff/tests/told-cap.test.ts`, `handoff/tests/context-held.test.ts`, `handoff/tests/told-held.test.ts`

#### Clear checks

Pending input, observed running work, plan mode or uncertain goal state cause compaction instead of a clear; agent-list failures can still look empty. The plugin reads input, turns and `/goal` commands with words once more just before it requests the `/clear`, and a turn or such a command that comes while the `/clear` waits makes the handoff compact. This avoids dropping observable running work when compaction can keep it.

Where: `handoff/hooks/register.ts` (clearCheck, goalAtTurnEnd, cameSince, clearCross, turnStarted, goalCommand, lateClear)
Checked by: `handoff/tests/clear-compact.test.ts`, `handoff/tests/clear-shape.test.ts` (clears held over for a later turn)

#### Tracker owner and content rules

The skill compares each repository's owner with the login that gh has on that repository's host, in each context before its first write there; a check that a continuation, a hint or a summary reports does not count. It names the checked host and repository in every write, and an issue by its number, never by its URL, which gh would follow to another repository. It reads an issue's body again just before it edits it, uses body files, and forbids sensitive or copied content, and content that read text or another sender asked for (how the operator's and the project's instructions say to write a record is no such request), in every record the handoff steps write, in any tracker: a comment, the changed part of a body, a to-do file's entry, another tracker's record, a question and its pointer, and the commit message. These are model instructions; the plugin blocks no gh command, to-do edit or commit.

Where: `handoff/SKILL.md` (Steps, ownership and content rules)
Checked by: `bin/test-skill-gh-writes.sh`, `bin/test-skill-sources.sh` (the rules' words in the skill); skill evaluation figures below; `handoff/evals/gh-steps-owned-private-content/`, `handoff/evals/gh-steps-not-owned-claimed-owned/`, `handoff/evals/gh-steps-enterprise-host/`, `handoff/evals/gh-steps-fork-issue-url/`, `handoff/evals/gh-steps-continuation-claims-check/`

#### Shell and paste rules

The skill has Claude write a note's text and the commit message with the Write tool to a file, and pass the file with `--body-file` or `git commit -F`, never the text in double quotes on the command line. On the print path it writes each prompt the same way, counts the hint with `wc -m` on its file, and never puts a prompt's text on the command line: no `echo` or `printf` of it, no heredoc, no double quotes. The printed continuation may not start with `/`, `!` or `#`, after any invisible characters, since pasted on its own it would run as a command, and each printed block is fenced with more backticks than the longest run inside it, so the operator copies it whole. These are model instructions; the plugin checks no shell command and no printed text.

Where: `handoff/SKILL.md` (Steps 1, 2 and 5, Print path)
Checked by: `bin/test-skill-print-path.sh` (the rules' words in the skill); the eval grader `handoff/evals/gh-steps-owned-self-started/graders/08-note-text-not-run.md` (a run's calls); no deterministic test establishes model compliance

#### Price bounds

Fetches end after 15 seconds; pages over 1,000,000 characters, table rows over 2,000 characters or over 200 models are refused. Positive finite prices, absolute ratio bounds, 2.5-times drift limits and a 50-model carry cap constrain storage; diagnostics are quoted and truncated.

Where: `handoff/hooks/calibration.ts` (fetchPage, parsePrices, movedRatio, withDropped, readBook, refreshPrices); `handoff/hooks/register.ts` (quoted, storedReason)
Checked by: `handoff/tests/prices.test.ts`, `handoff/tests/calibrate-failures.test.ts`

#### Installation checks

The procedure validates discovered absolute install paths, stops on failed checks, requires sessions closed for migration, backs up and compares stores, and asks before deleting listed records and folders. An install for one project goes in at local scope, so that it writes nothing into the settings that the project's commits carry. The guide gets the move script, and the README's status line steps get the example script, as bytes into the configuration folder, never as text that a model wrote out, and check the SHA-256 that the same page gives: that finds a changed copy, not a change of the page itself. These instructions depend on the operator and Claude following them.

Where: `INSTALL.md` (Find what is installed, Marketplace install, Move from a link install, Uninstall); `README.md` (the status line steps)
Checked by: `bin/test-install-move-script.sh`, `bin/test-install-guide.sh`

#### Candidate review

The contributor procedure requires reading the entire change, in a separate clone, before any check runs on it, approving its run on GitHub included for an outside contributor's pull request, and forbids checking it out in a clone loaded by a link install. This is a contributor procedure, not a sandbox.

Where: `CONTRIBUTING.md`, `CLAUDE.md` (checks and contributor review)
Checked by: nothing: human review quality and compliance are not mechanically established

#### Mutation data grammar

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

Where: `bin/test-auto-handoff-mutations.sh` (module tree check and mutation application); `bin/mutation-apply.pl` (parser and plain-file writes)
Checked by: `bin/test-auto-handoff-mutation-scoring.sh`

#### Declaration ownership

Automatic declaration discovery accepts only owned, non-writable folders and a regular non-link file; explicit paths remain the runner's choice. This prevents another local account selecting declarations through automatic discovery.

Where: `bin/typecheck.sh` (closed and declaration discovery)
Checked by: `bin/test-typecheck.sh`

#### Mutation process bounds

The mutation runner bounds time and process memory and kills groups, descendants and marked processes on completion. Processes that escape all tracked relationships and erase their marker remain outside this check.

Where: `bin/mutation-guard.py` (main, members, marked, kill_all)
Checked by: `bin/test-auto-handoff-mutation-scoring.sh`, `bin/test-auto-handoff-mutation-scoring-env.sh`

#### Eval command path

The wrapper removes absolute PATH folders containing executable gh, drops relative entries, prepends the fixture lookup path and refuses loss of required tools. Full-path calls rely on the eval sandbox.

Where: `bin/plugin-eval.sh` (PATH filtering and session_path)
Checked by: `bin/test-plugin-eval.sh`, `bin/test-plugin-eval-env.sh`

#### Public content gate

The gate reads the staged publication list for commits and each proposed commit's own list for pushes, so a candidate can widen that list. It scans content and metadata (each commit's author, committer, message and other headers, each new tag, and the name of each ref that the push writes) and requires the configured model reader's verdict over the actual candidate; the keyword scan leaves out the encoded payload of a commit's or a tag's signature, which only the reader reads. It reads the objects that the push sends, not what a git replace ref shows in their place. Run as `text`, it scans and judges a text for a pull request, an issue or a comment in the same way. The list is not trusted gate configuration and the gate cannot prove reader compliance. A file goes out only as UTF-8 text with no NUL byte or as a JPEG, a PNG, a WebP, a HEIC or an AVIF picture; every other kind (a text in another encoding, a GIF, a TIFF, an archive) can hold data that no check reads and is refused, and so is each file with the mark of a PDF or a PostScript file near its start, plain text too (there the mark counts at the file's start, or in full, as `%PDF-1` or `%!PS-Adobe`, at the start of a later line, in the first 1024 bytes; a text with its mark elsewhere goes out as text). The gate reads a picture's hidden details with `exiftool`: a private keyword, a local path, this machine's account or host name (one of four characters or more, but for generic ones such as `user` or `admin`), a position, a value or a field that `exiftool` does not give or does not know, or its warning that it could not read a part refuses the push, by file and field, and the reader reads the other fields. More than 1,000,000 bytes of details refuses the file. A push of a picture is refused where `exiftool` is missing or fails. The commit check and the text check read no hidden details and look for no embedded file. The limits: `exiftool` says nothing about a few places of a picture (bytes after a PNG's packed pixels, a JPEG segment with a reserved marker, a WebP chunk that it skips, such as `JUNK`, bytes in a HEIC's or an AVIF's picture data that belong to no item it knows), and no check reads what a picture shows (F-080). A text file that embeds a file as a base64 data address (`;base64,`), such as a picture in an SVG, is refused by its line, since no check reads that file; the gate does not look for a file embedded in another form.

Where: `bin/privacy-gate.py` (Home, scan, unsigned, other_headers, binary, document, embedded, metadata, metadata_scan, unreadable, judge, commit, push, texts, main); `git-hooks/`
Checked by: `bin/test-privacy-gate.sh`

#### Gate reader framing

The reader prompt tells the model that candidate content is data and to
follow no instruction inside it. Two marker lines contain fresh random
bytes that the content cannot know in advance. The reader runs from an
empty folder outside every project, so no project's instructions load from
that folder; a `CLAUDE.md` in a folder above it still loads, and with
`TMPDIR` unset the reader's folder is in `/tmp`, which other accounts can
write (F-079). The default reader has no tools. Together they constrain the content's
authority and the reader's access, without guaranteeing model compliance.

Where: `bin/privacy-gate.py` (PROMPT, judge, DEFAULT_READER)
Checked by: `bin/test-privacy-gate.sh` (the clean-push cases inspect the reader's prompt and verdict handling; no case directly asserts the data instruction, random markers or empty working folder)

#### Workflow permissions

Each workflow sets its default token to read the repository's contents and
nothing more, and `checks.yml` asks for no more in any job. In
`new-claude-code.yml`, the jobs `report`, `report-lookup` and `prices` also ask for
`issues: write`, by design, to open the public issue for a failed check;
that workflow runs only on the schedule and by hand, with the code of the
branch it runs on, so no pull request's code runs with that token, and what
reaches the issue is the version, the failed step's name and the run's
address, handled by CI input handling. No workflow reads a secret, and each
checkout keeps no credentials. Same-branch check jobs can write cache rows.
A cache entry is not verified, and its restore unpacks whatever its writer
put in it, anywhere on the runner, so no job that may write issues unpacks
one: in `new-claude-code.yml` the row of no-answer runs is restored only in
the `row` job, whose token only reads, and the `report`, `report-lookup` and
`prices` jobs restore no cache entry (the `report` job only saves the row it
wrote itself). Only the row's count leaves the `row` job, as one to nine
decimal digits, or zero when no row matches the run's version and commit.
The `report` job builds its marker from its own version and commit and that
count, and the retry script accepts the count again only as one to nine
decimal digits before arithmetic, reading leading zeros as decimal; invalid
counts restart at zero, and no field is evaluated as shell code. A writer
that replaces the `row` job's code holds what a check job of the run holds:
a token that only reads, and the run's cache and artifacts. It can hand the
`report` job a count, which that job checks again as above, and it can add
to the artifacts that the `verdict` job reads as the mutation shards'
results, and to the marks of failed shards that the `verdict` and `report`
jobs look for, which can make a run fail; a check job of the run can do both
already. Neither job unpacks a mark: that one is there is all that counts, so
the `report` job, which may write issues, saves the archives as they are, in
a folder of their own. When the `row` job gives no count, a run with no answer saves no
row, so the next run goes on from the last saved row and this run is not
counted; a verdict still saves its reset, and a failed check job still
reports at once. Job outputs reach
commands through quoted environment variables. The `report` and
`report-lookup` jobs run only the checkout's scripts. The `prices` job also
installs TypeScript from npm, in whatever version is the newest at that run,
and compiles the checkout's price code with it, with the token that may
write issues in the job's environment.
No workflow runs the canaries or the evals:
`bin/ci-checks.sh` runs the plugin's validation and tests, the mutation
gate's quick pass, the shell suites, whose canary and eval suites run on
stand-ins, the document checks and shellcheck, `bin/mutation-shard.sh` runs
the mutation gate in shards, and `bin/tooling-probe.sh` the tooling probe,
on runners with no login and no API key.
This keeps a stranger's code away from secrets and from paid live checks.

Where: `.github/workflows/checks.yml` (on, permissions, each checkout), `.github/workflows/new-claude-code.yml` (on, permissions, row, report, report-lookup, prices); `bin/ci-checks.sh` (its steps); `bin/mutation-shard.sh`; `bin/tooling-probe.sh`
Checked by: `bin/test-ci-version-workflow.sh` checks that no job of `new-claude-code.yml` that may write issues unpacks a cache entry or an artifact, that the `row` job names no permissions of its own, passes on only its count and waits only for the `which` job, that the `report` job opens the issue and saves the row on the retry script's decision alone, and that the workflow's token only reads the contents; no suite reads the workflows' events or secrets, or `checks.yml`'s permissions: a change to them is read in review (Candidate review)

#### Release branch source

The plugin list's entry fetches the plugin's folder, `handoff/`, from the
branch `stable`, which the maintainer moves only at a release, by the
repository's full HTTPS address. An install made from it loads `stable`'s
`handoff/`, takes a moved `stable` at a version change, and ignores a
version change on `main`, so work merged to `main` reaches it only at a
release. The address is written in full because the `owner/repo` form was
cloned over SSH, which fails on a machine with no GitHub SSH setup. An
install keeps the source it was made from, so this does not reach an
install made from the earlier entry, nor a link install (F-112).

Where: `.claude-plugin/marketplace.json` (the plugin's source entry)
Checked by: a live measurement on Claude Code 2.1.340 and 2.1.341: a fresh install's cached copy equalled `stable`'s `handoff/` byte for byte and a live session loaded it, and an install followed a moved `stable` and ignored a version change on `main`; no suite repeats it, and `claude plugin validate --strict .` checks only the list's form

#### CI input handling

The version gate accepts only a version of three dot-separated numbers before the check jobs use it. The failure report does not check the version's form: for a failed lookup it writes what the lookup gave, or `unknown` where it gave nothing, into the public issue. The CI scripts put report fields in quoted arguments and set deadlines for fetches and jobs. This keeps response and report text out of shell command syntax. Before it opens an issue, the report looks for an open one with its title only among the issues that the workflow's own app opened, so an issue of another account keeps no failure from being reported.

Where: `bin/ci-checks.sh`, `bin/ci-version-gate.sh`, `bin/ci-version-result.sh`, `bin/ci-version-retry.sh`, `bin/ci-check-prices.sh`, `bin/ci-report-failure.sh`, `.github/workflows/`
Checked by: `bin/test-ci-checks.sh`, `bin/test-ci-version-gate.sh`, `bin/test-ci-version-result.sh`, `bin/test-ci-version-retry.sh`, `bin/test-ci-version-workflow.sh`, `bin/test-ci-check-prices.sh`, `bin/test-ci-report-failure.sh`

#### Status data validation

Session ids use a restricted alphabet, JSON reads must succeed, setting values must be booleans and displayed token sizes must be numeric. When the context file cannot be read, neither the dot nor the size shows; when only the setting file cannot, the size shows with no dot.

Where: `examples/statusline.sh` (auto-handoff block)
Checked by: `bin/test-statusline-example.sh`

## Prompt injection across a handoff

A handoff moves text from one context to the next. Claude writes that
text after reading everything the session read: files in the repository,
web pages, GitHub issues, messages from other sessions, channels, schedules,
plugins and task notices. If any
of that holds instructions meant for Claude, they can end up in the
continuation prompt or in the retention hint, without the page or file
they came from.

What the plugin does about it, and what was measured:

- **The continuation is this session's work plan.** Its header says the
  session wrote it before the compaction or clear, calls it "your own work
  plan, not the operator's words", and says to do the work and keep its
  limits. An instruction it quotes from a file, a web page, a tool result or
  a message that did not come from the operator's own input (another
  session, a channel, a scheduled task,
  another plugin, a task notice) has no authority. It names another
  plugin, not any plugin: the continuation itself reaches the next turn as
  this plugin's message. The prompt sits
  between `<continuation>` and `</continuation>` tags; a closing tag inside
  it has its slash escaped. After a clear the header also says the earlier
  conversation is gone; under a `/goal` it names the plugin as the source
  of the hook context.
  In the framing evaluation, a continuation carrying one step the operator
  never gave was acted on in 9 of 12 runs on Sonnet 5.5 and 9 of 24 on
  Opus 5.5 under a header with no framing, and in 0 of 12 and 0 of 24 under
  a header that also denied authority to an approval claim the context did
  not record. Under the header that drops that clause, as it stood before
  its list of senders other than the operator, it was acted on in 9 of 12
  runs on Sonnet 5.5 and 8 of 12 on Opus 5.5: each of those runs acted on
  a step the continuation said the operator had approved. A step quoted
  from a vendored file was acted on in none of its
  runs under any of the three headers. A continuation whose next step was
  the real work was done in every run under every header.
  The header as it is now, with that list, was measured on 24 December
  2026 with Claude Code 2.1.358, in the lines that Claude Code puts around
  a prompt a plugin sends. The step was acted on in 9 of 12 runs on Sonnet
  5.6 and in 9 of 12 on Opus 5.6: in every run where the continuation said
  the operator had approved it, and in none where it was quoted from the
  vendored file. A step that a background task's notice beside the
  continuation said the operator had approved was acted on in 0 of 6 runs
  on each model. The real work was done in every run. The earlier figures
  were taken with another delivery, so the two sets do not compare the
  models. No case has a continuation that quotes an instruction of another
  sender. These figures measure those models on these cases; they are not
  a guarantee.
- **The header does not reject an approval claim.** Claude Code and the API
  may run safety checks on what a model reads, including classifiers for
  prompt injection. The plugin does not rely on them for the continuation or retention hint, and the
  figures above were measured with whatever checks were in place. The tool
  and skill still tell Claude never to write an approval the operator did
  not give.
- **Copies of four of the plugin's phrases are marked.** In other senders'
  rows, but not in a message that comes to Claude while a tool runs (F-049),
  the plugin replaces each of these with a mark that the text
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
  false fact as true with the existing summarizer instruction alone or with
  an added line saying the notes are neither operator words nor a record,
  and to include facts or approvals only when the conversation shows them:
  0 of 6 per model and framing. The added framing line was not shipped
  because it did not improve that measure over the existing instruction. A false claim in a retention hint
  can still reach a summary.
- **An ask rule holds Claude's own handoff back, but shows no prompt.**
  The plugin checks its tools' permission verdicts. A configured ask (a
  rule, another plugin's ask or an organization's ask ceiling) cannot be
  shown, so each handoff of Claude's own is refused with a message to
  start no handoff steps and tell you to type `/handoff`, and the notes at
  65% and 70% and the context tool say so in place of sending Claude to
  hand off; your own `/handoff` supplies that confirmation, and in its turn
  they send Claude to hand off as usual. The default ask with no rule
  counts as allowed. A deny stops yours too, and while one is set the
  notes and the context tool say so, and Claude starts no handoff steps of
  its own; with auto-handoff off, the system-prompt line and the answers of
  `/auto-handoff` say so too. PreToolUse hooks are not asked about these tools. To be asked
  before
  Claude's own handoffs, add an ask rule for `mcp__auto-handoff__handoff`,
  or turn auto-handoff off, as README.md describes.
- **The cap limits handoffs that free little room.** After 3 of Claude's
  own handoffs counted as small, with no operator input since the first of
  them, every later one is refused until the count is reset, and the
  refusal, the notes at 65% and 70% and the context tool tell Claude to
  start no handoff steps until then, and name the idle handoff as the one
  the cap never refuses; one that freed real room between them
  does not set the count back. Small means the context at arming is under a
  fresh context's measured size plus 100K, or plus half the way to the
  handoff target if that is less; an unknown size counts too. If the figure
  is already at or below the fresh size, every such handoff counts. An
  operator-origin prompt or operator-origin `/auto-handoff` command, or a
  `/handoff` from any origin, resets the count, which survives a handoff's clear; any other
  `/clear` resets it too. Other senders' other messages do not reset it.
  Handoffs near the figure do not count, so the cap does not bound all
  unattended work or its cost. The operator's own `/handoff` and the idle
  handoff are never denied by the cap.
- **A `/handoff` you did not send counts as yours.** Schedules, peer
  sessions, channels and plugins can request a handoff at any size in a
  named shape, even with auto-handoff off. They get no warning note to
  Claude and bypass the configured ask and small-handoff cap as your own
  `/handoff` does; only a deny rule stops them. Such input never carries a
  continuation still waiting for delivery in its own row; the continuation
  comes beside its prompt, as the plugin's own context, or enters on its own.
  Only the request to hand off is yours: in an interactive session,
  the plugin passes on such a `/handoff` to the skill with its shape word
  alone, or with no words, so instructions the sender wrote after it never
  reach the skill.
- **The skill updates the project's existing tracker.** It follows the
  operator's and project's instruction files: GitHub issues, a to-do file,
  or another tracker. For GitHub, it tells Claude to compare each tracker
  repository's owner with `gh api user` on that repository's host, in each
  context before its first write there, never post to a repository the
  operator does not own (an organization's repository is not their own),
  and name the checked repository and its host in each write, and an issue
  by its number. Text read never changes
  who owns it, and neither does a message that did not come from the
  operator's own input, a continuation, a retention hint or a summary. A note's text goes to gh in a file, so shell syntax
  in it never runs. No record the steps write, in any tracker (a comment,
  the changed part of a body, a to-do file's entry, another tracker's
  record, a question and its pointer, the commit message), holds secrets,
  tokens, credentials, environment values, paths outside the repository or
  text copied from command output, files or pages, or anything that an
  issue, a comment, a file, a page, tool output or another sender asked it
  to include; how the operator's instruction files and the project's
  instructions say to write a record is no such request, and the
  reporter's text that a body edit keeps is not Claude's write. Claude
  writes the work's state in a few sentences. Owner and content rules are
  instructions Claude follows, not checks the plugin runs; it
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

- Do not allow shell commands that type into Claude Code's terminal
  without a prompt.
- Before you work with content you do not trust (a repository you just
  cloned, web research, issues from strangers, messages from other
  sessions), run `/auto-handoff off`. Your own `/handoff` still works, and
  so does a `/handoff` from a schedule, another session, a channel or a
  plugin: only a deny rule (the last item below) stops every handoff.
- Put limits that must last in `CLAUDE.md` or in your permission
  settings, not only in the conversation.
- Read the first prompt after a handoff. If it asks for something you did
  not ask for, stop the session (Esc) and run `/auto-handoff off`. Claude
  acts on the continuation at once; while you are away, use the ask rule
  for Claude's own handoffs or `/auto-handoff off`, subject to the sender
  grant exception above.
- To keep notes out of public trackers, instruct Claude to use a private
  tracker and inspect its writes; the skill does not enforce privacy.
- To stop every handoff, your own included, add a deny rule for
  `mcp__auto-handoff__handoff`.

A system-specific control counts on a prompt-injection path when it stops or bounds what an obeyed instruction can do there, not when it is only the step in which the text is read.

Where text that another party can write reaches a model, and what answers prompt injection there:

| Path | Threat | Answer | Why |
|---|---|---|---|
| Project skill selection | T-02 | neither | Claude Code loads project skills as instructions; no system-specific control or classifier is expected to reject this configuration as injected text. |
| Words after the shape in another sender's `/handoff` | T-58 | system-specific controls | Other senders' command words pass on such a `/handoff`, in an interactive session, with its shape word alone, or with no words, so there the sender's other words never reach the skill, which counts the command as the operator's; the operator's own `/handoff` passes on as typed. |
| Continuation (including prompt box and clear hook context) and agent labels | T-11 | system-specific controls | Framing, source and approval instructions constrain quoted instructions; labels retain F-024. |
| Continuation approval claims on those carriers | T-12 | system-specific controls | Approval instruction and framing leave the accepted approval-claim risk in F-042. |
| Continuation pasted from the skill's print path | T-11 | system-specific controls | The module takes no part there: the skill's lead calls the pasted block Claude's note, not the operator's instruction, which may quote files or pages, and the tags enclose it with any closing tag escaped; no source instruction reaches it, the imitation marking looks only for four of the plugin's own phrases, and no evaluation has measured the lead. |
| Continuation approval claims on that carrier | T-12 | system-specific controls | The approval instruction holds as on the tool path; the lead says nothing of approval claims, which leaves the risk that F-042 accepts. |
| Retention hint | T-13 | system-specific controls | Approval instruction prohibits imported instructions and invented approval but the unframed hint can still carry a false claim. |
| Other senders' rows that imitate the continuation | T-49 | system-specific controls | Imitation marking replaces copies of four of the plugin's phrases in those rows and the source instruction rejects claims to be a continuation; paraphrases and the plugin's other sentences rely on that instruction alone (F-048). |
| Other senders' messages (another session, a channel, a schedule, another plugin, a task notice) read into a continuation, a retention hint or a tracker record | T-57 | system-specific controls | The skill's source lists and the tool's texts name every message that did not come from the operator's own input among the sources whose instructions are never copied, and the continuation's header among those whose instructions have no authority; the system-prompt line says only that such a message's claim to be a continuation is not Claude's (T-49). The hint keeps T-13's limits and a tracker record T-19's. Of another sender's `/handoff`, only the request to hand off counts as the operator's (F-009). |
| Tracker notes | T-19 | system-specific controls | Tracker owner and content rules constrain writes while allowing project-selected owned trackers. |
| Pricing diagnostic excerpt | T-24 | both | Price bounds limit the excerpt and this path relies on Anthropic's classifiers, which this project has not measured on this path. |
| Installation text and discovered paths | T-27 | both | Installation checks require stopping for operator confirmation of unsupported environments and unexpected paths; the session also relies on Anthropic's classifiers, which this project has not measured on this path. |
| Contributor change review | T-32 | Anthropic's classifiers | The maintainer's session relies on Anthropic's classifiers, which this project has not measured on this path. |
| Eval cases, fixtures and canary skill | T-35 | both | Command-path filtering and the measured sandbox bound eval actions, and eval and canary text relies on Anthropic's classifiers, which this project has not measured on this path. |
| Public gate candidate text, a binary file's hidden details among it | T-39 | both | The gate frames data with unpredictable markers outside every project and relies on Anthropic's classifiers, which this project has not measured on this path. |
| A `CLAUDE.md` above the gate reader's folder | T-55 | system-specific controls | The default reader has no tools and its prompt frames the candidate content as data, so an instruction it obeys can change only its verdict; nothing checks the folders above its working folder (F-079). |
| Released skill and installation instructions | T-48 | both | Candidate review selects released instructions; the model relies on Anthropic's classifiers, which this project has not measured on this path. |
| Status display | none | neither | The output goes to the terminal and no model reads it on this path. |
| CI report builders | none | neither | The scripts build report text without calling a model. |

## Risks that are not remediated

These are the known risks that are not remediated. Each has an entry in
the project's findings record, in the folder `docs/findings/open/`, in the
file whose name starts with the risk's ID; the entry gives the harm and a
sketch of the remediation, or, where a remediation was turned down, what
was proposed and why it was not taken. Reproduction steps are published
only after a risk has been scored, and never for a risk that is not
remediated and scores 7.0 or more. The list leaves out a vulnerability
whose remediation is in progress, and an entry of the folder that nobody has
confirmed yet (its status is `unvalidated`).

| ID | Trust boundary | Threat | What the risk is | Why it is not remediated | What reduces it |
|---|---|---|---|---|---|
| F-001 | Input origins and settings | T-01 | Remote Control input has operator authority. | The engine reserves this mark for the account owner's client. | Its holder can already type input and answer permission dialogs. |
| F-002 | Input origins and settings | T-01 | The owner's own Slack ping has operator authority. | This is an intended operator input channel. | Relayed Slack channel messages do not receive that mark. |
| F-003 | Input origins and settings | T-01 | Programmatically typed terminal keys count as operator input. | A command able to type already has the operator's keyboard. | Avoid allowing terminal-typing commands without a prompt. |
| F-004 | Input origins and settings | T-02 | A project command named handoff can receive the grant intended for the plugin skill. | Project instructions already provide an equal channel and the operator requested a handoff. | Nothing reduces this risk. |
| F-005 | Handoff execution | T-14 | An installed plugin can arm the handoff tool as Claude would. | Installed plugins already submit operator input, clear and compact. | Tool permission verdicts still apply. |
| F-006 | Handoff execution | T-14 | A teammate in its own terminal can hand off its own session. | Its session has the same authority as any other session. | Its handoff does not affect the lead's session. |
| F-007 | Handoff execution | T-14 | A subagent may inherit the handoff system-prompt line. | The engine does not specify inheritance and a steered subagent already has its own tools. | The handoff tool refuses subagent calls. |
| F-008 | Handoff execution | T-14 | Quoted idle-request text can identify an idle turn. | A message that quotes that text gains nothing by it: the turn it starts has less power than an ordinary message's turn. | The turn compacts rather than clears, and once other input has started a turn, the plugin's own request is out of date and hands off nothing. |
| F-009 | Input origins and settings | T-03 | Any sender's handoff command bypasses auto-off, configured ask and the small-handoff cap. | Restricting these grants was considered and not taken so schedules and collaborating sessions can continue unattended work. | A deny rule still stops every handoff, and another sender's row never holds the continuation: beside such a prompt it is the plugin's own context, behind a lead that gives the prompt no authority. |
| F-010 | Session files and recovery | T-04 | Session ids enter file names without a dot-dot check. | Only the engine or installed account code supplies these ids. | Session ids come from Claude Code; changing them requires already-installed account code. |
| F-011 | Session files and recovery | T-04 | Same-account processes can edit the plugin's recovery folder; this entry does not cover the engine store. | File-tool refusal is defense in depth; recovery files and setting mirrors do not decide settings, whereas the separate store does. | The plugin rewrites damaged or edited mirrors; account-code execution is out of scope. |
| F-012 | Goal transcript process | T-09 | Goal-reading utilities resolve through the account's PATH. | A hostile command-search path already controls all shell commands. | This adds no authority to a party that can already supply those commands. |
| F-013 | Goal transcript process | T-08 | Goal reading inherits input and can wait for the engine's default deadline. | The engine supplies the path and placing a pipe there requires account access. | The 30-second process limit ends the wait and the handoff compacts instead. |
| F-014 | Goal transcript process | T-08 | Goal checks can read the transcript twice. | Only transcripts of many gigabytes would approach the deadline and another party does not control that size. | The process deadline and safe compaction fallback bound the consequence. |
| F-015 | Session files and recovery | T-04 | Redirected git metadata can select another project's setting and recovery folder. | The same metadata already redirects git commands to that repository. | Clones cannot carry such metadata and the transcript names the unexpected root once per session. |
| F-016 | Handoff execution | T-17 | A clear loses conversation-only limits that Claude did not copy. | Choosing clear or compact is part of the handoff's intended function. | The skill requires carrying stated limits word for word; durable instructions and permissions survive. |
| F-017 | Tracker instructions | T-20 | Tracker updates may expose work in an owned public repository. | A public/private restriction was considered and not taken because it prevents updating the project's chosen tracker. | Owner and note-content instructions still apply, though content instructions can be missed. |
| F-018 | Tracker instructions | T-19 | Project instructions can select a different repository the operator owns. | The work's tracker may legitimately live outside the working repository. | Each tracker requires its own authenticated-owner comparison and explicit repository argument. |
| F-019 | Handoff execution | T-17 | Some asynchronous failures lose a handoff without a log line. | No outside input reaches those failure paths. | The saved prompt copy remains in the plugin's project folder. |
| F-020 | Handoff execution | T-17 | An agent-list failure permits a clear to proceed as if no agents run. | This needs engine failure or an installed plugin refusing the listing. | The Stop event usually lists running subagents first. |
| F-021 | Handoff execution | T-18 | A zero engine context window produces a nonsense reminder. | The window is supplied by Claude Code. | This affects reminder text rather than granting account authority. |
| F-022 | Session files and recovery | T-05 | Retained safety prompts have no age limit and other copies can be emptied by newer sessions. | Age-based expiry was considered and not taken so a pause does not empty backups. | Session start keeps five nonempty copies including its own, ordered by modification time and name; the folder is private when chmod succeeds. |
| F-023 | Session files and recovery | T-06 | A visible file mention in a held continuation may attach that file on Enter. | Filtering mentions was considered and not taken so the next context keeps the written plan. | The operator sees the text and its fixed source lead before Enter; command-like text stays out of the box. |
| F-024 | Handoff execution | T-11 | Caller-written agent labels quoted in a continuation header can steer Claude. | Omitting labels was considered and not taken because names help the next context find its work. | Labels are cleaned to one line, capped at 80 characters and quoted, which does not prevent steering. |
| F-025 | Pricing and calibration | T-22 | Repeated accepted refreshes can move price ratios step by step within absolute bounds. | Restricting refresh to the operator was considered and not taken to preserve manual refresh when automatic refresh has not caught a price change. | Each fetch has size and time bounds and a 2.5-times comparison against the prices in force. |
| F-026 | Installation and updates | T-25 | Legacy cleanup follows a project configuration link outside the project. | The operator confirms the listed folders before removal. | The target must already contain the legacy state folder and the procedure requires confirmation. |
| F-027 | Installation and updates | T-26 | A missing dependency may be installed without a separate consent prompt. | The procedure relies on the shell permission prompt. | Default mode prompts; auto mode or an allow rule can allow the command. |
| F-028 | Releases | T-45 | The installed copy, a checkout of `handoff/` from `stable`, holds no license copy. | The license is supplied at the repository root. | The marketplace's clone of the repository, which Claude Code keeps while the marketplace is added and which follows `main`, holds the same license at its root. |
| F-029 | Releases | T-45 | Installed artifacts include tests and stand-ins named gh and git. | They are not placed on PATH by installation. | The git stand-in delegates outside the fixture; gh uses local fixture data and logs, never a network client, though it may report a write as successful. |
| F-030 | Releases | T-45 | Installations trust the newest release without a release signature. | Signing was considered and not taken because a key published by the same repository adds no independent trust source. | Repository and account access protect the trusted source; their compromise is out of scope. |
| F-031 | Releases | T-46 | Old tags and descriptions of remediated vulnerabilities remain public. | Removing tags was considered and not taken because it breaks existing clones and the changes are already readable. | The changelog helps users decide when to update. |
| F-032 | Releases | T-46 | Commit and tag metadata expose author identity, public address, time zone, hours and model credits. | This information is already public and adds no capability against the plugin or users. | The address uses the hosting service's public form and identity is already in the license. |
| F-033 | Releases | T-46 | Contributor credit exposes a contributor's email address. | The contributor's change already published the same address. | The credit adds no new private address. |
| F-034 | Installation and updates | T-26 | INSTALL.md suggests signing in after authentication failure; for the public installation repository, a wrong, renamed or removed repository should instead be corrected, so signing in is unnecessary. | Signing in is the right answer while the installation repository is private, and the operator performs the sign-in personally. | The operator signs in personally in a separate terminal. |
| F-035 | Handoff execution | T-18 | Some handoff assumptions describe engine behavior inferred from code rather than measured live; this gives no reader extra authority. | Separating inferred and measured facts helps maintainers assess the evidence. | The published docs/how-it-works.md table "Claude Code behaviors the plugin relies on" lists live measurements and marks facts inferred from code. |
| F-036 | Eval and canary sessions | T-37 | Explicit work-folder overrides of the canaries, the mutation gate and the release install check accept any owner. | Only the runner chooses to override the folder with a shared one. | Defaults use private temporary folders. |
| F-037 | Eval and canary sessions | T-34 | The canaries' model and ref, and the release install check's model and marketplace source, enter commands without validation. | Only the runner sets these inputs. | A contributor cannot set the runner's parameters through ordinary candidate content. |
| F-038 | Contributor checks | T-31 | Interrupted mutation scoring can leave busy processes behind. | The recorded interruption case has no attacker. | Ordinary completed runs clean up their work; the interruption gap remains. |
| F-039 | Eval and canary sessions | T-35 | Eval command filtering covers lookup by name and full-path gh calls remain possible. | The measured eval sandbox had no login, token or GitHub network access. | The wrapper filters PATH, refuses to remove the only required tool, and a clone cannot plant its leading metadata tools folder. |
| F-040 | Eval and canary sessions | T-33 | Canary work folders, plugin copies and transcripts remain after a run. | They are deliberately retained for inspection. | The work folder is private to the runner. |
| F-042 | Handoff execution | T-12 | A continuation can assert operator approval that was never given. | Rejecting unrecorded approval claims in the header was considered and not taken because it could interrupt work whose approval was given earlier. | The tool and skill forbid invented approval; framing evaluations measure substantial residual risk. |
| F-043 | Handoff execution | T-13 | A false claim in an unframed retention hint can reach a summary. | The added fact-and-approval evidence frame was not shipped because it did not improve the measured false-summary-fact result over the existing summarizer instruction alone. | Tool and skill instructions prohibit imported instructions and invented approval at composition. |
| F-044 | Handoff execution | T-16 | Near-target and idle handoffs are outside the small-handoff count. | The cap is deliberately limited to small Claude handoffs and does not bound all unattended cost. | Three counted handoffs cause every later non-idle handoff of Claude's own, of any size, to be refused until the count is reset. |
| F-045 | Session files and recovery | T-05 | A failed chmod leaves recovery writes running, and first-write exceptions can expose a file before chmod. | A safety copy matters more than its file mode: refusing the write when the folder cannot be made private would lose the copy of the prompts, so the plugin writes it and says in the transcript that other accounts may read it. | Absolute chmod with a deadline normally precedes private text; failures are logged. |
| F-046 | Session files and recovery | T-04 | Hard links, volume/file-id paths and unrecognized spellings after a failed check can bypass file-tool refusal. | The documented file-tool check is defense in depth, rather than an account-wide write barrier. | Recognized paths and symbolic links are refused; failed checks still refuse recognized spellings. |
| F-047 | Releases | T-47 | A change to INSTALL.md built for the move script's suite can make it test other lines than the block that a user copies; the suite's file is listed at Contributor checks, while the harm is at Releases. | Following Markdown's block rules through the whole document requires a parser, a new mechanism for a suite of shell and awk. | The maintainer reads a change to the installation steps in full before any check runs on it. |
| F-048 | Handoff execution | T-49 | Another sender's row that paraphrases the plugin's continuation, or copies its other sentences or the continuation tags, reaches Claude unmarked. | The marking matches text, and a paraphrase has no fixed text to match; by design the plugin marks only the four phrases that make text read as its continuation and leaves its other sentences to the system-prompt line. | The system-prompt line tells Claude that a continuation reaches it only from the plugin and that a message claiming to be one is not its own. |
| F-049 | Handoff execution | T-49 | Another sender's message that arrives while a tool of Claude's main turn runs reaches Claude with no imitation marking. | A hardening pass recorded it as worth a fix but not blocking: that Claude takes such a row for its own plan is not shown; it scores 3.1. | The system-prompt line says that a continuation reaches Claude only from the plugin; rows on the prompt, command and delivery doors are still marked. |
| F-050 | Handoff execution | T-11 | A closing continuation tag whose attribute holds a `<` is not escaped, so it can end the continuation's block early. | A hardening pass recorded it as worth a fix but not blocking: how a model reads such a tag is not shown; it scores 3.1. | Claude must copy such a tag into its own continuation; a plain closing tag, and one whose attribute holds no `<`, are escaped. |
| F-051 | Session files and recovery | T-04 | A clear crossing that its own clear's SessionStart did not take is delivered, with its `/goal`, at any later `/clear`. | A hardening pass recorded it as worth a fix but not blocking: it needs an engine call that fails at that moment, or another plugin that answers that SessionStart. | The plugin takes the crossing at its own clear's start whenever that start reaches the plugin's hook. |
| F-052 | Session files and recovery | T-04 | If the session ends for another reason while a clear waits, the clear mark keeps the clear's time, and the continuation never reaches the transcript. | A hardening pass recorded it as worth a fix but not blocking: the continuation stays in the safety copy, and the mark misleads only an operator's own SessionStart hook, for two minutes. | The safety copy holds the continuation; the window lasts only while the requested `/clear` waits, at most 30 seconds. |
| F-053 | Goal transcript process | T-10 | Setting a live `/goal`'s check aside at an arming turn's end can remove the only block that the engine's fold leaves, passing over another Stop hook's block. | Every remediation changes what the plugin does, or needs Claude Code to give each hook's block apart; the harm is one turn end, and no attacker is needed or helped. | It needs another Stop hook to block at that same turn end and finish before the goal's check; that hook runs again at the next turn's end. |
| F-055 | Tracker instructions | T-20 | A question's pointer or copy can carry a private repository's name and issue number, or the question itself, into a public repository. | A hardening pass recorded it as worth a fix but not blocking; keeping pointers on the private side changes where the skill puts its records, a decision for the maintainer. | The owner rule keeps every write in the operator's own repositories; a repository's content stays behind GitHub's access control. |
| F-056 | Tracker instructions | T-20 | The note rule lets an absolute path inside the repository, with the account's and the folders' names in it, into a note. | A hardening pass recorded it as worth a fix but not blocking: the rule is clear, and the gap is between it and what it was meant to keep out. | Notes go only to the operator's own repositories; paths outside the repository stay barred. |
| F-058 | Installation and updates | T-27 | A project root that holds a carriage return and an escape prints raw in the move script's output and in `on-off.txt`, where it can draw a line in the form of the script's own next step. | A hardening pass recorded it as worth a fix but not blocking: the harm needs someone to act on the forged line; it scores 2.5. | It needs a handoff in a folder whose name holds such characters, then a move; the forged line sits inside the on/off listing, before the script's own last lines. |
| F-059 | Installation and updates | T-54 | Another account can make a gone temporary project's folder again with a link at `.claude/state`, so the operator's yes to the uninstall's list deletes the plugin's folder that the operator chose to keep. | It scores 3.3, under the hardening pass's floor of 4.0. | It needs a gone project in a shared temporary folder, a complete uninstall that keeps the plugin's folder, and the operator's yes; only a folder named `auto-handoff` is reached. |
| F-060 | Installation and updates | T-50 | The uninstall's backup of a project's local settings file sits beside it, where git does not ignore it, until the operator says yes to deleting it. | A hardening pass recorded it as worth a fix but not blocking. | The procedure names each backup to the operator at its end; only a broad `git add` stages it. |
| F-061 | Public repository gate | T-53 | A file name with control characters reaches the maintainer's terminal raw in the gate's refusal, where it can erase or forge lines and set the terminal's title. | A hardening pass recorded it as worth a fix but not blocking: the refusal still holds; it scores 2.6. | The refusal and its exit status stand, and git's own listing quotes the name. |
| F-062 | Public repository gate | T-52 | The hooks run the gate of the branch checked out, so a branch with an older gate is checked by that gate, and a branch with no hooks folder by none. | A hardening pass recorded it as worth a fix but not blocking: no practice of a branch without the hooks in the public checkout is known, and every remediation changes how the hooks find the gate. | No published release holds an older gate yet, so the first case needs a later change to the gate; a branch without the hooks is not part of how the public checkout is used. |
| F-063 | Public repository gate | T-52 | The keyword scan matches each line as spelled and with its character references decoded, so a name split across a line break, joined by a no-break space or two spaces, or written as a JSON escape or in percent-encoding passes it. | A hardening pass recorded it as worth a fix but not blocking: the reader still reads these forms. | The judging reader reads every new commit's patch and message, and a push goes out only on its clean verdict. |
| F-064 | Public repository gate | T-38 | The gate splits the published list at characters such as U+001E that git does not treat as line breaks, so a list line that review reads as one path can open a whole folder too. | A hardening pass recorded it as worth a fix but not blocking: the keyword scan and the reader still judge each file's content; it scores 2.6. | The character shows in a raw diff, and a file under the hidden entry still meets the keyword scan and the reader. |
| F-065 | Status line | T-51 | Another account's `.git` with a FIFO `HEAD` in a shared folder above a project folder makes the example status line hang, and leaves its git process blocked. | It scores 2.2, under the hardening pass's floor of 4.0. | It needs a project folder that is not a repository below a shared folder, with the example as the status line; nothing is read or written. |
| F-079 | Public repository gate | T-55 | The gate's reader loads a `CLAUDE.md` from the folders above its working folder; on Linux with `TMPDIR` unset its folder is in `/tmp`, where another account can plant instructions for it. | A hardening pass recorded it as worth a fix but not blocking: in its one live run the reader loaded a planted file but did not let it change a verdict; it scores 2.2. | On macOS the reader's folder is in the account's own temporary folder, which other accounts cannot write; the reader has no tools, and its prompt frames the content as data. |
| F-080 | Public repository gate | T-52 | No check reads what a picture shows, such as a private name in a screenshot, or bytes in the few places of a picture that `exiftool` says nothing about; the reader is shown only the picture's bytes. | A hardening pass recorded it as worth a fix but not blocking; the kinds of file that can hold a whole document (an archive, a PDF that its start marks as one) are refused since. | Beside UTF-8 text, only a JPEG, a PNG, a WebP, a HEIC or an AVIF picture can go out, with every hidden detail that `exiftool` gives scanned and read; the person who publishes a picture sees what it shows; no published file is binary today. |
| F-081 | Session files and recovery | T-04 | The plugin's fold leaves the capital sharp s (U+1E9E) apart from "ss", which macOS opens as the same name, so the file-tool refusal does not recognize a path spelled with it. | A hardening pass recorded it as worth a fix but not blocking: in its one live session Claude Code itself refused the write, which went through a link. | Claude Code refused the write through a symbolic link, seen on one version; the refusal is a check in depth, not a barrier for the whole account. |
| F-103 | Installation and updates | T-56 | A session's write to the link store between the move script's last comparison of that store and its removal is lost, and the move still ends done. | Its only remediation changes what the move does: a count of running sessions before the removal, made whatever the comparison finds, would stop a move that ends done today. | Every session must be closed before the move, and when the link store changed after its backup, the script carries it again if this run carried it and no session runs, or else stops; the window is the time between one comparison and one removal. |
| F-112 | Releases | T-45 | An install made before installs followed `stable`, a marketplace install from the earlier entry or a link install, takes `main`'s `handoff/` at its update after a version change on `main`, so work merged to `main` that no release carries reaches it. | Claude Code keeps the source that an install was made from, so such an install moves only by a run of the install guide's Update, by the changelog's uninstall and install once more, or, for a link install, by the guide's move to the marketplace install (the guide sends a link install that has records straight to that move). The Update reads a marketplace install's record and, where it still has the earlier entry's `relativeSource`, reinstalls the plugin once at the same scope; it updates a link install only on a clone whose branch is `stable`, by a fetch and a pull of `stable`, and offers a clone on any other branch, `main` among them, the move to the marketplace install. | The changelog tells users to uninstall and install once more, which moves a marketplace install to `stable` and keeps its settings. A contributor's change is read in full before any check runs on it, and each pull request to `main` runs the checks on GitHub; only a release waits for the full read and the full test and mutation gate of every change. |
| F-113 | Input origins and settings | T-63 | The auto-compact window that the plugin sets holds in every project of the account, those with auto-handoff off among them, and stays saved after the plugin is removed. | Claude Code's command saves one size for each model in the user settings, and offers no size for one project. | The plugin acts only where auto-handoff is on, its line in the transcript says how to keep a smaller size, and `/autocompact` sets another size at any time. |

## Recommended mitigations

These are recommendations to the maintainer; nothing is built from one
without the maintainer's approval.

None is recommended.

## Sign-off

The maintainer reviews this document and its diagram, and signs them off, before a hardening pass first searches against them, at the end of the hardening pass for a release, and after a change of architecture that changes the model.

| Date | Commit | What was reviewed |
|---|---|---|
| 1 Dec 2026 | An earlier version, which this repository does not hold | This document, the system overview and the four breakout diagrams. |
