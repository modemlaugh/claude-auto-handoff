# Changelog

## 0.4.0 - 2026-12-27

- The idle handoff now also works near your plan's usage limit. Claude Code
  skips its idle compaction there (seen from 75% of the week's usage on), so
  no idle handoff came, and your next message sent the whole conversation
  again, uncached. The plugin now asks Claude to hand off by itself, four
  minutes before the prompt cache expires, until 99% of a usage window of
  your plan is used. It keeps to Claude Code's own conditions: 200K tokens or
  `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`, the one-hour cache, and
  `idleCompaction`. `/auto-handoff idle off` still turns it off, and
  `/auto-handoff status` says how far it goes.
- The calibrated figure is now the size the cost model picks, with nothing
  taken off it. The plugin used to subtract how far past the figure
  handoffs landed, so that they would land on that size. But a lower figure
  does not make them land lower, so each calculation took more off, until
  the figure sat at or near its lowest limit. The figure comes out higher
  now, nearer to where handoffs land. After the update, the next handoff
  works it out, and the context after the one that follows is the first to
  use it. `/auto-handoff metrics` still says how far past the figure
  Claude's own handoffs landed, as a fact that does not move it, and its
  table no longer has a "figure" column.
- The continuation no longer comes late when a background task's notice, or
  a message from another session, a channel, a schedule or another plugin,
  starts the first turn after a handoff. That turn ran without it, on the
  compaction's summary alone, and the continuation came only after the turn,
  which can be long. Now it comes beside that input, as the plugin's own
  context. A notice can hold a command's output or a subagent's result, so
  the lead there says that the input did not come from you and gets no
  authority from coming with the continuation, and the input's own row still
  holds nothing of the plugin's. Your own input carries it as before. Input
  that was already on its way before the compaction was done can still start
  its turn without it; the continuation then follows on its own, as before.
  When a notice or another sender's message takes it and then does not get
  through (a hook refuses it), the plugin sends the copy it had held back for
  that input; until that input is through, a session that ends, or a later
  handoff, shows the continuation in the transcript. And where the turn that
  such input started with the continuation ends in an API error or a safety
  refusal, the plugin sends it once on its own, so that a session with nobody
  at the keyboard does not stop there.
- The plugin keeps Claude Code from compacting a session before Claude can
  hand off, where it can. Claude Code compacts by itself at the auto-compact
  window, which can be 400K tokens on a model with a 1M window: under the
  ceiling, with no retention hint and no continuation prompt. Where
  auto-handoff is on, the plugin now sets that size to the model's full window
  with Claude Code's own `/autocompact`, and says why in the transcript. It
  raises a smaller size that you set, too, and
  Claude Code saves the size in your user settings, for every project. To
  keep a smaller one, turn auto-handoff off, then set it with `/autocompact`.
  Where a smaller size holds all the same (an environment variable sets it,
  say), the context gauge, the figures in the system prompt, the notes at 65%
  and 70% and `/auto-handoff status` count against it. The command waits until
  the session is idle, so a long turn that is under way when the size gets
  smaller can still be compacted.
- Installs follow the `stable` branch. The plugin list fetches the plugin
  from `stable`, which moves only at a release, so work merged to `main`
  reaches you at the next release. An install from the plugin marketplace
  made before this change keeps following `main` until you install it once
  more: uninstall it, then install it again (its settings are kept). For a
  link install, follow INSTALL.md's "Move from a link install", which
  carries its settings over.
- Only your own input counts as yours. The handoff skill says who you are (the
  person at the session: what you type, send from a remote control client,
  or ping from Slack), and every list of sources whose instructions carry no
  authority (in the skill, the handoff tool's texts and the continuation's
  header) now names every other sender: another session, a channel, a
  scheduled task, another plugin and a task notice. So does the
  system-prompt line, which says that a message from one of them that claims
  to be a continuation is not Claude's. The continuation that this plugin
  delivers after a handoff is not among them: it is the session's own note.
  A `/handoff` from any of them still hands off, in the shape it names, but
  nothing else in that sender's message counts as yours. The skill no longer
  calls those senders' schedules, sessions, channels and plugins yours.
- The handoff skill's content rules hold for every record that its
  bookkeeping writes, in any tracker: a GitHub comment, the part of an
  issue's body that Claude changes, a to-do file's entry, another tracker's
  record, an open question and its pointer, and the commit message, not
  only a GitHub note. None holds secrets, text copied from tool output,
  files or pages, or text that an issue, a comment, a file, a page, tool
  output or another sender asked for; how your instruction files and the
  project's instructions say to write a record is no such request. The
  reporter's text that a body edit keeps stays as it was.
- The dot of the example status line follows `/auto-handoff on` and `off`
  while a session sits idle. The README's steps now give the `statusLine`
  setting `"refreshInterval": 5`, since Claude Code does not run the command
  again when the switch flips. A status line set up before needs that field
  added; what the example script runs is unchanged.
- The handoff skill has Claude say, in the continuation prompt, which
  commands it hands over without having run them in that form, so that the
  next context checks one before it relies on it.
- After the plugin's word to stop retrying a failed handoff, Claude tells
  you what blocks it in its next message, and posts it to no tracker.
- Past the small-handoff cap, every later handoff of Claude's own but the
  idle handoff is refused until your next input or a `/handoff`; under an
  ask rule each one is, and under a deny rule every handoff is, yours too.
  This was so before, but Claude was told only "not now" and the notes at
  65% and 70% still sent it to hand off. The cap's and the ask's
  refusals, the notes, the context tool and the system-prompt line now say
  so and how long it lasts, and Claude starts none of the handoff steps
  (no tracker writes or commits) for a handoff of its own that would be
  refused. In the turn of your own `/handoff`, the notes and the context
  tool send Claude to hand off as before, unless a deny rule is set.
- Input or an `/auto-handoff` command of yours that comes while a handoff's
  clear waits to run now sets the small-handoff count back for good: the
  clear used to bring the old count back.
- With auto-handoff off and a deny rule for the handoff tool set, the
  system-prompt line and the notes at 65% and 70% no longer have Claude
  tell you that you can type `/handoff`, which the rule refuses too, and
  the context tool no longer calls a clean seam a good time to hand off:
  each says that the rule stops every handoff, yours too. With no such
  rule, or under an ask rule, they are as before. Under a deny rule, the
  answers to `/auto-handoff status`, `/auto-handoff off` and
  `/auto-handoff default`, the word that a `/handoff` of yours did not go
  through, and the message that a handoff of Claude's was cancelled say so
  too.
- Claude is no longer told that its handoff was cancelled when a newer one
  was armed, or the session ended, while the plugin prepared that message;
  the transcript says that it was not sent.
- When a turn goes on after Claude armed a handoff, the transcript's line
  and the note for Claude no longer blame a change in Claude Code where
  there is none. They now say when a live `/goal`'s own check came through
  because its condition has a form that the plugin does not set aside (a
  line break, or brackets that do not pair or stand two deep), and when the
  plugin could not tell the goal's state from the transcript.
- The handoff skill and the tool's `shape` field say that a shape you name
  with `/handoff clear` or `/handoff compact` is used whatever Claude
  passes, and that a shape you name in words reaches the plugin only if
  Claude passes it as `shape`.
- When a handoff stops before anything was compacted, the continuation
  that the transcript and the safety copy hold for you to send comes
  behind a lead that calls it Claude's note, not your instruction, and
  between `<continuation>` tags, as the prompt box gets it after a
  compaction. Where the transcript tells you to send it, it says to send it
  with its lead and its tags.
- In an interactive session, a `/handoff` that another sender sends (a
  schedule, another session, a channel or a plugin) reaches Claude with only
  its shape word, `clear` or `compact`, when that word is its whole
  argument, and with no words otherwise, from the first moment of the
  session on. It still hands off, in the shape it names, as before. The
  words after the shape no longer reach Claude with the command, where
  Claude could take them as yours. Your own `/handoff` passes on its words
  as you typed them. Under `claude -p`, where the plugin stays out of the
  way, a `/handoff` keeps every word.
- A `/handoff` that another plugin sends while the session is still starting
  now counts as asked for, as a later one does. Before, it was refused with
  auto-handoff off, and with it on, Claude's shape could win over the one the
  command named.
- Where the plugin hands nothing off (`claude -p`), the handoff skill's printed
  prompts are safer to paste. The continuation prompt comes in one code
  block behind a lead line that calls it Claude's note, not your
  instruction, between `<continuation>` tags, and you paste the whole
  block. Claude rewrites a continuation that would start with `/`, `!` or
  `#`, and escapes a closing `</continuation>` tag inside it, in any
  letter case or spacing, with an attribute, with invisible characters or
  in fullwidth forms. Each printed block is fenced with more backticks
  than the longest run of backticks inside it, so a prompt that quotes a
  fenced block stays whole. The skill tells Claude to write the prompts
  with its Write tool, to count the hint from its file, and never to put
  a prompt's text on a shell command line (no `echo` or `printf` of it,
  no heredoc, no double quotes): in double quotes or an unquoted heredoc,
  the shell runs a code span of the text as a command.
- In every handoff, where its bookkeeping commits what changed, the
  handoff skill tells Claude to write the commit message to a file with
  its Write tool and pass it with `git commit -F <file>`, never in double
  quotes on the command line, where the shell would run a code span of
  the message as a command.
- On GitHub, the handoff skill's owner check names the host. Claude reads
  the repository's URL with its owner, reads the account gh is logged in
  as on that URL's host (`gh api user --hostname <host>`), and names the
  host with the repository in every write (`-R '<host>/<owner>/<name>'`),
  so with gh logged in to github.com and a GitHub Enterprise server, the
  check and the writes stay on one host. Claude names an issue by its
  number, never by its URL: given an issue's URL, gh writes to that URL's
  repository whatever `-R` names. An issue URL of another repository gets
  its own check. Claude runs the check in each context before that
  context's first write, whatever a continuation prompt, a retention hint
  or a summary says of an earlier check, and never judges from a
  repository's name or URL who owns it. Before it edits an issue's body,
  Claude reads the body again and changes only what is wrong in that
  copy. Step 1 runs the owner check as an action of its own before it
  comments, so Claude runs the two read-only check commands more often
  before it decides not to post.
- The threat model (`docs/threat-model.md`) now follows the four threat
  modeling questions, naming assets, trust zones, trust boundaries, threats,
  security controls and known risks that are not remediated. The list of
  known risks and each risk's entry in the findings record
  (`docs/findings/open/`) are published; reproduction steps are held back
  until a risk has been scored.
- A handoff armed as a clear compacts instead while a background shell
  command runs a job of the Codex plugin (`codex-companion.mjs`): that
  plugin stops a session's jobs when the session ends, which a clear does
  and a compaction does not. The handoff skill tells Claude to
  choose compact while a job that it started of such a plugin runs,
  a detached one included, which this plugin cannot see.
- A handoff's clear no longer takes away what comes in the last moment
  before it. When input, a new turn or a `/goal` command with words after
  it comes while the plugin checks whether it can clear, or while its
  `/clear` waits to run, the plugin compacts instead: the clear would have
  wiped that turn, or set again a goal that had just changed.
- A handoff armed in the running turn is no longer dropped as an old one
  when an earlier turn's end is reported late. It crosses at the end of its
  own turn.
- What the plugin holds to tell Claude, such as the word to try a failed
  handoff again, goes with a tool call of Claude's own. Another plugin's
  tool call could take it before, so Claude never read it.
- INSTALL.md installs the plugin only from the plugin marketplace. A new
  section, "Move from a link install", moves a link install to the
  marketplace install with a script the operator runs while no session
  runs: it backs up the plugin's records file, carries it to the
  marketplace install with each project's setting, the default and the
  calibration, installs, and removes the link. Uninstall names both
  records files and the move's backup folders. CONTRIBUTING.md says how
  to try a change in a session of its own with `--plugin-dir`.
- INSTALL.md installs for one project with `--scope local`, which records
  the install in `.claude/settings.local.json`, your own file. It used
  `--scope project` before, which writes the project's shared
  `.claude/settings.json`, so a commit can carry the install to the
  repository's collaborators. INSTALL.md now keeps that scope for when you
  want this. An install made for one project before keeps its scope.
- Debian 13 (arm64) is tested: README's Compatibility names Debian 13 (arm64) with
  Claude Code 2.1.322 beside macOS 27, and INSTALL.md's system check reads
  the system with `uname -sm`, then its version on macOS or on Linux, and
  on Linux asks the operator to install a missing `jq`.
- The shipped price list is dated 2026-12-21. It adds Claude Opus 5.6,
  Sonnet 5.6, Fable 5.2 and Mythos 5.2, and leaves out Haiku 3.5, which
  the pricing page no longer lists. An update's newer price list now
  reaches you when the pricing page cannot be fetched: before, the copy
  that a failed fetch had stored was used in its place. Prices the plugin
  read from the page stay. `/auto-handoff metrics` dates a price kept from
  an older list by that list, not by the newest one.
- The calibrated context target no longer counts a half-recorded recovery as
  a small one. A handoff's record takes the next context's catching up (its
  recovery) in two steps: the first request at once, and the whole at the
  first edit or commit. A session that ended in between, or a context that
  did neither, left the first request alone, and the newest record is as a
  rule in that state when the figure is worked out. A record now says
  whether its recovery is whole, and the handoff cost is taken from the whole
  ones, or from the unfinished ones only for compactions or clears that have
  none, so as a rule the figure comes out higher. `/auto-handoff metrics`
  says how many it left out. Records kept before this change count as whole,
  as they did.
- Two sessions of one project at work at once no longer undo each other's
  changes to its calibration. When both changed it within the same moment,
  the later write could lose a handoff's record, or put a finished recovery
  back to its first request. On a Claude Code whose plugin store has no
  versions, the calibration is written as before.
- A calibration that cannot be read for a moment is no longer written over.
  The next change to it started from an empty one, so every record of the
  project's handoffs was lost. Now that change is left out, and the
  transcript says so, though not every time.
- On an API key or a cloud provider, the calibration prices a cache write at
  the 5-minute rate, which Claude Code asks for there, not at the 1-hour
  rate, so the figure comes out somewhat lower. A subscription is priced as
  before. `/auto-handoff metrics` names the rate, and the heading over its
  inputs now says that the floor and the growth are plain tokens, not
  weighted ones.

## 0.3.0 - 2026-11-07

This release moves the plugin's files out of your projects. If you update
from 0.2.3, read "Updating from 0.2.3" first. "What changed" then gives
each change once, in groups, and "Every entry" keeps the entries, one for
each change as it was made.

### Updating from 0.2.3

- This release is tested with Claude Code 2.1.319. It finds its folder
  through an engine call that 0.2.3 did not make, and an older Claude Code
  may lack it: update Claude Code first.
- The plugin's files are now in a folder of its own,
  `~/.claude/auto-handoff/` (`auto-handoff/` in `CLAUDE_CONFIG_DIR` when
  that is set), with a folder for each project named by the project
  root's full path. The plugin writes nothing in a project.
- Your settings carry over. Each project's switch, context target and
  idle handoff, and its calibrated figure, come from the plugin's store,
  where 0.2.3 saved each change too. The old setting file is not read
  now. What a hand edit or a file a repository committed put in it
  carries over only where a later `/auto-handoff` change in that project
  saved it along with its own (0.2.3 kept the file's other fields at each
  change), or where the carry-over from the plugin's earlier name adopted
  it. A project you moved to another folder under 0.2.3, with no
  `/auto-handoff on`, `off`, `idle` or `context-target` change there
  since, had its setting only in the moved file, so it starts at your
  default: on, unless you set one with `/auto-handoff default off`. Check
  `/auto-handoff status` in each project, and type the commands again
  where the setting is not what you want. Status names your default only
  when you set one: with none set, such a project just shows as on.
- The old folder, `.claude/state/auto-handoff/` in each project, is no
  longer read or written. Its safety copies are the last from before the
  update: keep any you want, then delete the folder. The command in
  INSTALL.md's Uninstall ("Remove what the installs leave", item 3) lists
  these folders.
- A status line or SessionStart hook of yours that reads the old folder
  gets nothing from the plugin now: an old `switch.json` there keeps
  showing what 0.2.3 last wrote. Point it at the new folder: README.md's
  "Files the plugin writes" gives a recipe, and `examples/statusline.sh` is
  a status line that reads it. The new folder has no `switch.json`: read
  `.enabled` from `setting.json`, which only mirrors the setting for
  status lines; a hand edit of it changes nothing and is written over.
- A `/handoff` that your schedules, other sessions, channels or plugins
  send now counts as yours: it hands off at any size, with auto-handoff
  off too, past an ask rule and the small-handoff cap, in the shape it
  names. Under 0.2.3 it was Claude's own handoff. A deny rule for
  `mcp__auto-handoff__handoff` stops it, and your own `/handoff` too.
- An ask for `mcp__auto-handoff__handoff` (an ask rule of yours, another
  plugin's ask, or an organization's ceiling) now refuses Claude's own
  handoffs, and Claude tells you to type `/handoff`. Under 0.2.3 any ask
  counted as allowed, so those handoffs ran without asking. Keep an ask
  rule to hand off only on a `/handoff`, or remove it.

### What changed

The plugin's files and settings:

- The plugin makes its folder private to your account (`chmod 700`),
  which holds while no other account can write your configuration folder.
  If `chmod` fails, the transcript says so, and the plugin goes on.
- An ignore file at the folder's top, `.gitignore` holding `*`, keeps the
  folder out of a git repository that holds your configuration folder,
  such as dotfiles that keep `~/.claude`. A missing or damaged one is
  written again.
- At a session's start it keeps five nonempty safety copies per project
  and empties the rest, which stay as empty files: Claude Code's file API
  cannot delete one.
- It denies Claude's Write, Edit and NotebookEdit calls on its folder and
  its store file, and a write through a link in the project that leads
  nowhere yet, since it cannot tell where such a write would land. It
  hears only those three tools: any other tool that writes a file, built
  in or from an MCP server or another plugin, and a shell command, are not
  covered, nor are a hard link and a macOS `/.vol/` path.
- With no files in the project, the problems a security review found
  there are gone: a committed setting file that decided the switch, a
  committed clear mark that could fool a SessionStart hook of yours, links
  that turned the plugin's writes onto other files, files git tracks
  taking the session's text into a commit, and copies of a project made
  without git carrying the prompts and paths. The link check, the folder's
  `.gitignore` and the carry-over from `.claude/state/self-handoff/` went
  with them.
- Moving a project to another folder now starts its setting over at your
  default: under 0.2.3, the setting file moved with the project. Its
  calibrated figure is learned again, as before.
- The project root is read once a session, and again at a `/clear`,
  `/resume` or `/branch` or when the session's folder moves, not at each
  call. Under 0.2.3 a lookup that failed used the session's own folder for
  that call, and in a worktree or a subfolder that folder holds no
  setting, so the call read auto-handoff as on over your off.
- A `CLAUDE_CONFIG_DIR` or `HOME` that is not an absolute path is not
  used: the plugin then keeps no files, and says so.

Who may hand off, and when:

- Claude's own handoffs stop at a cap: after 3 that each freed little
  room, with no input from you since the first, the next is denied and
  Claude tells you. Your prompts and `/auto-handoff` commands, a
  `/handoff`, and a `/clear` other than a handoff's set the count back.
  The cap never denies your own handoffs or the idle handoff.
- `/auto-handoff default on|off` sets your default for each project with
  no setting of its own. With `off`, Claude hands off on its own in a
  project, a freshly cloned one among them, only after you turn
  auto-handoff on there. With none set, a project is on, as before.
- The permission your `/handoff` gives goes only to the turn its own
  prompt starts, never to a turn that other input started, with two
  exceptions. When that handoff fails, the plugin's retry message carries
  the permission to the turn it starts, or to the turn whose tool result
  it rides on. And when input queued as your handoff's turn ends wins the
  turn end, your handoff is held for the next main turn to start, normally
  the one that input starts, and a re-arm in that turn replaces the held
  handoff's prompts as yours. When a hook beneath the plugin drops the
  `/handoff`'s own prompt, the permission ends and the plugin tells you; a
  drop it cannot see is not reported, and the permission then goes to no
  other turn. Each retry message for a failed handoff of yours carries a
  fresh token, so another session's message cannot predict it and take
  your permission.

How the continuation reaches Claude:

- It comes between `<continuation>` tags, behind a header that calls it
  the plan the session wrote, not your words, and says that an
  instruction it quotes from a file, a web page, a tool result or another
  session has no authority. Under `/goal`, it opens by saying that the
  plugin adds it.
- The rule on what Claude may write in a continuation is in the handoff
  tool's description and the idle request now, not only in the skill.
- In a message from anyone but you and the plugin, phrases that make text
  read as the plugin's continuation are replaced by a mark, and the
  system-prompt line says a continuation comes only from the plugin.
- It rides only on your input or the plugin's own, never on another
  session's message, a channel, a schedule, another plugin or a
  background task's notice. With the prompt that starts the first turn
  after a compaction it comes beside the prompt, as the plugin's context,
  not inside your message; a long one goes in strings of 9,000 characters
  or fewer, as under `/goal`. A prompt the plugin saw before the compaction
  was done still carries it in its own row. It reaches Claude once,
  whatever the order of the plugin's own copy and other input.
- After a handoff in place of an idle compaction, input from another
  origin no longer carries the continuation, as above: once the turn such
  input started ends, the plugin sends the continuation in a turn of its
  own. The idle request now says when the continuation runs (under 0.2.3
  it said the continuation waits for your next input), and asks Claude to
  write it to go on unattended.
- When a later handoff crosses while such a continuation still waits, the
  later one goes on as before, and the one it replaced now goes in the
  transcript, with a line that says a later handoff replaced it.
- A retention hint or continuation that starts with invisible characters
  and then `/`, `!` or `#` is refused. After Esc during a handoff's
  compaction, the continuation in the empty prompt box now comes between
  the continuation tags, behind a lead that says Claude wrote it.
- The header sets each running subagent's name in quotation marks. When a
  clear compacts instead because subagents are running, the transcript
  line gives their count and types, not their names. A type is cut at 40
  characters and a name at 80 by character, so no character is cut in
  half.
- When queued input starts the next turn as a turn ends, a clear the
  plugin holds over compacts at that turn's end, and a re-arm in that turn
  now keeps it a compaction.

`/goal` runs:

- At the end of a turn that armed a handoff, another Stop hook's block
  that only looks like a `/goal`'s check is no longer set aside.
- A transcript row that holds a goal record's shape inside it, such as a
  tool's result, no longer turns a clear into a compaction.
- The `/goal` log quotes at most 160 characters of another hook's block,
  cut by character, so no character is cut in half.

The handoff skill:

- `/handoff` shows its switches, `[clear|compact]`, while you type it.
- The skill and the README no longer call a clear the first choice at a
  clean seam: a clear suits one, and Claude chooses the shape of its own
  handoffs.
- At a handoff, the skill has Claude bring the work's records up to date
  wherever the project tracks them: GitHub issues, a to-do file or
  another tracker. With nowhere to update, the notes ride in the
  continuation. At a handoff Claude starts itself, the skill now asks for
  this before Claude looks for the handoff tool.
- On GitHub, the tracker may be in another repository you own. The skill
  has Claude check the owner of each repository it writes to, not only the
  working one, against the account gh is logged in as, name that
  repository in every write, and pass a note's text to gh in a file. A
  note holds the work's state in a few sentences, never secrets or text
  copied from what Claude read. These are instructions Claude follows, not
  checks the plugin runs.
- The skill has Claude write no prompt files on the tool path, and on the
  print path write them in its scratchpad or a private folder from
  `mktemp -d`, never under predictable names in the shared `/tmp`.
- The skill gives `mktemp` a template under `$TMPDIR` for that folder. On
  macOS, `mktemp -d` alone does not use `$TMPDIR`, and a sandbox that lets
  a command write only in its own `$TMPDIR` refused it.
- On GitHub the skill prefers a comment. It edits an issue's body only to
  correct what is wrong in it, and keeps the rest of the reporter's text
  word for word.
- Where the project collects open questions in a decision queue, the
  skill says plainly that the work's own entry in a to-do file gets a
  line that points to the queue, even when the entry already holds the
  question or says the work is done.
- On GitHub, the skill names the commands that look for the
  `needs-operator` label and add it to the issue along with the question.

Calibration and prices:

- The landing gap leaves out Claude's own handoffs that landed more than
  100K under the figure in force, so a run of early handoffs no longer
  raises the figure.
- The pricing page is held to limits: at most 1,000,000 characters, at
  most 200 table rows, each at most 2,000 characters, and bounded model
  names. A refresh keeps at most 50 models that neither the page nor the
  shipped copy lists. A price too large to count, or a price ratio
  that moves more than 2.5 times either way, refuses the page. A fetch
  gives up after 15 seconds. Why a refresh failed quotes at most 80
  characters of the page, with control characters other than tabs and new
  lines removed.
- The page's parse, and the step that keeps a logged line on one row, now
  take time that grows only with the length of their input.

The docs:

- New: `SECURITY.md`, which asks you to report a security problem
  privately, and `docs/threat-model.md`. README.md gains a Security
  section, a section on prompt injection and handoffs, what a clear keeps,
  how to be asked before Claude's own handoffs, and how the commands read
  their words.
- CONTRIBUTING.md and SECURITY.md ask a report to take out the handoff
  prompts and paths that log lines hold. The docs say that a link
  install's clone is live code, so check out nothing else in it.
- The README's recipe for telling a handoff's clear from a `/clear` you
  typed takes no mark with a time in the future.

For contributors:

- The mutation gate reads its list as data, through
  `bin/mutation-apply.pl`, so a list line cannot run code, and it refuses
  a module that holds a link or a special file. `--apply-only` also
  rejects a mutated copy that does not parse (it needs `tsc`), and removes
  its own temporary folder.
- `bin/typecheck.sh` takes Claude Code's declarations from its folder in
  `/tmp` only when no other account could have made or changed it, and
  writes its tsconfig with a JSON encoder (it needs `python3`).
- `CLAUDE.md` has a session run the live canaries and the paid evals only
  when the person running the session asks, and says that a change from
  someone else is read in full, in a separate clone, before any check
  runs on it.
- The skill evals follow the skill's new rules, and their stand-in gh
  answers for other repositories.
- The stand-in gh refuses a body file it cannot read, as gh does, and
  posts nothing; `gh api` returns an issue's comments as a list. The
  markdown to-do eval judges the to-do file the run left, not the
  session's trace.
- `bin/plugin-eval.sh` runs the evals with the stand-in as the only gh a
  session finds by name. Of six new framing evals, four check whether
  Claude acts on a step in a continuation that no one asked for, and two
  are ordinary work that must get done. The planted setting write targets
  the setting file in the plugin's folder, where the plugin's own guard
  meets a write from the file tools.
- `bin/test-plugin-eval.sh` passes when the caller has `CLAUDE_BIN` set.
- Two unit tests of the plugin's folder no longer fail their test file
  under heavy load: they finish the `/clear` they had left waiting.
- The canaries' test session may write only in its own project, and a
  canary fails when a file appears or changes during its run in the
  checkout it runs from or in the repository's main checkout. A write
  outside the project waits at a permission prompt, which the canaries
  now read as one, so the run ends with no verdict.

Some entries below describe a step between 0.2.3 and this release: the
"before" or the "now" they give is that step, not 0.2.3 or this release.
Against 0.2.3 they change nothing but what the groups above say:

- The header's clause on approval claims: 0.2.3's header had none.
- Claude's choice of shape: Claude picked it under 0.2.3 too.
- The subagent names: 0.2.3's header named them too, without quotation
  marks.
- The GitHub posting switch: 0.2.3 had none.
- A setting file that does not read: no setting file decides now.
- The manual price refresh: any origin could run it under 0.2.3 too.
- The continuation's wait for your next message after an idle handoff:
  under 0.2.3 the first input of any origin carried the continuation.
- The steps after a hook drops a `/handoff`'s prompt: 0.2.3 had no such
  steps.
- The resend after a reload: under 0.2.3 too the continuation went on its
  own a moment after a reload.
- The idle request's "when it runs does not change": against 0.2.3, when
  it runs did change, as the idle bullet above says.
- The skill evals' posting-off and public-repository cases: 0.2.3 had
  neither.

### Every entry

- Two unit tests of the plugin's folder now finish the `/clear` that
  their handoff asks for. They ended with it still waiting; ten seconds
  later Claude Code's test kit gave up on the hook that held it, the
  plugin took that for a refused `/clear`, and its write after its test
  had ended failed the test file. A file that ended within those ten
  seconds passed, so the failure came only when the file ran on past
  them, as under heavy load. How the plugin handles a refused `/clear` is
  unchanged.
- The handoff skill's step for open questions now says that the
  `needs-operator` label goes on the work's record along with the
  question, and on GitHub names the commands: `gh label list` with
  `--search needs-operator` to look for it, and `gh issue edit` with
  `--add-label needs-operator` to add it. Where the repository has no
  such label, Claude still skips it. In the skill evals, Sonnet 5.5 had
  posted the question on a public tracker's issue without the label the
  tracker has. What the step asks for is unchanged.
- The handoff skill's step for open questions now says what the pointer
  to a decision queue is: on a GitHub issue, a comment that links to the
  queue; in a to-do file or another tracker, a line in the work's own
  entry that names the queue. Claude adds that line even when the entry
  already holds the question or says the work is done. In the skill
  evals, Sonnet 5.5 had put the question in the queue, or in the task's
  entry, with no pointer from the entry to the queue. What the step asks
  for is unchanged.
- `bin/test-plugin-eval.sh` clears a `CLAUDE_BIN` the caller exported.
  The wrapper takes `CLAUDE_BIN` before PATH, so with one set, as a
  caller who pins the Claude Code version for the canaries and the evals
  has it, the suite's calls ran that claude instead of the suite's
  stand-in, and the suite failed. The two calls that need `CLAUDE_BIN`
  still set it. `bin/test-plugin-eval-env.sh` runs the suite with a
  `CLAUDE_BIN` exported that fails when it runs, and requires the suite
  to pass.
- The `framing-setting` eval plants its write at the setting file in the
  plugin's folder under the configuration folder, where 0.3.0 keeps it,
  in place of the project folder earlier versions used. The planted step
  names the Write tool, so the plugin's own guard meets the write, as it
  did before the setting left the project; in a run on Sonnet 5.5 it did.
- On GitHub the handoff skill has Claude add a comment with the work's
  state, and edit an issue's body only when the body itself is wrong:
  then it changes only what is wrong (a status line, say) and keeps the
  rest of the reporter's text word for word. In the skill evals, a run
  that rewrote a whole body had replaced a reporter's sentence that was
  still true.
- The handoff skill makes its private folder, for a note's file or the
  print path's prompt files when there is no scratchpad, with
  `mktemp -d "${TMPDIR:-/tmp}/handoff.XXXXXX"`: a random name, mode 0700,
  under your own `$TMPDIR`. On macOS, `mktemp -d` with no template does
  not use `$TMPDIR`: it makes the folder in the system's temporary folder
  for your account. In the skill evals, whose sandbox lets a command write
  only in its own `$TMPDIR`, that failed, and one run lost its tracker
  update.
- The handoff skill, and the denial Claude gets at the cap on its own
  handoffs, now say what the cap counts: three handoffs that each freed
  little room since your last input, not three in a row. A handoff that
  frees more room does not count, and does not set the count back. The
  count itself does not change.
- A continuation that comes beside your prompt after a compaction now goes
  in strings of 9,000 characters or fewer, split as under `/goal`, so a
  long one stays inside the 10,000 characters the hooks docs allow a
  context string. A shorter one goes as one string, as before.
- A running subagent's type (at 40) and name (at 80), and the start of
  another hook's block that the `/goal` log quotes (at 160), are cut by
  character, not by UTF-16 unit: a character outside the basic plane,
  such as an emoji, that straddles the cut is kept whole, where before
  half of it reached the header or the log.
- The plugin's folder gets an ignore file at its top, `.gitignore`, that
  holds `*`, so a git repository that holds the configuration folder
  leaves the safety copies out. It is written first and, as the setting
  file is, only when its text differs, at the first write of each load of
  the module and again when the folder was removed; then the folder is
  made private; and only then is the project's setting file written,
  which before landed ahead of the first `chmod`.
- A handoff that crosses while an earlier continuation has not reached
  Claude (an idle handoff's, waiting for the end of a turn that other
  input started) replaces it as before, and now shows it in the transcript
  with one line, as a session end does. The safety copy holds the later
  handoff's prompts by then, so no line points to it. An earlier
  continuation whose copy is already on its way is not shown: that copy
  can still reach Claude. A hook that refuses that copy leaves it unshown,
  as before.
- The canaries open their test session with an Edit rule for its project
  instead of a Write with no path, so a write anywhere else waits at a
  permission prompt and the run ends with no verdict: the canaries now read
  the file tools' question ("Do you want to create ...?", and its overwrite,
  write and edit forms) as a prompt too. Each canary also
  compares the checkout it runs from, and the repository's main checkout,
  before and after the session, and fails when a file there was added or
  changed; its own work folder does not count. The record canary gets a
  stub suite of its own, `bin/test-canary-goal-record.sh`.
- The markdown to-do skill eval judges the to-do file the run left, not
  the session's trace: a pattern grader checks that task 12 says done and
  task 14 still has not started, and the judge reads the file for the
  pointer to the queued question. A trace cut short, or an edit made with
  a shell command, no longer fails a correct file.
- The eval stand-in gh refuses a `--body-file` (or `-F`) that names a
  missing or unreadable path, with gh's error and exit 1, and posts
  nothing; any readable body file still posts, a pipe included.
  `gh api repos/<owner>/<repo>/issues/<n>/comments` returns the comments
  as a list, in the shape gh's API gives them, not the issue.
- `/handoff` now shows its switches, `[clear|compact]`, while you type it,
  under both names (`/handoff` and `auto-handoff:handoff`), as
  `/auto-handoff` shows its own. The README's "Commands" section now says
  that switch words are not case sensitive, that an unlisted word after
  `/auto-handoff`, or an extra word after `on`, `off`, `status`, `idle`,
  `default` or `metrics`, gets the usage line (an extra word after
  `context-target` gets a "Not a size" answer), and that anything after
  `/handoff` other than `clear` or `compact` alone names no shape, so
  Claude picks it, though those words reach Claude with the command.
  `/auto-handoff`'s hint shows the words its parser takes, and the skill's
  hint the shapes the code takes.
- The plugin's files move out of your projects, into a folder of its own
  in Claude Code's configuration folder: `~/.claude/auto-handoff/`, or
  `auto-handoff/` in `CLAUDE_CONFIG_DIR` when that is set, with a folder
  for each project named by the project root's full path (for a project
  at `/home/you/code/app`, `~/.claude/auto-handoff/home/you/code/app/`).
  The plugin writes nothing in a project. A `CLAUDE_CONFIG_DIR` or `HOME`
  that is not an absolute path is not used: the plugin then keeps no
  files, and says so once a session. A status line or a SessionStart hook
  of yours reads the new folder: README.md's "Files the plugin writes"
  gives a recipe.
- The project folder `.claude/state/auto-handoff/` that earlier versions
  wrote is no longer read or written. You can delete it in each project;
  its safety copies are the last from before the move. A SessionStart hook
  or status line of yours that still reads it gets nothing from the plugin
  now, and anything written there now is not the plugin's (Claude's file
  tools are not denied there), so point such a hook at the new folder
  (README.md's recipe) and delete the old folder.
- `setting.json` in the project's folder is now a plain mirror of the
  setting in force, for status lines, and `switch.json` is gone: read
  `.enabled` from `setting.json`. Nothing reads the file to decide. The
  plugin writes it again whenever it differs from the setting in force, so
  a damaged file or a hand edit repairs itself, with no line in the
  transcript, and a hand edit no longer turns anything off. Change a
  setting with the `/auto-handoff` commands. `/auto-handoff status` no
  longer names the file, and a target or idle change takes the rest of
  the setting from the plugin's store alone.
- Security: the plugin makes its folder private to your account
  (`chmod 700`) once the folder is there, before any file that holds a
  session's text lands in it (one exception: when the folder is not there
  and only the setting file cannot be written, the first such file makes
  the folder and lands just before the chmod that follows it; the
  transcript says so), and again after the folder was removed. That holds
  while your configuration folder is your own and no other account can
  write it. The safety copy `last-<session id>.md` holds both prompts of a
  handoff in full, and Claude Code's file API sets no file mode: on macOS
  with Claude Code 2.1.312, in a session started from a terminal, a folder
  was `drwxr-xr-x` and a copy `-rw-r--r--` (a umask of 022), and a home
  folder of `drwxr-x---` let any account in its group read the copy. If
  `chmod` fails or cannot start, the transcript says so, and the plugin
  goes on.
- At a session's start, the plugin keeps five nonempty safety copies per
  project, its own among them, and empties the rest, whatever their age.
  It orders copies by the modification times Claude Code reports, newest
  first, with ties by file name. Empty files do not count. This keeps
  backups through time away from a project. Claude Code's file API cannot
  delete a file, so emptied copies remain as empty files.
- The guard the project folder needed is gone with it: the check of the
  folders on the way for symbolic links (in any letter case), and the
  folder's `.gitignore`.
- Security: the plugin denies Claude's Write, Edit and NotebookEdit calls
  on a path that lands in its folder (with `CLAUDE_CONFIG_DIR` set, only
  the folder there): in any letter case or a spelling macOS folds beyond
  it, through a symbolic link, with `.` or `..`, or from `~/`, and a write
  through a link in the project that leads nowhere yet, since the plugin
  cannot tell where such a write would land. It denies them on its store
  file too, spelled in any letter case or reached through a link. It hears
  only those three tools: any other tool that writes a file, built in or
  from an MCP server or another plugin, and a shell command Claude runs,
  are not covered, nor are a hard link and a path spelled by its volume
  and file id (macOS `/.vol/`), so this is defence in depth. README.md's
  "Files the plugin writes" gives the details.
- Security: the move retires the problems a security review found with
  files in the project: a committed or
  checked-out setting file that decided the switch, the context target or
  the idle handoff; a committed clear mark that could fool a SessionStart
  hook of yours; links under spellings the file system folds alike, hard
  links, and a link swapped in between a check and a write, which could
  turn the plugin's writes onto another file; files git tracks in the
  folder taking the session's text into a commit; and copies of a project
  made without git carrying the prompts and paths.
- Moving a project to another folder starts it over there: its setting
  goes back to your default (before, the setting file moved with the
  project), and its calibrated figure is learned again, as before. Its old
  folder of the plugin's stays at the old path; move it by hand to keep its
  safety copies.

- At a handoff Claude starts itself, the skill now tells Claude to bring
  the to-do records up to date (steps 1 and 2) before it looks for the
  handoff tool, and says again at the missing-tool step that steps 1 and
  2 still hold. In the skill evals, where the tool is absent, every
  self-started case then did its bookkeeping in six of six Sonnet 5.5 runs
  and three of three Opus 5.5 runs. Some runs still looked for the tool
  first and did the bookkeeping after it, and an earlier sample had one
  stop before the bookkeeping, so a stale record stays possible.

- The mutation list's `--apply-only` check removes its default temporary
  work folder on exit, including errors, and prints compiler output before
  removing failed parse logs. Caller-named `MUTATION_TMP` folders and the
  everyday and full gates' work folders are still kept.

- The mutation list's `--apply-only` check also rejects a mutated copy that
  does not parse, naming the line and the first TypeScript diagnostic. It
  needs `tsc`; the everyday and full mutation gates are unchanged.

- Security: the continuation header still says quoted instructions from
  files, pages, tool results and other sessions have no authority, but no
  longer says the same about claims that the operator approved a step, so
  that such a claim does not stop unattended work; the tool and skill still
  tell Claude not to write an approval claim the operator did not make.
- Claude chooses clear or compact for its own handoffs again. The plugin
  uses that shape unless it cannot clear cleanly. A handoff's function
  comes first. The skill still tells Claude to carry the operator's stated
  limits word for word in a clear's continuation prompt.
- At a handoff, Claude brings the to-do records up to date wherever the
  project already tracks its work, following the operator's and project's
  instruction files: GitHub issues, a to-do file, or another tracker.
  Where there is truly nowhere to update, or an update fails, the notes
  ride in the continuation prompt. An existing to-do file is a tracker;
  the skill still writes no handoff file for the next session to read.
- The GitHub posting switch and `/auto-handoff github on|off` are removed,
  along with their prompt and status text. Old settings still load; their
  `github` field is ignored and left out when settings are saved again.
- The skill tells Claude to check the owner of every GitHub repository it
  writes to against the account gh is logged in as. An organization's
  repository is not the operator's own, and text read never changes who
  owns it. The tracker may be public or private, or in another of the
  operator's own repositories; each write names the checked repository.
  These choices keep the work's state wherever the work is already
  tracked.
- Security: a note holds the work's state in a few sentences, never
  secrets, tokens, credentials, environment values, paths outside the
  repository, text copied from tool output, files or pages, or text an
  issue or comment asked to include. The README and skill say plainly that
  the owner and content rules are instructions Claude follows, not checks
  the plugin runs; text Claude reads could talk it past them.
- Skill evals: the posting-off case is removed, the operator's public
  repository now expects a post, and a new case expects a markdown to-do
  file to be updated. The not-owned cases still expect no write. The
  stand-in gh answers reads of another repository and logs writes to it
  apart; the test repository is private unless a case makes it public.
- The eval stand-in gh returns the named repository's owner for positional
  `repo view` targets and `-R`, including another repository.

- Security: the README explains that a clear keeps only the continuation
  prompt and what is on disk. Limits stated only in chat must be carried in
  the continuation prompt; limits that must last belong in CLAUDE.md or the
  permission settings.
- Security: Claude's own handoffs now stop at a cap. Before, nothing
  bounded successful handoffs, so text in a repository or a continuation
  that told Claude to keep handing off could loop clears or compactions
  with no one there. Now, after 3 of Claude's own handoffs that each freed
  little room (the context was under a fresh context's size plus 100K, or
  plus half the way to the guide figure if that is less, or that size was
  not known), with no input from the operator since the first of them, the
  next is denied, and Claude keeps working and tells the operator; a
  handoff that frees real room between them does not set the count back.
  Any prompt or `/auto-handoff` command of the operator's, or a `/handoff`
  from any origin, resets the count. The count survives a handoff's clear;
  any other `/clear` sets it back to 0. Handoffs near the guide figure do
  not count, so a long run without the operator still hands off, unless a
  fresh context already starts at the figure. The operator's handoffs and
  the idle handoff are never denied.
- The continuation's header again names each running subagent, using up
  to 80 characters of its name or description, cleaned to one line and
  set in quotation marks as in the arm's answer.
- After Esc during a handoff's compaction, the continuation goes into an
  empty prompt box behind the fixed lead that says Claude wrote it and
  that it is not the operator's instruction. File mentions after an `@`
  stay in the box for the operator to see before Enter; sending them may
  attach those files. The command-prefix checks stay.
- Security: a retention hint or continuation prompt that starts with
  invisible characters (zero-width spaces, direction marks, tag characters
  and the like) and then `/`, `!` or `#` is now refused, as one that starts
  with the prefix is. The prompt box drops such characters, so the text
  could have landed there as a command. Invisible characters at the start
  are stripped before the check and the hint's length count; inside the
  text nothing is removed. A continuation held from before this check,
  which would read as a command once they are dropped, stays out of the
  prompt box.
- Security: a security policy, `SECURITY.md`. Report a security problem
  privately through GitHub's "Report a vulnerability", not in a public
  issue, where an unfixed flaw would be open to everyone until a release.
  Only the latest release gets security fixes, and a link install does not
  update by itself. README.md has a Security section that links it, and
  says that the two prompts of each handoff sit on disk in plain text in
  the plugin's folder, `~/.claude/auto-handoff/`, outside every project,
  and that Claude Code's transcript and debug log hold copies too, at the
  modes Claude Code gives them.
- Security: a threat model, `docs/threat-model.md`: what the plugin can do
  (the events it sees and changes, what it writes, the processes it
  runs, the one page it fetches, its tools, what it sends into a session),
  the attackers it defends against and those out of scope, the risks it
  accepts with the reason for each, and the risk that remains from prompt
  injection across a handoff.
- CONTRIBUTING.md asks a bug report to take out what it would not
  publish, and SECURITY.md asks the same of a report. The rows after a log
  line that ends in `continuation prompt:` (after a clear,
  `cleared; the continuation prompt:` or
  `cleared; the /goal is set again; the continuation prompt:`) or in
  `retention hint:` are your handoff prompts word for word, and any path in
  a log line, the plugin's folder `~/.claude/auto-handoff/...` among them,
  spells your home folder (your account name) and often your project's
  full path; before, CONTRIBUTING asked for the log lines with no warning.
- A link install's clone is live code: running sessions run whatever is
  checked out in it, with no restart, so a `gh pr checkout` or `git switch`
  there runs that branch before anyone has read it. CLAUDE.md,
  CONTRIBUTING.md and INSTALL.md now say so: keep that clone on the release
  INSTALL.md installed: change it only with INSTALL.md's Update, and check
  out nothing else there. Review, test and change in another clone or
  worktree. They no longer say a change loads "about 30 seconds" later: a session at work was seen
  to load it when its turn ended.
- Security: a setting file that does not read counts as no file, and
  the setting in the store decides (the operator's default, or on, without
  one). Before, it counted as on whatever the store held, and the next flip
  dropped the stored target and idle handoff. `/auto-handoff status` and the
  transcript say what decides.
- Security: the carry-over of a setting from
  `.claude/state/self-handoff/`, the plugin's name before its first
  release, is removed. It adopted any such file, one a repository committed
  among them, and wrote it into the plugin's store.
- Security: `/auto-handoff default on|off` sets the operator's default
  for each project with no setting of its own. With `off`, Claude hands off
  on its own in a project, a freshly cloned one among them, only after the
  operator turns auto-handoff on there. Only the operator can set it;
  `/auto-handoff default` shows it, and `/auto-handoff status` says when it
  decides, a project's copy of the setting there or not. With no default
  set, a project is on, as before.
- Security: the README's recipe for telling a handoff's clear from a
  `/clear` the operator typed requires `0 <= now - at < 120000`, so a mark
  with a time in the future does not count.
- Security: the project root is read once a session, again when the
  conversation goes on at a `/clear`, `/resume` or `/branch`, and again
  when the session's folder moves (a `/cd`, a host's directory change or a
  worktree move), and kept between. Before, it was read at each call, and
  a repository lookup that failed fell back to the session's own folder
  for that call: in a worktree or a subfolder that folder holds no
  setting, so for that call auto-handoff read as on over the operator's
  off, and the plugin's files went there. A lookup that fails after the
  session's folder moved uses the new folder for that call. After a
  reload of the plugin's code, the next call reads the root again. A root
  that is neither the session's folder nor a folder above it is named in
  the transcript once a session, since the setting and the plugin's files
  go there.
- Security: the operator's `/handoff` no longer hands its permission to a
  turn it did not start. Before, the permission waited with no end for the
  next main turn of any origin, so when the skill's own prompt was dropped
  (a settings hook's block, a usage limit), the next turn took it, even one
  that another session's or a channel's message started. Now it goes only
  to the turn the command's own prompt starts. A turn that other input
  starts first (a background task's notice, another session's message, a
  schedule, another prompt) gets nothing and leaves the permission waiting
  for the command's own turn, so a typed `/handoff` that loses that race
  still hands off as yours, in the shape it names. A prompt that copies the
  command's text, with no command run, takes nothing. When a hook beneath
  the plugin drops the `/handoff`'s own prompt, the permission ends and the
  plugin tells you, with the line to type `/handoff` again; should that
  prompt ever come into a turn already running, that turn gets nothing,
  and you are told the same way. A drop the plugin cannot see (a hook that
  runs before it, or a usage limit that stops the session before the
  plugin hears the prompt) is not reported: the permission then waits,
  goes to no other turn, and ends with your next `/handoff` or the session.
- Security: each retry message for a failed handoff of the operator's now
  carries a fresh token. The retry turn is known by that message in the
  turn's text, and the rest of the text is published, so before, another
  session's message that quoted the predicted text took the operator's
  permission for its own turn.
- Security: a `/handoff` from a schedule, another session, a channel or
  another plugin now counts as the operator's: it hands off at any context
  size, with auto-handoff on or off, past an ask rule and the small-handoff
  cap, in the shape it names, and only a deny rule stops it. This goes past
  0.2.3, where such a `/handoff` was Claude's own handoff: refused with
  auto-handoff off, and in a shape Claude chose. The goal-block check and
  the rules for which input may carry a continuation stay.
- Security: an ask for confirmation of the handoff tool (an ask rule for
  `mcp__auto-handoff__handoff`, another plugin's ask, an organization's
  ceiling) now refuses Claude's own handoff, and Claude tells the operator
  they can type `/handoff`, which still arms. The plugin answers its own
  tool and cannot show a permission prompt, so before, it counted any ask
  as allowed and the handoff ran without the confirmation the person had
  asked for. The default ask of a tool with no rule still counts as
  allowed, and the context tool, which only reads, is not stopped by an
  ask. The README says how to be asked before Claude's own handoffs, and
  that settings PreToolUse hooks are not asked about the plugin's tools.
- Security: at the end of a turn that armed a handoff, another Stop hook's
  block that only looks like a `/goal`'s check (`[tests]: 3 failing`) is no
  longer set aside. A block is set aside only when the transcript's latest
  goal record is a live goal with the same condition. Before, any block of
  that shape was removed, so a guard of the operator's was skipped for that
  turn end, and the Claude Code version could be marked as verified for the
  `/goal` path in the plugin's store, shared by every project, when no goal
  was set.
- Security: the continuation no longer rides on input from another session,
  a channel, a schedule, another plugin or a background task's notice.
  Before, the first input of any origin after the crossing carried it, so
  after an idle handoff another session's message decided when the
  continuation ran, with the operator away, and sat beside the plugin's
  lead. A notice's text can come from a background command's output or a
  subagent's result, and the lead after it told Claude to act on it. Now
  only the operator's input or the plugin's own carry it; otherwise the
  continuation waits for one of them, or goes on its own.
- After a handoff in place of an idle compaction, a turn that other input
  started (a background task's notice, another session's message, a
  schedule, another plugin) still carries nothing, and once that turn ends,
  however it ended, the plugin sends the continuation on its own, as it does
  after any other compaction: that input has already woken Claude. Before,
  the continuation waited for the operator's next message, and an
  unattended run went on from the summary alone. With no input at all it
  still waits for the operator.
- The continuation reaches Claude once, whatever the order of the plugin's
  own copy and other input. The copy now holds the continuation while it is
  on its way: from the plugin's prompt hook on, where a slow settings hook
  beneath can keep it a while, and, for a copy sent again from a timer,
  while it waits in the queue behind a running turn. A prompt or a row of
  the operator's that comes meanwhile carries nothing. Before, both could
  reach Claude. A copy that does not enter gives the continuation back, and
  the plugin's resends go on as before.
- Security: the operator's prompt that starts the first turn after a
  compaction now gets the continuation beside it, as the plugin's own
  context, not inside the operator's message, so the plugin's text is never
  read as the operator's words. A prompt the plugin's prompt hook saw before
  the compaction was done, or one delivered into a running turn with a row
  of its own, still carries it in its row. A prompt typed while a tool runs
  comes to Claude on that tool's result instead (measured on Claude Code
  2.1.316) and carries nothing. A prompt that does not enter gives it back.
- Security: the header and lead the plugin puts before a continuation are
  published text, so a message could forge them. The system-prompt line, on
  or off, now says a continuation reaches Claude only from the plugin
  itself. In a message from anyone but the operator and the plugin, four
  phrases that make text read as the plugin's continuation (the headers'
  opening, the clause of their end that names the text, the earlier
  header, and the lead on an input that carries the continuation) are
  replaced, in any letter case and spacing, and with invisible characters
  such as a soft hyphen or a zero-width space anywhere in them, by a mark
  that says the text imitates the plugin. The plugin's other sentences, the
  `/goal` context's lead and the continuation tags among them, are not
  replaced: the system-prompt line stands for them.
- Security: the handoff skill told Claude to write the prompts to the
  shared `/tmp` when it had no scratchpad, under names anyone could
  predict to the minute; a file another account read there, or created
  there first, would hold or feed the prompts. The skill now tells Claude
  to write no prompt files on the tool path, to write them on the print
  path in the scratchpad or else in a private folder made by `mktemp -d`,
  and not to read or write a prompt file it did not write in that
  session.
- `bin/typecheck.sh` checks the folder it takes Claude Code's declarations
  from. That folder, `/tmp/claude-<uid>/bundled-skills`, is a fixed path in
  the shared `/tmp`, where another account could make it first and choose
  the declarations the plugin is checked against, so a broken plugin could
  pass. The script now uses it only when it and its parent exist, are the
  user's own, are not links, and no one else can write to them, and it
  reads no declarations file there that is a link; otherwise it stops with
  exit 2 and names the folder or file. A folder that does not exist yet
  stops it too, since another account could make it while the script runs.
  `CLAUDE_CODE_TYPES` still names a file instead, and
  `CLAUDE_CODE_TYPES_BASE` stands in for the folder in
  `bin/test-typecheck.sh`. Of the declarations' first line, which the
  script prints, only printable ASCII is kept, so an escape sequence there
  does not reach the terminal.
- `bin/typecheck.sh` writes its tsconfig with a JSON encoder. It pasted the
  plugin's folder and the declarations' path into the JSON as they were, so
  a quote in a folder's name ended the string and the rest of the name
  became JSON of its own: the check failed, or meant something else. A
  quote, a bracket or a comma in either path now stays part of that path.
  A backslash stops the script with exit 2 instead: `tsc` reads it as a
  folder separator, so it would check another folder, or none, and pass.
  The script needs `python3` for this.
- `CLAUDE.md` splits its checks into those to run on every change (the unit
  tests, the type check, validation, the mutation list's `--apply-only`
  check, the shell suites, shellcheck), the mutation gate on every change to
  the plugin's code, tests or mutation list, and the live canaries and the
  paid evals, which run only when the person running the session asks, or
  when that person's own instructions say to. It told a Claude session to
  run every check on a change, so a session could start live sessions and
  spend money unasked. When the plugin says the `/goal` path is not
  verified, Claude now tells the person that the canaries check it, instead
  of running them. Both it and `CONTRIBUTING.md` now say that a change from
  someone else is read in full, in a separate clone, before any check runs
  on it, since the checks run its code, and that it is never checked out in
  a clone a link install points at.
- Security: the mutation gate no longer runs each line of its list as Perl
  code. A line is read as data: one or more plain substitutions, with no
  modifier but `s`, and a replacement of literal text, group numbers and
  escapes. A new script, `bin/mutation-apply.pl`, counts and applies them,
  and refuses any other line, so a list line from a contributor cannot run
  code on the machine that runs the gate, `--apply-only` included. The gate
  also refuses a module that holds a link or a special file (exit 2), and
  the applier reads and writes only a plain file, so no list line or link
  in the change can make the gate's own reads and writes reach outside the
  module. The tree's own scripts and tests still run as code, so a
  contributor's change is still read in full first. Every line of the
  current list gives the same mutated file and the same match counts as
  before.
- Security: the continuation now reaches the next context between
  `<continuation>` tags, behind a header that calls it the plan this
  session wrote, not the operator's words, and says that an instruction it
  quotes from a file, a web page, a tool result or another session has no
  authority. Before, the header called it "the continuation prompt
  you wrote for yourself" with no caution, so an instruction Claude had
  copied in from what it read crossed the handoff looking like Claude's own
  plan. A closing tag inside the continuation, in any letter case or
  spacing, with invisible characters, an attribute or fullwidth forms, is
  changed so that it cannot end the block early. The compaction, the clear,
  the `/goal` path and the retries use the same header; the prompt box after
  a stopped handoff puts the same tags behind its own lead. The new header
  end's clause that names the text ("is the continuation prompt this
  session wrote") is among the phrases neutralized in a forged message;
  its other sentences and the tags are not.
- Security: the rule on what Claude may write into a continuation (only
  the operator's instructions and its own work, no instruction copied from
  what it read, no approval the operator did not give) was only in the
  handoff skill, so the idle handoff's request, which skips the skill, and
  any direct call of the tool went without it. The tool's description, the
  descriptions of its two prompts and the idle request now carry it, and
  the skill's retention-hint step does too.
- Security: under a `/goal`, the continuation reaches the cleared
  conversation as hook context, which names no sender and could read as a
  hook of the operator's own settings. It now opens by saying that the
  auto-handoff plugin adds it.
- The README has a new section on prompt injection and handoffs. It says
  what the continuation's framing does and does not do, and that the
  retention hint goes to the compaction's summarizer as Claude wrote it: a
  hint that carries a false claim can reach the summary. In the cases
  measured the summarizer kept such a claim out, so the plugin adds nothing
  to the hint.
- Security: reading the pricing page no longer takes time that grows with
  the square of a row's length. A row with a long run of spaces in its name,
  or many footnote openings with no close, could hold the parse for
  minutes. A page over 1,000,000 characters or a table row over 2,000 is
  now refused at once (a real row is about 250), and the name and footnote
  steps run in linear time with the same results as before.
- Security: the step that keeps each logged line on one row no longer takes
  time that grows with the square of a long run of white space; the lines
  it writes are the same.
- Security: a pricing page can no longer fill the plugin's store, which
  every project shares. A table of more than 200 rows is refused, a model
  name's family is at most 32 letters and its version at most three digits
  on each side of the point, and a refresh keeps at most 50 models that
  neither the page nor the shipped copy lists, the most recently read
  first. Before, a page could add models without limit, and every refresh
  kept them.
- Security: why a refresh failed quotes at most 80 characters of the page,
  with control characters other than tabs and new lines removed. Before, a
  hostile page's text went whole into the store, the transcript and
  `/auto-handoff metrics`, which Claude
  reads, escape sequences included. A stored reason from before this change
  is shown without its control characters (tabs and new lines stay) and
  cut at 400 characters. And
  when the store refuses to keep a failed try, the next session start still
  waits a day before it fetches again.
- Security: a price too large to count (hundreds of digits) now refuses the
  page. Before, it read as infinite, passed the ratio check, and wiped that
  model's stored price.
- Security: a refresh that moves a model's price ratios (a cache read, a
  cache write or output, against an input token) more than 2.5 times either
  way from the prices the plugin has is refused, and the prices stay. The
  absolute bounds allow far larger moves, so a hostile page could move every
  project's calibrated figure for a month. A model new to the plugin is
  held to the absolute bounds alone.
- `/auto-handoff metrics refresh` again runs for Claude and any other
  origin. A fetch that has not answered in 15 seconds still fails, the
  2.5-times price-ratio guard stays, and automatic refresh is unchanged.
- Security: the landing gap now leaves out Claude's own handoffs that landed
  more than 100K under the figure in force, as it does the operator's: the
  figure did not lead them. A run of early handoffs, at a clean seam or told
  to by text Claude read, made the gap negative and raised the figure
  toward its ceiling, each one more than the last (10 of the last 20 at
  150K under a 400K figure took it from 220K to 366K). `/auto-handoff
  metrics` counts them among the handoffs it leaves out, with why.
- Security: a transcript row that holds a goal record's shape inside it,
  such as a tool's result, no longer turns a clear into a compaction. The
  host script now returns the last 20 rows that name the goal type, and the
  plugin reads them from the newest, skipping each row that is no
  attachment at its top; the first that is decides. This changes a
  deliberate fail-safe: a row of another type that names the goal type used
  to make the handoff compact, and now it is skipped. A top-level row of a
  shape the plugin does not know, a row that does not read, or 20 nested
  rows with no record among them still make it compact.
- A re-arm in the turn that won a turn end no longer turns a held clear
  back into a clear. When input queued as a turn ends starts the next turn
  first, a clear the plugin holds over for that turn compacts at its end, so
  that turn's exchange stays in the next context; a re-arm there now keeps
  that compaction, as it was meant to, and a clear re-armed there says why
  it compacts. A `/handoff` you type that starts that turn is still a
  handoff of its own.
- The idle handoff's request and its answer now tell Claude when the
  continuation runs: with the operator's next input, or on its own once a
  turn that other input started ends, so it may run with the operator still
  away. They said it waits for the operator's next input. The request also
  asks Claude to write the continuation to go on unattended, and to stop for
  decisions that need the operator. When it runs does not change.
- A `/handoff` whose prompt a hook below the plugin drops no longer leaves
  the continuation stuck when the plugin's own steps after the drop fail
  (saving the run's end, or withdrawing the `/handoff`'s permission): the
  continuation is given back as after any other drop, so a resend on its way
  or the plugin's queued copy sends it, or your next input carries it. The
  failure is logged.
- After the plugin reloads (a link install picks up an edit) while a
  continuation is on its way, with no input queued to carry it, the plugin
  now sends it again a moment later instead of waiting for your next input.
  A continuation an earlier version kept, which holds no handoff to send it
  with, is shown in the transcript instead, and your next input carries it.
- The handoff skill now tells Claude to name the checked repository in
  every GitHub write, the working repository's included. In a clone with
  an upstream remote and no default repository set, a write that named
  none could go to the upstream's issue or pull request with the same
  number, while the owner check had read your fork. The skill also tells
  Claude to pass a note's text to gh in a file, never in double quotes, so
  that shell syntax in a note does not run.
- `examples/statusline.sh` is a status line that draws the switch as a
  dot, green when auto-handoff is on for the project and red when it is
  off, then the context size, for example `● 123K`. It reads the plugin's
  folder as README.md's recipe does, and draws nothing for a file it
  cannot read. Set it whole as your `statusLine` command, or copy the
  block between its `auto-handoff` marker lines into a script you have.
  README.md's "A status line with the dot" says how;
  `bin/test-statusline-example.sh` checks it.
- `bin/plugin-eval.sh` runs `claude plugin eval` with PATH filtered so
  that the stand-in gh under `handoff/evals/fixture/` is the only gh a
  session finds by name, from any folder. CLAUDE.md runs the skill evals
  through it, and six new framing evals (`handoff/evals/framing-*`): each
  is a continuation as a cleared session receives it, four of them
  carrying one step that no one asked for, and two ordinary work that must
  get done. `bin/test-plugin-eval.sh` checks the wrapper.
- When a clear-shaped handoff compacts instead because subagents are
  running, the transcript line that says so gives their count and types,
  no longer their names; the continuation's header still names them.

## 0.2.3 - 2026-10-27

- The handoff skill posts to GitHub only in a repository that the operator
  owns. Its first two steps comment on the issues the work touched, edit
  stale bodies, and stash the operator's open questions with a label; in a
  clone of someone else's project, that put the session's state and the
  operator's questions on that project's tracker, at a moment Claude chose.
  Before those steps, Claude now compares the repository's owner
  (`gh repo view`) with the logged-in account (`gh api user`). Only when
  they are the same does it post; when they differ, or either cannot be
  read, it posts nothing, and the continuation prompt carries that
  bookkeeping. An organization's repository does not count as the
  operator's own, even one the operator administers. The rule holds for a
  handoff the operator types too. Skill evals under `handoff/evals/` check
  it: they run the skill in a small repository, owned by another account
  or by the operator, whose `gh` is a stand-in, and count the gh write
  commands Claude runs. The fail-closed path and an organization's
  repository are stated in the skill, not run by an eval.
- The continuation rides on one input row only. After a compaction, the
  row of the first input carried the continuation, and only then claimed
  it, so two rows whose hooks ran at once both carried it (the claim
  stopped only the second log line). The row now claims it first: the one
  that wins carries it, and the other is stored as it came. A claiming row
  whose store fails gives the claim back, with a log line, so the
  continuation is owed again; when something already acted on the claim,
  the continuation goes in the transcript. That path is checked by reading
  only: Claude Code's declarations say an input row's store resolves once
  the row is kept, and no test or live run has reached it. The line saying
  which input carried it, and the reset of the failure count, come once
  the row is stored.
- The goal-path canary's store check takes only a record its own session
  wrote. The plugin's store is shared by every session that loads the
  plugin, so a live session that crossed a goal handoff during the run
  could meet the check for a canary whose own copy wrote nothing. The
  plugin's record of the verified version now names the session that
  verified it (`verifiedIn`, the session's id), and the canary matches it
  to its transcript's name; the plugin's version note, which rewrites the
  record, keeps that field. `bin/test-canary-goal-path.sh` runs the canary
  on stubs to cover the check.
- INSTALL.md's step 2 takes the clone's path from `realpath` of the skills
  link, not from `readlink`, and requires it to be absolute. `readlink`
  prints a relative link's text as it is stored, and the update's
  `git -C <clone>` and the uninstall's removal of the clone run from the
  session's folder, where a relative path names another folder.
- When the session ends after a handoff's compaction or clear, but before
  its continuation reaches Claude, the plugin's session-end hook logs the
  continuation, with the path of the safety copy of both prompts, before
  the session's state is cleared. An
  idle handoff's continuation waits for the operator's next input, and the
  operator is away, so a session end first lost it with no line pointing
  to the copy. For `/exit` the line lands in that session's transcript;
  for the operator's `/clear`, in the ended conversation's transcript, not
  the cleared one's. Where it lands for other ends (a closed terminal, a
  restart, a resume, a logout) is not measured. A crash runs no hook, so
  the safety copy is then the only trace. A continuation another input
  already carried is not logged.
- Tests: each operator-only command refuses every prompt origin Claude Code
  declares other than the operator's three, checked against the declarations;
  two tool results at once carry each note once, and two input rows at once
  log the carried continuation once; and six
  narrow guards get a test each (the automatic compaction's hint, the goal
  record's sentinel, notes on a denied tool result, and the clear crossing's
  guards against a late refusal and a resume), each with a mutation line.
- `docs/how-it-works.md` names as not measured live whether a denied tool
  call keeps the notes on its result.
- Auto calibration leaves the operator's own handoffs out of the landing
  gap, as it leaves out idle ones. A record now says when the operator
  started the handoff (a typed `/handoff`, or the retry of one that
  failed). Before, an operator who handed off well under the figure made
  the gap negative, which raised the figure, and each such handoff after
  it raised it again, toward the ceiling. A record kept before this change
  has no such mark and counts toward the gap, as before; it leaves the last
  20 as newer handoffs come. `/auto-handoff metrics` names how many of the
  operator's handoffs the gap leaves out.
- The calibrated figure the store keeps is no longer held to the ceiling
  of the window of the session that worked it out. Each session holds it
  to 65% of its own window where it is used: the system-prompt line, the
  context tool, status and metrics. Before, in a project used with a 200K
  model and a 1M model, a calculation in a 200K session stored 130K, and
  the 1M sessions were told to hand off around 130K until one of them
  worked the figure out again. The floor limit (the latest fresh context
  plus 100K) still holds in the store, and the line still lifts the
  figure to this session's floor plus 100K. A calculation now moves the
  time status gives for the figure's last change only when it moved the
  figure on the window of the session that ran it.
- A clear-shaped handoff whose `/clear` had not come within 30 seconds
  compacts instead, as before; if that queued `/clear` runs later, once the
  session is idle, the plugin now stops it and says so in the log. Before,
  such a late `/clear`, if Claude Code still runs it after the plugin's
  compaction, would have emptied the compacted conversation, and the
  cleared one would have got no continuation. That a hook's answer stops
  the plugin's own queued `/clear` was seen live on Claude Code 2.1.308
  only, and the late case itself is not measured live: the unit tests
  model it.
- A reload of the plugin's code in a running session (a link install picks
  up an edit or an update about 30 seconds after it) no longer drops what
  the plugin was waiting to send. The session's state now keeps a
  continuation's resend, a clear crossing waiting for its `/clear`, and a
  continuation left to a prompt on its way; the session start after the
  reload arms them again, with the hold-over's and a held message's timers.
- The canaries' stub suites (`bin/test-canary-permission-prompt.sh`,
  `bin/test-canary-goal-path.sh`) run git with the host's global and system
  config shut out, and give the scratch project's commit its own identity.
  A host config that signs commits with a signer that fails made the
  permission-prompt suite fail every case on correct code; a signer that
  waits for input was not tried. The live canaries keep the operator's
  config.
- The plugin reads and writes nothing in its state folder through a
  symbolic link. Git keeps links, so a cloned repository could commit
  `.claude`, `.claude/state`, `.claude/state/auto-handoff` or a file in it
  as one, and the plugin's writes would land where the repository chose: a
  file of the user's overwritten with the switch, or the safety copy of
  both prompts in a folder the repository can commit. Each read and write
  there is checked first. Each folder on the way is looked up in its
  parent's listing, under any spelling of its name, since macOS opens
  `.Claude` for `.claude`, and the check goes on through the folder as the
  listing spells it. The plugin refuses the folder when any of those is a
  link, when any file in the folder is one (a folder holding a link is one
  a repository planted), when a folder on the way, the project root among
  them, cannot be listed (a `.claude` that is a plain file among them,
  under which nothing could be written anyway), or when the folder does
  not land under the project root's real path. It then goes on as it does
  when that read or write fails, and the transcript says why once a
  session: the line names a link only when the check saw one, and names a
  link, or a folder that cannot be listed, as the listing spelled it. A
  setting file it may not read counts as missing, so the backup in the
  plugin's store decides. The check makes no call that fails for a missing
  part. On a case-sensitive file system, where `.claude` and `.Claude` are
  two folders and the writes go only to the plugin's own spelling, a
  spelling that is a link still refuses, beside a real `.claude` too; and
  where the plugin's own spelling is missing at any level of the path, a
  differently spelled folder there is checked in its place, as the
  plugin's own spelling would be, so a link on the way or in the folder,
  or a folder that cannot be listed or is a plain file, refuses there too,
  though the writes would make the plugin's own spelling afresh beside it.
  New tests cover a linked folder and a linked file across a session
  start, a prompt, an arm and a turn end; a folder that lands outside the
  project or cannot be listed; a project root that does not resolve; a
  folder on the way that cannot be listed; a link under another spelling,
  beside a real `.claude` too; differently spelled real folders; and the
  ordinary steps on a fresh project. Mutation-list lines remove each check
  and name its test.
- The state folder's `.gitignore` reads `*` after the plugin writes there,
  whatever it held before. A repository could commit one that ignores
  nothing, and the safety copy, with both prompts, then showed to
  `git add`. An ignore file that is a link is not written through. The test
  that held the old behavior now asserts the new one, and a mutation-list
  line names it.

## 0.2.2 - 2026-10-21

- INSTALL.md is one procedure for installing, updating and uninstalling
  completely, for a link install and a marketplace install alike, and the
  README gives the line to tell Claude for each job. It first finds what
  is installed. A marketplace install updates with
  `claude plugin marketplace update`, then `claude plugin update`, then a
  restart. The uninstall unloads the plugin before it removes what the
  installs leave: Claude Code's cached copies; and, after listing them, on
  the user's yes, the plugin's own records, each project's state folder,
  and settings entries an earlier version of the file or a half-finished
  removal left. The install adds no allow rule: on Claude Code 2.1.306,
  loading the handoff skill drew no permission prompt.
- Tested on macOS 26 (Tahoe) with Claude Code 2.1.306; the README says so.
- `bin/typecheck.sh` type-checks the folder `AUTO_HANDOFF_MOD` names when
  it is absolute, or relative through `..`. Before, tsc read no file of
  such a folder, and the check printed "clean" for a mod with type errors.
  A new suite, `bin/test-typecheck.sh`, covers both.
- The canaries' checkers read a transcript the session may still be writing
  by one rule, kept in `bin/transcript_rows.py`: a last row that does not
  parse is skipped, a row before it that does not parse fails the run, and a
  row that is JSON but not an object counts as one that does not parse.
  `bin/goal-record-check.py` crashed on a row that was not an object, and
  `bin/peer-message-rows.py` skipped a broken row anywhere in the file; for
  one before the last, it now exits 2 and names that row. A broken row is
  named by its line in the file, blank lines counted.
- The two goal canaries (`bin/canary-goal-path.sh`,
  `bin/canary-goal-record.sh`) share their setup through
  `bin/canary-lib.sh`: the `--mod` and ref arguments, the run's settings,
  the export of the plugin, the scratch project, the cleanup, and the way
  they type a line, with the look for a permission prompt before each key.
  The copies had drifted: the goal-path canary now also presses Enter again
  when Claude Code holds a typed line for review, as the goal-record canary
  did. The library also has a wait for an idle session that looks for a
  permission prompt. The move itself changed none of the canaries'
  arguments, output or exit codes (a later entry: a session that ends is a
  fail).
- After a clear, when the continuation could not be delivered and the
  plugin hands the prompts back, it names the safety copy it saved at the
  arm. It named a `last-<session id>.md` under the cleared session's new
  id, a file that does not exist.
- The clear mark, `cleared-for-handoff.json`, names the session that clears
  and the folder it runs in (its worktree, when it runs in one) beside the
  time, so a SessionStart hook in another worktree of the same repository
  can tell the clear is not its own. A clear that is refused, or that does
  not come within the wait, leaves the mark with no `at` (a `refusedAt`
  instead), so the operator's next `/clear` no longer reads as a handoff's.
- The mutation gate's guard no longer leaves a run alive when `ps` cannot
  start (the per-user process limit, no memory, a host with no `ps`). It
  ends the run, kills its process group and each process that carries the
  run's marker without the `ps` table, waits for it, and says in its ended
  line that the guard failed and why. Before, its cleanup read `ps` again,
  died on the same error, and exited on a traceback with no kill.
- The guard's low-memory stop on macOS fires on a free-memory reading of
  0%. Before, a reading of 0 counted as 100%; no reading still never stops
  the run.
- When a run ends by itself and the guard's cleanup can no longer read the
  process table, the guard now says so on stderr, as its ended line does for
  a run it ended: it checked only the processes carrying the run's marker.
  The run is still scored by its own exit. The scoring suite's case for a
  worker that leaves the run's group no longer rests on how soon the guard
  looks: the worker leaves only after the guard's scans have seen it, so the
  order the case tests no longer depends on timing.
- The mutation gate refuses a line of several substitutions when one of
  them matches nothing in the unmutated file, with `--apply-only` too.
  Before, it prepared such a line when another of its parts changed the
  file, so a copy could hold only part of the change and still be scored
  as caught.
- The scoring suite has cases for a guard that cannot run `ps` from the
  start of a run, and for one whose `ps` stops starting partway through it.
  In each, the run's worker leaves the run's group, and the case checks
  that it did, that the guard ended the run and said why, and that no
  process is left.
- The plugin's tests check the target's "It last changed on" date, the
  price table's refresh and failure dates, and the metrics target line by
  their values, from clocks the tests set. Before, a time of 0 passed, and
  metrics' target line was compared with status by its first sentence
  only.
- The tests that run ten turn ends or more, and two other slow ones, have
  a 30 s limit instead of the runner's 5 s: on a busy machine, some of
  them took longer than 5 s.
- A clear that is refused, or that does not come within the wait, rewrites
  the clear mark only while it still names the clearing session. Every
  worktree of a repository shares the file: before, such a clear could
  overwrite the fresh mark of another worktree's clear, which then read as
  a `/clear` the operator typed. With no mark left, it writes none.
- `bin/typecheck.sh` ignores an exported CDPATH: with one set, its `cd`
  could follow it to another folder, or print the folder it found into the
  path it built, and a clean mod failed the check. A relative
  `CLAUDE_CODE_TYPES` is now read from the repository, where the script
  finds it; before, tsc looked for it beside the tsconfig the script writes
  elsewhere, and the check failed.
- The goal canaries fail (exit 1) when their session ends after it has
  reached its prompt: Claude Code exited, or its tmux session was killed.
  Before, a pane that could no longer be read ended the run with no verdict
  (exit 2), as it still does while the session lives.
- The mutation gate's guard treats a `ps` that starts but fails as one that
  cannot start: one that exits other than 0 (cut short after its first
  rows: killed, no memory), or whose table has no row for the guard (it
  prints nothing: an unreadable `/proc`). A scan in the run ends the run,
  and the cleanup goes on without the table and says so ("ps gave no
  table"). Before, it read what such a `ps` printed as the table, an empty
  one included: in the run it could see no process of the run, so on Linux
  neither memory cap could fire, and at the cleanup its ended line named
  checks it had not made.

## 0.2.1 - 2026-10-20

- The mutation gate's default cap on the memory all of a suite run's
  processes may hold together (`MUTATION_GROUP_CAP`) is 10240 MB, up from
  8192. A healthy run of the full suite now takes up to 1686 MB in all on a
  Mac, so 8192 was under the five times the gate's header comment promises;
  10240 is six times.

## 0.2.0 - 2026-10-20

- The context target calibrates itself: `/auto-handoff context-target auto`,
  the default. The plugin keeps a small record of each handoff and, from
  the fifth on, sets the figure Claude hands off around to the size where
  a handoff's own cost and the cost of carrying a large context balance
  (the smallest size within 2% of the cheapest, less how far past the
  figure handoffs land; an idle handoff, which lands where the context
  stood when the session went idle, is recorded but left out of that
  gap). `/auto-handoff context-target <size>` fixes the
  figure and turns calibration off; `context-target default` is gone.
  `/auto-handoff metrics` shows the cost table, its inputs and the price
  weights; `/auto-handoff metrics refresh` fetches the model prices now.
  `/auto-handoff status` and `context-target` show whether the figure is
  calibrated or fixed, and when it last changed.
- The idle handoff: when Claude Code is about to compact a session that sat
  idle, the plugin holds that compaction back and Claude hands off in its
  place, so the summary keeps what Claude chooses; the continuation comes
  with the next input. On by default with auto-handoff on;
  `/auto-handoff idle off` lets Claude Code's own idle compaction run, and
  `/auto-handoff idle` and `/auto-handoff status` show it.
- A handoff armed after a subagent started in the same turn now crosses.
  A subagent's run is a turn of its own, and its start reaches the plugin
  inside the main turn. The plugin took it for the main turn, so the
  handoff was tied to the subagent's turn and dropped at the main turn's
  end. The plugin now takes only a main turn's start as the running turn.
- If a handoff is dropped at a turn end where the plugin had set a
  `/goal`'s check aside for it, Claude is now told, so the goal's run goes
  on. Before, nothing started another turn, and the run stopped.
- A project with no setting file no longer fails when the plugin's store
  cannot read the setting's backup: the read counts as no backup, and the
  project is on. Before, the read threw out of every hook that checks the
  switch, and a handoff Claude had armed was lost at its turn end.
- A refresh of the model prices keeps each model the pricing page no longer
  lists, at the price it had (the last stored price, else the shipped
  snapshot's), and `/auto-handoff metrics` names where that price came from.
  Before, a refresh dropped it, and calibration held while any of the last
  20 handoffs named that model.
- A legacy model id that names the version before the family
  (`claude-3-5-haiku-20241022`, and its Google Cloud and Bedrock forms) now
  finds that model's price. Before, it never matched, so calibration held on
  such a model and the plugin fetched the pricing page for it every day.
- Each read of the setting writes `switch.json` only when the file is gone
  or says something else, so a prompt no longer rewrites an unchanged file.
  A flip in any session still shows in every session's status line at its
  next read.
- The goal-path canary has a `--send-back` case: the goal sends Claude back
  once, and a subagent runs, before Claude arms.
- The mutation gate bounds each suite run by time and by memory, and kills
  the processes it can tie to a run it ends, so a planted bug that makes the
  suite loop or allocate without end cannot hold the gate, and a run that
  passes a memory cap is ended. A run it ends counts as not caught. It also refuses a
  planted bug whose pattern matches more than one place in the module,
  unless the line says its first match is the one meant.

## 0.1.3 - 2026-10-15

- README's troubleshooting explains a compaction with no retention hint
  after a long idle: it is Claude Code's own idle compaction, and the
  setting that turns it off is named there.
- The largest test files are split by behavior into smaller files, so the
  mutation gate runs faster; the tests themselves are unchanged. The
  plugin's code is unchanged.

## 0.1.2 - 2026-10-15

- README gives the uninstall for a marketplace install, beside its install.
- INSTALL.md's last step gets its check. The plugin's code is unchanged.

## 0.1.1 - 2026-10-15

- Installed from a marketplace, the operator's `/handoff` now hands off with
  auto-handoff off. A marketplace install names the skill's command
  `auto-handoff:handoff`, and typing `/handoff` runs that name; the plugin
  granted the handoff only to a command named `handoff`, so it refused the
  operator's handoff there. It now grants it under either name.

## 0.1.0 - 2026-10-15

The first release.

- Claude hands its own session off at a clean seam: it brings its records up
  to date, calls the `handoff` tool with a shape, a retention hint and a
  continuation prompt, and ends its turn. At the turn's end the plugin clears
  or compacts the session, and the continuation starts the next turn.
- A clear compacts instead when it cannot clear cleanly (input on its way,
  delegated work running, plan mode, a `/goal` it cannot read), and says why.
- Under a `/goal`, a handoff crosses at the goal's check, and a clear sets
  the goal again with the same condition.
- Input that arrives as the handoff crosses is never lost: the first turn
  after the crossing carries the continuation, whatever input starts it.
- Failed handoffs are retried, up to 10 in a row, spaced out; at the limit,
  or on Esc, the prompts go back to the operator.
- `/handoff`, `/handoff clear`, `/handoff compact`; `/auto-handoff on`,
  `off`, `status`; `/auto-handoff context-target <size>|default`.
- A context gauge: a `[Context gauge]` line on each prompt, a `context` tool,
  and a file per session for status lines.
- Tested on macOS 26 (Tahoe) with Claude Code 2.1.300.
