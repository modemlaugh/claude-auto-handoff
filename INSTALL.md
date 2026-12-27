# Install, update or uninstall auto-handoff

This file is a procedure for a Claude Code session to follow. It covers
four jobs: install the plugin, move a link install to the marketplace
install, update an install, and uninstall it completely. Do steps 1 and 2,
then the section of the job the operator asked for, in order. Each step
ends with a check. If a check fails, stop and tell the operator what
failed. Do not work around a failed check.

There are two ways the plugin can be installed:

- **A marketplace install**: Claude Code's own plugin commands
  (`claude plugin marketplace add`, `claude plugin install`) copy the
  plugin into Claude Code's plugin cache. This is the install this file
  makes.
- **A link install**: a clone of this repository, and a link to its
  `handoff/` folder in `~/.claude/skills/`. Claude Code loads the plugin
  from the link, so a `git pull` in the clone is an update. This file no
  longer makes one, but the operator may still have one: this file moves
  it to the marketplace install, updates it, or uninstalls it.

Some steps need the operator: signing in to GitHub, typing a slash command,
restarting Claude Code, closing every session to run a script in a
terminal of their own, and saying yes before you delete anything they may
want to keep (the clone, the plugin's records, each project's state). Each
such step says so.

Where a step reads the CHANGELOG, a version is a heading with a version
number, such as `## 0.2.1 - 2026-10-20`. An `Unreleased` heading at the
top, when there is one, is not a version.

## 1. Check the system (every job)

The plugin hands off only in an interactive session, with an operator at the
prompt. If you know this session runs under `claude -p` or in an SDK host,
stop now. If you cannot tell, go on: the steps that need the operator stop
without one.

Run:

```
uname -sm
```

Then, on macOS (`uname` prints `Darwin`):

```
sw_vers -productVersion
```

or on Linux (`uname` prints `Linux`):

```
. /etc/os-release && echo "$ID $VERSION_ID"
```

Then:

```
claude --version
git --version
jq --version
curl --version
echo "${CLAUDE_CONFIG_DIR:-unset}"
```

- The plugin is tested on macOS 27 with Claude Code 2.1.319, and on
  Debian 13 on `aarch64` with Claude Code 2.1.322. On any other system, or
  on a Claude Code older than the one tested on that system, tell the
  operator that the plugin is untested there, and ask whether to go on.
- If `jq` is missing on macOS: check that Homebrew is there
  (`command -v brew`). If it is, run `brew install jq`, then run
  `jq --version` again. If Homebrew is missing, stop and ask the operator
  to install `jq`. On Linux or any other system, if `jq` is missing, stop
  and ask the operator to install it.
- A move from a link install ("Run the move", step 2) fetches its script
  with `curl`, and so do the README's status-line steps. If `curl` is
  missing, tell the operator, and ask them to install it before such a
  job; another job goes on without it. The fetch commands have a `gh`
  fallback, which needs a GitHub sign-in if used. The public URLs need no
  sign-in. If a fetch fails, check the URL and the network before using
  the fallback.
- If `claude` is not on the PATH (a session started from an IDE or the
  desktop app may have none), stop and ask the operator to run this
  procedure from a session started in a terminal: the steps below need the
  `claude` command.
- This file assumes Claude Code's configuration folder is `~/.claude`. If
  `CLAUDE_CONFIG_DIR` is set (the last command prints a path, not
  `unset`), stop and ask the operator.

**Check:** `uname -sm` prints the system and its processor, the system's
own command prints its version (`sw_vers` on macOS, the `/etc/os-release`
line on Linux), each other version command prints a version, and
`CLAUDE_CONFIG_DIR` is unset. (On a system other than the two tested ones,
or on Linux without `/etc/os-release`, the system's version may not print:
that is the untested-system case above, where the operator decides, not a
failed check. A missing `jq` or `curl` is not that case: each is handled as
above.)

## 2. Find what is installed (every job)

Run:

```
readlink ~/.claude/skills/handoff
realpath ~/.claude/skills/handoff
claude plugin list
```

- **A link install** is there when `readlink` prints a path that ends in
  `/handoff`. Below, `<clone>` is the path `realpath` prints, without its
  last `/handoff`: the clone. Do not take it from `readlink`: that prints
  the link's text as it is stored, which can be relative (such as
  `../../src/claude-auto-handoff/handoff`), and the later steps run from
  this session's folder, where a relative path names another folder.
  `<clone>` must be an absolute path, starting with `/`: if `realpath`
  fails, or prints a path that does not start with `/` or does not end in
  `/handoff`, stop and ask the operator. If `~/.claude/skills/handoff`
  exists but is not a link, or links to a folder whose
  `.claude-plugin/plugin.json` does not name `auto-handoff`, stop and ask
  the operator.
- **A marketplace install** is there when `claude plugin list` lists
  `auto-handoff@claude-auto-handoff`. Note its `Scope` line (`user`,
  `project` or `local`): below, `<scope>` is that scope.
- **Both** can be there. Then the marketplace install takes the name, and
  Claude Code does not load the link's copy: `claude plugin list` shows the
  link's entry (`handoff@skills-dir`) as not loaded. Tell the operator.
  Unless the job is a complete uninstall, ask which one to keep before you
  go on; the Uninstall section removes the other.

**Check:** you can say which of the four it is: nothing, a link install, a
marketplace install, or both; and for a link install, `<clone>` is an
absolute path. Tell the operator.

## Install

This file installs the plugin the marketplace way. What step 2 found
decides where to start:

- **Nothing:** go on with "Marketplace install", below.
- **A marketplace install, alone or with a link install:** do not install
  again: tell the operator, and offer the Update section instead. With
  both, step 2's "Both" bullet decides which one stays.
- **A link install alone:** look for its records file, which holds each
  project's setting, the operator's default and the calibration:
  `ls ~/.claude/plugins/store/auto-handoff_skills-dir-bfe6d6226dee.json`.
  - If it is there, do not install here: go to "Move from a link install",
    below. It carries those records to the marketplace install.
  - If it is not there, the link install has no records to carry: the
    plugin writes that file only once it has something to keep. Go on
    with "Marketplace install", below. Once its step 1 is done, before
    "Load the plugin and check it runs", do step 2 again: it now finds
    both installs, and its "Both" bullet, with the Uninstall section's
    "Keeping one kind" path, removes the link install. With both there,
    Claude Code loads the marketplace copy, so no session started from then
    on writes the link install's records file. A session that started
    before, on the link copy, still can: if that path finds the file there
    after all, leave it, and tell the operator that it holds records the
    marketplace install lacks, which this procedure does not carry: the
    operator decides whether to keep it or delete it. Then go on with "Load
    the plugin and check it runs".

### Marketplace install

1. **Add the marketplace and install the plugin**, at user scope (every
   project), unless the operator asks for one project only: then add
   `--scope local` to both commands, and run them in that project. That is
   Claude Code's scope "for you, in this repo only": it records the install
   in the project's `.claude/settings.local.json`, the operator's own file.
   Add `--scope project` instead only when the operator asks to install it
   for the repository's collaborators: that writes the project's shared
   `.claude/settings.json`, which a commit carries to each of them. Then:

   ```
   claude plugin marketplace add modemlaugh/claude-auto-handoff
   claude plugin install auto-handoff@claude-auto-handoff
   ```

   **Check:** `claude plugin list` lists `auto-handoff@claude-auto-handoff`
   with the scope you chose, and with the newest version in the release
   changelog. The plugin installs from `stable`, while the marketplace's
   clone can be shallow and fetch only `main`, whose changelog can name a
   version not released yet: read the changelog from `stable`, as
   "Update a marketplace install", step 3, does. Run these in order, and
   stop on either failure with git's error:

   ```
   git -C ~/.claude/plugins/marketplaces/claude-auto-handoff fetch --depth 1 origin stable
   git -C ~/.claude/plugins/marketplaces/claude-auto-handoff show FETCH_HEAD:CHANGELOG.md
   ```

2. Go on with "Load the plugin and check it runs", below. Installed this
   way, the skill's command is named `auto-handoff:handoff`; typing
   `/handoff` runs it.

### Load the plugin and check it runs

1. Ask the operator to type `/reload-plugins`. It loads the plugin in this
   session, so this procedure goes on here. (A new session also loads it;
   if the operator starts one instead, tell them to ask the new session to
   go on with INSTALL.md in https://github.com/modemlaugh/claude-auto-handoff
   at "Load the plugin and check it runs", step 2.)
2. Load the context tool's schema with ToolSearch
   (`select:mcp__auto-handoff__context`), then call it.

**Check:** the context tool answers with the context's size. Then ask the
operator to type `/auto-handoff status` and tell you the line it prints. It
must start "Auto-handoff is ON" or "Auto-handoff is OFF". If the tool is not
listed or the command is unknown, the plugin did not load: tell the
operator, give the output of the steps so far, and offer to undo the
install with the Uninstall section.

### Tell the operator what is set

Tell the operator, in a few lines:

- The status line from the check above. Auto-handoff is on in a project
  until the operator types `/auto-handoff off` there, and `/auto-handoff on`
  turns it back on. With it on, Claude may hand off on its own at a clean
  seam. An operator who wants that only in the projects where they turn it
  on can type `/auto-handoff default off` once: each project with no
  setting of its own then starts with it off, a freshly cloned repository
  among them.
- `/handoff` hands off at once; `/handoff clear` or `/handoff compact`
  names the shape.
- Claude chooses clear or compact for a handoff it starts on its own.
  A clear drops limits stated only in the conversation unless Claude
  carries them in the continuation prompt; limits that must last belong
  in CLAUDE.md or the permission settings.
- A handoff brings the records up to date wherever the project already
  tracks its work, following the operator's and project's instructions:
  GitHub issues, a to-do file, or another tracker. If there is truly nowhere
  to update, or an update fails, the continuation prompt carries the notes.
  For GitHub, the skill tells Claude to check that the operator owns each
  repository it writes to, public or private, including a tracker in another
  of the operator's repositories. The skill tells Claude to put no secrets
  or copied output in a note.
  These rules are instructions to Claude, not checks the plugin runs.
- After 3 of its own handoffs that each freed little room, with no input
  from the operator since the first of them, Claude stops handing off until
  the operator sends something, a `/handoff` arrives, or a `/clear` other
  than a handoff's runs. The handoff of a session left idle (an idle
  handoff) is the exception.
- A session of 200K tokens or more that sits idle for almost an hour hands
  off before its one-hour prompt cache expires, so the next message does not
  send the whole conversation again. Claude is asked in place of Claude
  Code's own idle compaction or, where that does not come (near the plan's
  usage limit), four minutes before the cache expires, until a usage window
  of the plan reaches 99%. The continuation waits for the next input. This
  needs auto-handoff on; `/auto-handoff idle off` turns it off in a project,
  and `"idleCompaction": false` in Claude Code's settings turns it off
  together with Claude Code's own.
- Claude Code compacts a session by itself at the auto-compact window, a
  size that can be far below the model's window. Where auto-handoff is on,
  the plugin raises it to the model's full window with Claude Code's own
  `/autocompact`. Claude Code saves that size in the operator's user
  settings, for every project, and it stays there when the plugin is
  removed. To keep a smaller size, turn auto-handoff off, then set it with
  `/autocompact`.
- By default the plugin calibrates the context size Claude hands off
  around from each project's own handoffs, from the fifth on; until then
  it is 400K tokens (or half the window, if that is smaller).
  `/auto-handoff context-target <size>` fixes it in a project, `auto`
  goes back to calibrating, and `/auto-handoff metrics` shows how the
  calibrated figure comes about.
- The plugin writes nothing in a project. An install for one project is
  Claude Code's own entry in that project's settings: in
  `.claude/settings.local.json` at the local scope, the operator's own, or
  in the shared `.claude/settings.json` at the project scope, which a
  commit carries to the repository's collaborators. The plugin's own
  files go to its folder,
  `~/.claude/auto-handoff/` (in `CLAUDE_CONFIG_DIR` when that is set),
  which it makes private to the operator's account, with a folder for each
  project named by the project's full path (see the README). Versions
  before 0.3.0 wrote `.claude/state/auto-handoff/` in each project: that
  folder is no longer used and can be deleted. A SessionStart hook or status
  line of the operator's that still reads it gets nothing from the plugin
  now, and anything written there now is not the plugin's (Claude's file
  tools are not denied there), so point such a hook at the new folder (the
  README's recipe) and delete the old folder.
- To update or uninstall it later, ask Claude to follow the Update or
  Uninstall section of INSTALL.md in
  https://github.com/modemlaugh/claude-auto-handoff.
- For a link install: the clone at `<clone>` is live. Running sessions run
  whatever is checked out there, with no restart, so check out nothing else
  there; use another clone for pull requests. A link install does not
  update by itself: ask Claude to run the Update of INSTALL.md in
  https://github.com/modemlaugh/claude-auto-handoff after a release.

**Check:** the state you told the operator is the status line the check
printed, not a state you assumed.

## Move from a link install

This moves a link install to the marketplace install, and carries the link
install's records file to it: each project's setting, the operator's
default, the calibration and the stored prices. A script does the move,
which the operator runs in a terminal of their own while no Claude Code
session runs: a running session could write the records while they are
carried. This session cannot close every session and go on, so the
procedure splits there: the operator runs the script, and a new session
goes on at "Check the move".

### Run the move

1. **Check what step 2 found:** a link install and no marketplace install,
   and the link install's records file is there
   (`ls ~/.claude/plugins/store/auto-handoff_skills-dir-bfe6d6226dee.json`
   finds it). If step 2 found anything else, or the file is not there, go
   back to the Install section's opening.
2. **Get the script below as its bytes**, into a new folder in `~/.claude`,
   which only the operator's account can write: a folder in a shared
   temporary folder such as `/tmp` can be emptied, and made again by
   another account with a script of its own, before the operator runs the
   file or runs it again. Never write the script out from the text you
   read: a page reader can change it, and a copy checked against that same
   text proves nothing. Run this: it fetches the public guide, cuts the
   script out of it, and checks the copy's SHA-256. If the raw fetch fails,
   the fallback uses `gh` with a GitHub sign-in:

   ```
   d=$(mktemp -d ~/.claude/auto-handoff-move.XXXXXX) &&
     { curl -fsSL https://raw.githubusercontent.com/modemlaugh/claude-auto-handoff/main/INSTALL.md ||
       gh api -H 'Accept: application/vnd.github.raw+json' repos/modemlaugh/claude-auto-handoff/contents/INSTALL.md; } >"$d/INSTALL.md" &&
     awk '/^## / {s = ($0 == "## Move from a link install")} s && /^```/ {if (c) exit; f = !f; next} f && $0 == "#!/bin/bash" {c = 1} c {print}' "$d/INSTALL.md" >"$d/move.sh" &&
     echo "cdb5a632fb7cc1e535c7b60bfbf465eda5bf8453e82b2bd447f8f2a65d59d807  $d/move.sh" | shasum -a 256 -c
   ```

   Below, `<file>` is the path that `shasum` prints before `OK`, written
   out in full. Show the operator the file, and tell them what it does, in
   order:
   - It refuses, changing nothing, unless `~/.claude/skills/handoff` links
     to a folder whose `.claude-plugin/plugin.json` names `auto-handoff`,
     the link install's records file is there, the SHA-256 rule gives the
     marketplace install's records file the name Uninstall gives it, no
     Claude Code session runs, and `CLAUDE_CONFIG_DIR` is unset.
   - It copies the records files into a new backup folder,
     `~/.claude/plugins/store-backup-<date>-<time>-<01..99>`, and
     writes each project's on/off to `on-off.txt` there.
   - It copies the link install's records file to the marketplace
     install's name, and stops if the two differ.
   - It adds the marketplace and installs the plugin, at user scope.
   - It removes the link and the link install's records file. The clone
     stays.

   It acts as soon as it runs: there is no dry run.

   **Check:** `shasum` printed `<file>: OK`. If a command failed, or
   `shasum` printed `FAILED`, stop and tell the operator: the file is not
   the script below. (When the guide has changed since you read it, its
   script has another digest: read the guide again from its URL, then do
   this step again.)

3. **Ask the operator to run it.** Ask them to close every Claude Code
   session, this one included; to run `bash <file>` in a terminal of their
   own, where `CLAUDE_CONFIG_DIR` is unset (a script, so a stop never
   closes their shell); and, when it ends with `move: done`, to start a
   new Claude Code session and ask it to go on with INSTALL.md in
   https://github.com/modemlaugh/claude-auto-handoff at "Move from a link
   install", "Check the move".

   The script's last lines say what it did and the next step. Exit 2 means
   it refused and moved nothing (where it could not remove a backup folder
   that it had just made, it names that folder); exit 1 means a step after
   the backup failed, and it lists what is left. A run that cannot write its output
   from the start also exits 1: it stops at its first line of output,
   before the backup, and changes nothing.
   Each stop names one next step:
   - **A session runs:** close every session, then run the file again.
   - **`CLAUDE_CONFIG_DIR` is set:** run the file again from a terminal
     where it is unset.
   - **No records file:** the link install has no records to carry. Start
     a session and ask it to follow "Marketplace install" in INSTALL.md in
     https://github.com/modemlaugh/claude-auto-handoff, then step 2 again,
     as the Install section's opening says.
   - **The link does not point at the plugin's folder, or the marketplace
     install's records file has another name:** change nothing, start a
     session and give it the output and INSTALL.md in
     https://github.com/modemlaugh/claude-auto-handoff. A session given that
     output tells the operator what it says, and stops, as step 2 does for
     a link that is not the plugin's.
   - **A records file could not be read, or a carry failed:** the output
     names the file that holds the link install's records, in a line
     `cp -p <file> <records file>`. Before any session starts, run that
     line; then, with every session closed, run the file again. Never put
     back the file in a backup folder that has the marketplace install's
     records file name: it is that records file as it was when the folder
     was made, and in the first folder, the stale one from before the
     move.
   - **The output says no file can be put back:** the link install's
     records file is not a JSON object, nor is any copy of it, so there
     are no records the script can carry; it carried and removed nothing.
     Start a session and give it the output and INSTALL.md in
     https://github.com/modemlaugh/claude-auto-handoff. The session tells
     the operator, and goes on only on the operator's word: to move without
     those records, the operator deletes the link install's records file
     (its copy stays in the backup folder), and the session goes back to
     the Install section's opening.
   - **The link install's records file could not be removed** (the link
     was): a re-run would refuse, as the link is gone. Remove the file by
     hand, as the output says (its copy is in the backup folder), then go
     on with INSTALL.md in https://github.com/modemlaugh/claude-auto-handoff
     at "Check the move".
   - **Both records files changed since the run that carried them** (a
     session that still ran the link copy wrote the link install's, and one
     of the marketplace install wrote its own): the output names both, and
     the script changed neither, as each may hold records the other lacks.
     The operator chooses whose records to keep and, with every session
     closed, copies that file over the other with the `cp -p` line the
     output gives for it (the backup folder holds a copy of each), then runs
     the file again.
   - **Any other stop after the backup:** with every session closed, run
     the file again. A re-run skips what is done: once the marketplace
     install and its records file are there, it skips the carry and keeps
     that file, unless the link install's records file changed since the
     run that carried it (a session that still ran the link copy wrote it,
     the stop at the link's removal): then the re-run carries the link
     store again, or, if the marketplace install's records file changed
     too, stops and names both, as above. Then go on with INSTALL.md in
     https://github.com/modemlaugh/claude-auto-handoff at "Check the move".
     If the output names `gh auth status` as the next check, first check
     the repository URL and network access: this repository is public and
     needs no sign-in. The script can suggest authentication after an
     install fails; signing in does not correct a wrong URL.

The script:

```
#!/bin/bash
# Moves a link install of auto-handoff to the marketplace install, and
# carries the link install's records (each project's setting, the
# operator's default, the calibration) to it. Run it with bash, in a
# terminal of your own, with every Claude Code session closed. It acts at
# once: there is no dry run. Exit 0: done. Exit 2: refused, nothing
# moved. Exit 1: a step after the backup failed; the output says what
# is left. A run that cannot write its output from the start also exits
# 1: it stops at its first line of output, before the backup, and changes
# nothing.

# -e: a failed command stops the run. No pipefail: each read whose failure
# matters goes into a variable first, with its own status tested.
set -eu

PLUGINS="$HOME/.claude/plugins"
STORES="$PLUGINS/store"
LINK="$HOME/.claude/skills/handoff"
MARKET=claude-auto-handoff
PLUGIN="auto-handoff@$MARKET"
SOURCE=modemlaugh/claude-auto-handoff
# the guide, as a session started in any folder finds it: a bare INSTALL.md
# names a file of that folder, and the clone's copy may be an older one.
GUIDE="INSTALL.md in https://github.com/$SOURCE"
# a records file is auto-handoff_<marketplace>-<the first 12 hex
# characters of the SHA-256 of auto-handoff@<marketplace>>.json.
LINK_NAME=auto-handoff_skills-dir-bfe6d6226dee.json
LINK_STORE="$STORES/$LINK_NAME"
MARKET_NAME=auto-handoff_claude-auto-handoff-ef85af157a73.json
MARKET_STORE="$STORES/$MARKET_NAME"
AGAIN="with every Claude Code session closed, run this file again (a re-run skips what is done)"
ASK="change nothing by hand: start a Claude Code session and give it this output and $GUIDE"
RESTORE="before any Claude Code session starts, run the cp -p line above; then, $AGAIN"

BACKUP=""
# carried: 0 no carry started; 2 a carry started and has not compared equal
# (a failed copy can leave the marketplace store empty or part-filled); 1 a
# carry that compared equal.
carried=0
added=0
installed_now=0
install_state="not read yet"

# stop <exit code> <what happened> <the next step>
stop() {
  {
    echo "move: stopped: $2"
    if [ -n "$BACKUP" ]; then
      echo "What is left:"
      echo "  the backup folder $BACKUP"
      if [ -L "$LINK" ]; then echo "  the link $LINK, in place"; else echo "  the link $LINK: removed"; fi
      if [ -e "$LINK_STORE" ]; then echo "  the link store $LINK_STORE, in place"; else echo "  the link store $LINK_STORE: removed"; fi
      case "$carried" in
        1) echo "  this run carried the link store to $MARKET_STORE" ;;
        2) echo "  this run did not finish carrying the link store to $MARKET_STORE: it may be empty or part-filled" ;;
        *) echo "  this run carried nothing" ;;
      esac
      echo "  the plugin $PLUGIN: $install_state"
    else
      echo "Nothing changed."
    fi
    echo "Next: $3."
  } >&2
  exit "$1"
}

# has_line <list> <name>: the list has the exact line "❯ <name>" once its
# leading spaces are dropped. A loose match would take a longer name that
# holds this one.
has_line() {
  printf '%s\n' "$1" | sed 's/^ *//' | grep -qxF -- "❯ $2"
}

# sessions <ps output>: how many processes are Claude Code. comm is a
# process's whole launch path (spaces included) for a session started by
# path, so the name is what follows its last "/": claude, or claude.exe,
# the binary of a Claude Code installed with npm, started by its own path.
sessions() {
  printf '%s\n' "$1" | awk '{n=$0; sub(/.*\//, "", n); if (n == "claude" || n == "claude.exe") c++} END {print c+0}'
}

# is_object <store>: the store is a JSON object. jq reads an empty file
# as no input and exits 0, so each read of a store checks this first.
is_object() {
  jq -e 'type == "object"' "$1" >/dev/null 2>&1
}

# a project's setting counts only when its enabled is a boolean, as the
# plugin reads it. Never jq's //, which reads false as missing.
FLAG='def flag: if type == "object" and (.enabled | type) == "boolean" then (if .enabled then "on" else "off" end) else null end;'

# on_off <store>: the on/off of each project a setting: or calibration:
# key names (its own setting; with none, the operator's default; with
# neither, on), sorted, then the default's line.
on_off() {
  local roots dflt
  is_object "$1" || return 1
  roots=$(jq -r "$FLAG"'
    . as $s
    | (($s["default-setting"] | flag) as $d | if $d == null then "on" else $d end) as $default
    | [keys[] | select(startswith("setting:") or startswith("calibration:"))
       | if startswith("setting:") then ltrimstr("setting:") else ltrimstr("calibration:") end]
    | unique[]
    | . as $r | ($s["setting:" + $r] | flag) as $f
    | "\($r) \(if $f == null then $default else $f end)"' "$1") || return 1
  dflt=$(jq -r "$FLAG"'(.["default-setting"] | flag) as $d | if $d == null then "on" else $d end' "$1") || return 1
  if [ -n "$roots" ]; then printf '%s\n' "$roots" | LC_ALL=C sort; fi
  printf '(default) %s\n' "$dflt"
}

# restore_text <store>: the lines that end a stop that leaves <store> in
# doubt, each after a newline: the file to put back, and a warning. The
# records that belong in the marketplace store are the link store's: the
# live link store while it is in place and reads as a store (it is the
# newest), else the newest backup folder's copy of it that reads as one (a
# folder's .final copy over its first copy). The file with the marketplace
# store's name in a backup folder is that store as it stood when the folder
# was made (in the first folder, the stale one from before the move), so it
# is never the one to put back. When <store> is the link store, its backup
# copy is put back over it.
restore_text() {
  local d f src="" from="" first="" target="$MARKET_STORE"
  for d in "$PLUGINS"/store-backup-*; do
    if [ -d "$d" ]; then
      if [ -z "$first" ]; then first=$d; fi
      for f in "$d/$LINK_NAME" "$d/$LINK_NAME.final"; do
        if [ -f "$f" ] && is_object "$f"; then src=$f; from="the link store's copy in a backup folder"; fi
      done
    fi
  done
  if [ -z "$first" ]; then return 0; fi
  if [ "$1" = "$LINK_STORE" ]; then
    target=$LINK_STORE
  elif [ -f "$LINK_STORE" ] && is_object "$LINK_STORE"; then
    src=$LINK_STORE; from="the link store, still in place"
  fi
  if [ -z "$src" ]; then
    printf '\n  no copy of the link store in a backup folder reads as a JSON object, and the link store does not: no file can be put back'
  else
    if [ "$target" = "$LINK_STORE" ]; then
      printf '\n  %s: put the link store back from it before any session starts:' "$from"
    else
      printf '\n  %s: the records that belong in %s are the link store'"'"'s; put them there before any session starts:' "$from" "$target"
    fi
    printf '\n    cp -p %q %q' "$src" "$target"
  fi
  printf '\n  do not restore the file named %s from a backup folder: it is the marketplace store as it stood when that folder was made' "$MARKET_NAME"
  if [ -f "$first/$MARKET_NAME" ]; then printf ' (in the first folder, %s, the stale store from before the move)' "$first"; fi
}

# put_back <what happened> <store>: stop with exit 1, naming the file to put
# back over <store>; with none to name, the next step is a session.
put_back() {
  local text
  text=$(restore_text "$2")
  case "$text" in
    *"    cp -p "*) stop 1 "$1$text" "$RESTORE" ;;
  esac
  stop 1 "$1$text" "$ASK"
}

# read_failed <store>: a store did not read as a JSON object.
read_failed() {
  put_back "could not read $1 as a JSON object with jq" "$1"
}

# write_on_off <store>: on-off.txt in the backup folder, from the store. With
# no store file, the plugin's rule gives every project on: "(default) on".
write_on_off() {
  local lines="(default) on"
  if [ -e "$1" ]; then lines=$(on_off "$1") || read_failed "$1"; fi
  printf '%s\n' "$lines" >"$BACKUP/on-off.txt" || stop 1 "could not write $BACKUP/on-off.txt" "$AGAIN"
  printf '%s\n' "$lines" | sed 's/^/  /'
}

# counts <store>: how many keys of each kind the store holds.
counts() {
  is_object "$1" || return 1
  jq -r '
    def n(f): [keys[] | select(f)] | length;
    "setting: \(n(startswith("setting:"))), calibration: \(n(startswith("calibration:"))), default-setting: \(n(. == "default-setting")), goal-path: \(n(. == "goal-path")), prices: \(n(. == "prices"))"' "$1"
}

# last_carry: the newest backup folder that holds a carry's sorted copies
# (carry writes link.sorted.json, then marketplace.sorted.json): the stores
# as that carry left them. Empty when no run carried.
last_carry() {
  local d last=""
  for d in "$PLUGINS"/store-backup-*; do
    if [ -f "$d/marketplace.sorted.json" ]; then last=$d; fi
  done
  printf '%s' "$last"
}

# carry <state>: the link store to the marketplace store's path, modes
# kept, then the two compared as jq reads them, each read's status tested
# (two failed reads would compare equal). <state> says what a failure
# leaves: whether the plugin is installed. Every stop once the copy starts
# names the file to put back (put_back): a failed copy can leave the
# marketplace store empty.
carry() {
  local c
  # the link store must read as a store before it replaces the marketplace
  # store: the second carry (step 5) copies a link store written after the
  # backup, which no read has checked.
  is_object "$LINK_STORE" || read_failed "$LINK_STORE"
  carried=2
  cp -p "$LINK_STORE" "$MARKET_STORE" || put_back "could not copy $LINK_STORE to $MARKET_STORE; $1" "$MARKET_STORE"
  is_object "$MARKET_STORE" || put_back "the copy at $MARKET_STORE is not a JSON object; $1" "$MARKET_STORE"
  jq -S . "$LINK_STORE" >"$BACKUP/link.sorted.json" || put_back "could not read $LINK_STORE with jq; $1" "$MARKET_STORE"
  jq -S . "$MARKET_STORE" >"$BACKUP/marketplace.sorted.json" || put_back "could not read $MARKET_STORE with jq; $1" "$MARKET_STORE"
  if ! cmp -s "$BACKUP/link.sorted.json" "$BACKUP/marketplace.sorted.json"; then
    put_back "the copy at $MARKET_STORE differs from the link store; $1" "$MARKET_STORE"
  fi
  carried=1
  echo "  carried $LINK_STORE to $MARKET_STORE; the two compare equal"
  c=$(counts "$LINK_STORE") || read_failed "$LINK_STORE"
  echo "  link store:        $c"
  c=$(counts "$MARKET_STORE") || read_failed "$MARKET_STORE"
  echo "  marketplace store: $c"
}

# install_failed <command> <its output>
install_failed() {
  printf '%s\n' "$2" >&2
  case "$2" in
    *[Aa]uthenticat* | *[Pp]ermission* | *403* | *404*)
      echo "move: the repository may need a GitHub sign-in; the next check: gh auth status" >&2
      stop 1 "$1 failed" "run gh auth status; if it shows no sign-in, run gh auth login; then, $AGAIN" ;;
  esac
  stop 1 "$1 failed (its output is above)" "$AGAIN"
}

echo "move: 1. checks"
if [ ! -L "$LINK" ]; then
  stop 2 "$LINK is not a link" "$ASK"
fi
if [ "$(jq -r .name "$LINK/.claude-plugin/plugin.json" 2>/dev/null)" != auto-handoff ]; then
  stop 2 "the link's target has no .claude-plugin/plugin.json that names auto-handoff" "$ASK"
fi
echo "  ok: $LINK links to a folder whose plugin.json names auto-handoff"
if [ ! -f "$LINK_STORE" ]; then
  stop 2 "there is no $LINK_STORE: the link install has no records to carry" "start a Claude Code session and ask it to follow the \"Marketplace install\" subsection of $GUIDE, then step 2 again, as the Install section's opening says"
fi
echo "  ok: the link store $LINK_STORE exists"
if [ "auto-handoff_$MARKET-$(printf '%s' "$PLUGIN" | shasum -a 256 | cut -c1-12).json" != "$MARKET_NAME" ]; then
  stop 2 "the SHA-256 rule does not give the marketplace store's name $MARKET_NAME" "$ASK"
fi
echo "  ok: the marketplace store's name is $MARKET_NAME"
# a failing ps is a failed check, never a count of 0.
if ! procs=$(ps -axo comm=); then
  stop 2 "ps -axo comm= failed, so the running Claude Code sessions cannot be counted" "close every Claude Code session, check that ps -axo comm= runs in this terminal, then run this file again"
fi
if [ "$(sessions "$procs")" = 0 ]; then
  echo "  ok: no Claude Code session runs"
else
  stop 2 "a Claude Code session runs" "close every Claude Code session, then run this file again"
fi
if [ -n "${CLAUDE_CONFIG_DIR+set}" ]; then
  stop 2 "CLAUDE_CONFIG_DIR is set, and this file works in ~/.claude" "run this file again from a terminal where CLAUDE_CONFIG_DIR is unset"
fi
echo "  ok: CLAUDE_CONFIG_DIR is unset"

echo "move: 2. backup"
stamp=$(date +%Y%m%d-%H%M%S) || stop 2 "date failed" "run this file again"
sequence=1
while :; do
  candidate=$(printf '%s/store-backup-%s-%02d' "$PLUGINS" "$stamp" "$sequence")
  if mkdir -m 700 "$candidate" 2>/dev/null; then
    BACKUP=$candidate
    break
  fi
  if [ ! -e "$candidate" ] && [ ! -L "$candidate" ]; then
    stop 2 "could not make a backup folder in $PLUGINS" "make room in $PLUGINS, then run this file again"
  fi
  sequence=$((sequence + 1))
  if [ "$sequence" -gt 99 ]; then
    stop 2 "could not make a backup folder in $PLUGINS" "make room in $PLUGINS, then run this file again"
  fi
done
if ! cp -p "$LINK_STORE" "$BACKUP/$LINK_NAME" ||
  { [ -e "$MARKET_STORE" ] && ! cp -p "$MARKET_STORE" "$BACKUP/$MARKET_NAME"; }; then
  rm -r "$BACKUP" || stop 2 "a copy into the backup folder failed, and the folder could not be removed" "remove $BACKUP, then run this file again"
  BACKUP=""
  stop 2 "a copy into the backup folder failed (its error is above); the folder is removed" "fix what the error names, then run this file again"
fi
echo "  copied into $BACKUP:"
echo "    $LINK_NAME"
if [ -e "$BACKUP/$MARKET_NAME" ]; then echo "    $MARKET_NAME"; fi
if ! plist=$(claude plugin list 2>&1); then
  printf '%s\n' "$plist" >&2
  stop 1 "claude plugin list failed (its output is above)" "$AGAIN"
fi
if has_line "$plist" "$PLUGIN"; then
  installed=1; install_state="there before this run"
else
  installed=0; install_state="not installed"
fi
# the live store is the one that stays in use. With the plugin installed and
# a store file of its own, that is the marketplace store, kept as it is (an
# earlier run carried, or a session wrote it): the carry is skipped. With
# the plugin installed and no such file, neither holds, so the link store is
# carried as in step 3, and it is the live store here.
skip=0
live="$LINK_STORE"
if [ "$installed" = 1 ] && [ -e "$MARKET_STORE" ]; then skip=1; live="$MARKET_STORE"; fi
# but after an earlier run carried, a session that still ran the link copy
# may have written the link store (the stop at step 5), and then the link
# store holds the newer records. Each store is compared with its copy from
# the newest carry: the link store changed and the marketplace store did
# not, so the link store is carried again (step 1 found no session); both
# changed, and differ, so each may hold records the other lacks, and the run
# stops before it writes anything. Stores that do not read as JSON objects
# are left to the reads below, as before.
if [ "$skip" = 1 ] && is_object "$LINK_STORE" && is_object "$MARKET_STORE"; then
  prev=$(last_carry)
  if [ -n "$prev" ]; then
    now_link=$(jq -S . "$LINK_STORE") || read_failed "$LINK_STORE"
    now_market=$(jq -S . "$MARKET_STORE") || read_failed "$MARKET_STORE"
    if [ "$now_link" != "$(cat "$prev/link.sorted.json")" ] && [ "$now_link" != "$now_market" ]; then
      if [ "$now_market" = "$(cat "$prev/marketplace.sorted.json")" ]; then
        skip=0; live="$LINK_STORE"
      else
        stop 1 "the link store $LINK_STORE and the marketplace store $MARKET_STORE both changed since the carry recorded in $prev, so each may hold records the other lacks, and this file does not merge two stores" "keep one: with every Claude Code session closed, copy the store whose records you keep over the other ($(printf 'cp -p %q %q' "$LINK_STORE" "$MARKET_STORE") keeps the link store's, $(printf 'cp -p %q %q' "$MARKET_STORE" "$LINK_STORE") the marketplace store's; $BACKUP holds a copy of each), then run this file again"
      fi
    fi
  fi
fi
if [ -e "$live" ]; then from="from $live"; else from="with no $live, so every project is on"; fi
echo "  each project's on/off, $from, written to $BACKUP/on-off.txt:"
write_on_off "$live"

echo "move: 3. carry"
if [ "$skip" = 1 ]; then
  echo "  skipped: $PLUGIN is installed already, so its store is kept as it is"
elif [ "$installed" = 1 ]; then
  carry "$PLUGIN was installed before this run, and $MARKET_STORE may not hold the link store's records"
else
  carry "nothing was installed"
fi

echo "move: 4. install"
if ! mlist=$(claude plugin marketplace list 2>&1); then
  printf '%s\n' "$mlist" >&2
  stop 1 "claude plugin marketplace list failed (its output is above)" "$AGAIN"
fi
if has_line "$mlist" "$MARKET"; then
  echo "  the marketplace $MARKET is there already"
else
  if ! out=$(claude plugin marketplace add "$SOURCE" 2>&1); then install_failed "claude plugin marketplace add $SOURCE" "$out"; fi
  printf '%s\n' "$out" | sed 's/^/  /'
  added=1
fi
if ! plist=$(claude plugin list 2>&1); then
  printf '%s\n' "$plist" >&2
  stop 1 "claude plugin list failed (its output is above)" "$AGAIN"
fi
if has_line "$plist" "$PLUGIN"; then
  echo "  $PLUGIN is installed already"
else
  if ! out=$(claude plugin install "$PLUGIN" 2>&1); then install_failed "claude plugin install $PLUGIN" "$out"; fi
  install_state="installed by this run"
  printf '%s\n' "$out" | sed 's/^/  /'
  installed_now=1
fi

echo "move: 5. remove the link"
if ! cmp -s "$LINK_STORE" "$BACKUP/$LINK_NAME"; then
  # something wrote the link store after the backup. If this run carried
  # and still no session runs, nothing has loaded the new copy: carry
  # again. Else a session may have loaded either copy, and this file does
  # not merge two stores.
  if [ "$carried" = 1 ] && procs=$(ps -axo comm=) && [ "$(sessions "$procs")" = 0 ]; then
    echo "  the link store changed after the backup, and no session runs: carrying it again"
    carry "the install is in place, and $MARKET_STORE may not hold the link store's records"
    cp -p "$LINK_STORE" "$BACKUP/$LINK_NAME.final" || stop 1 "could not copy $LINK_STORE to $BACKUP/$LINK_NAME.final" "$AGAIN"
    echo "  the changed link store is copied to $BACKUP/$LINK_NAME.final; on-off.txt is written again from it:"
    write_on_off "$MARKET_STORE"
  else
    # what the re-run does: after a carry (this run's or an earlier one's),
    # it compares each store with that carry's copy (step 2).
    rerun="the re-run skips the carry and keeps $MARKET_STORE as it is"
    if [ -n "$(last_carry)" ]; then rerun="the re-run carries the link store again, or, if $MARKET_STORE changed too, stops and names both"; fi
    stop 1 "the link store changed after the backup, and a session may have loaded either copy, so the link and both stores are left in place" "close every Claude Code session, then run this file again: $rerun"
  fi
fi
rm "$LINK" || stop 1 "could not remove the link $LINK" "$AGAIN"
echo "  removed the link $LINK (the clone it pointed to stays)"
rm "$LINK_STORE" || stop 1 "could not remove the link store $LINK_STORE" "remove $LINK_STORE by hand (its copy is in $BACKUP), then go on with $GUIDE at \"Move from a link install\", \"Check the move\""
echo "  removed the link store $LINK_STORE (its copy is in the backup folder)"

echo "move: done"
echo "  The backup folder is $BACKUP: the records' copies and on-off.txt."
if [ "$carried" = 1 ]; then echo "  This run carried the link store to $MARKET_STORE."; else echo "  This run carried nothing: the marketplace install was there, and its store is kept."; fi
if [ "$added" = 1 ]; then echo "  It added the marketplace $MARKET."; fi
if [ "$installed_now" = 1 ]; then echo "  It installed $PLUGIN."; fi
echo "  It removed the link and the link store."
echo "Next: start a new Claude Code session, and ask it to go on with $GUIDE at \"Move from a link install\", \"Check the move\"."
exit 0
```

### Check the move

This runs in the new session, after the script ended with `move: done`.
Do steps 1 and 2 first: step 2 now finds a marketplace install alone.

1. Run `claude plugin list`. It lists `auto-handoff@claude-auto-handoff`
   with `Status: ✔ enabled`, and no `@skills-dir` entry for auto-handoff:
   neither `auto-handoff@skills-dir` (how a link install alone is listed)
   nor `handoff@skills-dir` (how it is listed beside a marketplace
   install). An entry of another plugin in the skills folder does not
   count.
2. Load the context tool's schema with ToolSearch
   (`select:mcp__auto-handoff__context`), then call it: it answers with
   the context's size. This session's own prompt carries a
   `[Context gauge]` line, which the plugin adds to each prompt (the
   screen may not show it).
3. Find the newest backup folder:
   `find ~/.claude/plugins -maxdepth 1 -name 'store-backup-*' | LC_ALL=C sort | tail -n 1`
   (`find` alone does not sort). `ls -l <folder>` shows the records files
   the script copied, and `on-off.txt`. In `on-off.txt`, find the line
   for this project's root: the main checkout of its repository
   (`git rev-parse --path-format=absolute --git-common-dir`, without its
   last `/.git`), or, outside git, this session's folder. If no line
   names the root, take the `(default)` line. Ask the operator to type
   `/auto-handoff status` and tell you the line it prints: it starts
   "Auto-handoff is ON" where that line ends in `on`, and "Auto-handoff is
   OFF" where it ends in `off`.
4. Ask the operator to turn on auto-update for the `claude-auto-handoff`
   marketplace in `/plugin` (Marketplaces).
5. Last, one real handoff: tell the operator what the checks above found,
   then ask them to type `/handoff compact`. The handoff works when the
   session goes on after the compaction, from the continuation prompt
   Claude wrote.

**Check:** each of the five holds. If one does not, stop and tell the
operator what failed; the backup folder keeps the records files as they
were before the move. When each holds, the folders that "Run the move",
step 2, fetched the script into are no longer needed: delete them
(`find -H ~/.claude -maxdepth 1 -name 'auto-handoff-move.*' -exec rm -r {} +`;
`-H` follows `~/.claude` where it is a link).

## Update

Step 2 says which install is there. If it found none, offer the Install
section instead. If it found both, ask the operator which to keep first.

### Update a link install

1. Check the clone's branch: `git -C <clone> branch --show-current`.
   It must print `stable`. If it prints anything else (including nothing
   for a detached HEAD), stop and offer "Move from a link install",
   "Run the move", followed by "Check the move". Do not switch branches
   in this live clone: running sessions load what is checked out there.
2. Fetch the release: `git -C <clone> fetch origin stable`. If it fails,
   stop and give the operator git's error message; for an authentication
   error, ask the operator to run `gh auth setup-git` in a terminal of
   their own, then try again.
3. Read the installed version
   (`jq -r .version <clone>/handoff/.claude-plugin/plugin.json`) and the
   versions newer than it in the fetched release changelog
   (`git -C <clone> show FETCH_HEAD:CHANGELOG.md`). Tell the operator what
   changes. If no version is newer, say so and stop. If either read fails,
   stop and give the operator the error.
4. Run `git -C <clone> pull --ff-only origin stable`. If it fails, stop
   and give the operator git's error message.
5. Running sessions load the new version by themselves, with no restart:
   a session at work loads it when its turn ends. The operator can also
   type `/reload-plugins`.

**Check:** `git -C <clone> branch --show-current` still prints `stable`,
the version in `<clone>/handoff/.claude-plugin/plugin.json` is the newest
version in the fetched release CHANGELOG, and the check in "Load the
plugin and check it runs" passes.

### Update a marketplace install

1. Read the installed version: the `Version` line under
   `auto-handoff@claude-auto-handoff` in `claude plugin list`. Then read
   its install declarations:

   ```
   jq '.plugins["auto-handoff@claude-auto-handoff"][] | {scope, projectPath, version, entryDeclarations}' ~/.claude/plugins/installed_plugins.json
   ```

   Use the record for `<scope>` and, for `project` or `local`, the project
   the install was made in. If its `entryDeclarations` has `relativeSource`
   (the old value is `./handoff`), note that it needs a one-time reinstall
   in step 4: an update alone keeps following `main`. A current record
   has `sourceIsExternal: true` and no `relativeSource`. If the read fails,
   no record matches, or the declaration has neither form, stop and give
   the operator the output. Step 1 of this guide requires
   `CLAUDE_CONFIG_DIR` to be unset, so this is the configuration folder
   already checked there.
2. Refresh the marketplace from GitHub:
   `claude plugin marketplace update claude-auto-handoff`. For an
   authentication error, ask the operator to sign in with `gh auth login`
   in a terminal of their own, then try again. On any other failure, stop
   and give the operator the error.
3. Read the release changelog from `stable`. The marketplace clone can
   be shallow and fetch only `main`; its working copy's CHANGELOG can
   describe versions an update cannot deliver. Run these in order, and
   stop on either failure with git's error (for authentication, use step
   2's sign-in and try again):

   ```
   git -C ~/.claude/plugins/marketplaces/claude-auto-handoff fetch --depth 1 origin stable
   git -C ~/.claude/plugins/marketplaces/claude-auto-handoff show FETCH_HEAD:CHANGELOG.md
   ```

   Read the versions newer than the installed one in that output. Tell
   the operator what changes. If no version is newer and no reinstall is needed,
   say so and stop. Otherwise go on, even at the same version when step 1
   found the old declaration.
4. Update the plugin. When `<scope>` is `project` or `local`, run every
   command here in the project the install was made in. For a current
   declaration, run:

   ```
   claude plugin update auto-handoff@claude-auto-handoff --scope <scope>
   ```

   For the old `relativeSource` declaration, reinstall once instead, in
   order, stopping if either command fails:

   ```
   claude plugin uninstall auto-handoff@claude-auto-handoff --scope <scope>
   claude plugin install auto-handoff@claude-auto-handoff --scope <scope>
   ```

   Keep the marketplace and the plugin's records; do not run the Uninstall
   section's cleanup. The reinstall preserves the plugin's records file.
   On a command failure, stop and give the operator its error. If the
   install failed after the uninstall succeeded, tell them the plugin is
   now uninstalled, and how to restore it: once the cause of the error is
   fixed, run `claude plugin install auto-handoff@claude-auto-handoff --scope <scope>`
   again, at the same scope and where the commands above ran, then step
   1's `jq` command, and go on with this step's check. At `project`
   scope, also tell them that the uninstall
   removed the plugin's entry from the project's shared
   `.claude/settings.json`, which a commit carries to the repository's
   collaborators, so that file lacks the entry until the install succeeds.

   When both commands succeed, run step 1's `jq` command again.

   **Check:** the matching record has `entryDeclarations.sourceIsExternal`
   set to `true`, with no `relativeSource`. If it still has the old
   declaration, stop and give the operator the output; do not repeat the
   reinstall.
5. Claude Code applies a plugin update at a restart. Ask the operator to
   restart Claude Code (each session that should run the new version), and
   to ask the new session to go on with INSTALL.md in
   https://github.com/modemlaugh/claude-auto-handoff at "Load the plugin
   and check it runs", step 2.

**Check:** before the restart, `claude plugin list` shows, under
`auto-handoff@claude-auto-handoff`, the newest version in the fetched
`stable` changelog. After it, in the new session, the check in "Load the plugin
and check it runs" passes.

## Uninstall

This removes everything the plugin and its install put on the machine, but
for one setting of Claude Code's own: the auto-compact window that the
plugin set with `/autocompact`, which stays in the operator's user settings
(the last part says what to tell them). It works in three parts: remove the
installs, unload the plugin, then remove what the installs leave. Before you
delete anything the operator may want
to keep (the clone, the plugin's records, each project's state), list it
and wait for their yes.

Step 2 says what is installed:

- **Nothing:** the installs may be gone already, with their leftovers still
  there. Go to "Remove what the installs leave".
- **One kind, or both:** remove each one there, unless the operator asked
  to keep one kind. Then go on in order.
- **Keeping one kind** (step 2 found both, and the operator chose one):
  remove only the other kind's install, then delete only that kind's
  records file (part 3, step 2) on the operator's yes, and stop: the kept
  install still uses the state folders, and the final check below is for a
  complete uninstall. The check is then: `claude plugin list` lists only
  the kept kind, and after `/reload-plugins` it loads (`claude plugin list`
  no longer shows it as not loaded).

### 1. Remove the installs

**A link install:**

1. Remove the link: `rm ~/.claude/skills/handoff` (step 2 checked that it
   is a link to `<clone>/handoff`).
2. Ask the operator whether to delete the clone, `<clone>`. Delete it only
   on a yes: `rm -r <clone>`.

**A marketplace install:** uninstall the plugin, then remove the
marketplace. When `<scope>` is `project` or `local`, run them in the
project the install was made in.

```
claude plugin uninstall auto-handoff@claude-auto-handoff --scope <scope>
claude plugin marketplace remove claude-auto-handoff
```

### 2. Unload the plugin

A session that still runs the plugin can write its files again. Ask the
operator to close the other Claude Code sessions, and to type
`/reload-plugins` here, then `/auto-handoff`.

**Check:** the operator says `/auto-handoff` is an unknown command. If it
still answers, ask the operator to restart Claude Code, and to ask the new
session to go on with INSTALL.md in https://github.com/modemlaugh/claude-auto-handoff
at "Uninstall", part 3.

### 3. Remove what the installs leave

1. **Claude Code's copies:** the cached plugin and a marketplace's copy,
   which the commands above leave (the second only if the marketplace was
   never removed):

   ```
   for d in ~/.claude/plugins/cache/claude-auto-handoff ~/.claude/plugins/marketplaces/claude-auto-handoff; do
     if [ -e "$d" ]; then rm -r "$d"; fi
   done
   ```

2. **The plugin's own records:** one file for each way the plugin was
   loaded, in `~/.claude/plugins/store/`:
   `auto-handoff_skills-dir-bfe6d6226dee.json` for a link install,
   `auto-handoff_claude-auto-handoff-ef85af157a73.json` for a marketplace
   install, and `auto-handoff_inline-d5802a153026.json` for a session that
   loaded the plugin with `--plugin-dir` (or `CLAUDE_CODE_PLUGIN_DIRS`,
   which loads a folder the same way)
   (`ls ~/.claude/plugins/store/ |grep '^auto-handoff_'`).
   Each name is `auto-handoff_<marketplace>-`, then the first 12 hex
   characters of the SHA-256 of `auto-handoff@<marketplace>`, then
   `.json`, so it is the same on every machine
   (`printf '%s' auto-handoff@claude-auto-handoff | shasum -a 256 | cut -c1-12`
   prints `ef85af157a73`). A plugin loaded with `--plugin-dir` has the
   marketplace name `inline`. A way of loading that never stored anything
   has no file. They hold the calibration's records and figure, the model prices,
   each project's setting, the operator's default, and the Claude Code
   version on which a handoff under a `/goal` last worked, with the time and
   that session's id, and the version last noted to Claude. A move from a link
   install also left copies of them, in a backup folder for each run of
   its script (`find ~/.claude/plugins -maxdepth 1 -name 'store-backup-*'`),
   and may have left the folders its script was fetched into
   (`find -H ~/.claude -maxdepth 1 -name 'auto-handoff-move.*'`). List the
   files and the folders, and delete them on the operator's yes
   (`rm ~/.claude/plugins/store/<file>` for each file, `rm -r <folder>` for
   each folder). No command clears the stored
   prices alone: deleting the file resets them to the copy the plugin
   ships, along with everything else it holds.
3. **The plugin's folder, and the folders earlier versions left:** the
   plugin's folder is `auto-handoff/` in Claude Code's configuration folder
   (`ls -d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/auto-handoff"`). It holds a
   folder for each project the plugin ran in, with that project's safety
   copies of its handoff prompts. Show the operator what it holds, and
   delete the whole folder on their yes
   (`rm -r "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/auto-handoff"`), not one
   project's folder in it: a project's folder can hold another project's
   beneath it.

   Versions before 0.3.0 wrote a `.claude/state/auto-handoff/` folder in
   each project's root instead (for a git worktree, in its main checkout's
   root). Find them from the projects Claude Code knows. The search prints
   one folder per line, so it passes over a path that is not absolute or
   that holds a line break or another control character (a project's
   name, or the git folder that a copied project's `.git` file names): read
   one line at a time, such a path would list other folders than its own.
   It prints each folder with `printf`, not `echo`: zsh's `echo` reads a
   backslash and an `n` in a path as a line break:

   ```
   jq -r '.projects | keys[] | select(startswith("/") and (test("[[:cntrl:]]") | not))' ~/.claude.json |while IFS= read -r p; do
     [ -d "$p/.claude/state/auto-handoff" ] && printf '%s\n' "$p/.claude/state/auto-handoff"
     c=$(git -C "$p" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) &&
       case "$c" in *[[:cntrl:]]*) false ;; esac &&
       [ -d "${c%/.git}/.claude/state/auto-handoff" ] && printf '%s\n' "${c%/.git}/.claude/state/auto-handoff"
   done |sort -u
   ```

   Show the operator the list, and delete the folders on their yes
   (`rm -r <folder>` for each).
4. **Settings:** allow rules that an earlier version of this file added to
   `~/.claude/settings.json` (`Skill(handoff)`, and `mcp__auto-handoff`,
   which some setups add for the plugin's tools; the plugin needs no allow
   rule), and entries a marketplace install leaves if its removal did not
   finish (`enabledPlugins` naming `auto-handoff@claude-auto-handoff`,
   `extraKnownMarketplaces` naming `claude-auto-handoff`). Look in
   `~/.claude/settings.json`, and for a project or local install in that
   project's `.claude/settings.json` and `.claude/settings.local.json` (run
   this in that project):

   ```
   for f in ~/.claude/settings.json .claude/settings.json .claude/settings.local.json; do
     if [ -f "$f" ]; then echo "$f: $(grep -c 'Skill(handoff)\|mcp__auto-handoff\|auto-handoff@claude-auto-handoff\|"claude-auto-handoff"' "$f")"; fi
   done
   ```

   If you run the search in your home folder, `.claude/settings.json` is
   `~/.claude/settings.json` again: count that file once. For each file
   with a count above 0, show the operator its lines, back the file up,
   and remove those entries on their yes. For the allow rules in
   `~/.claude/settings.json`:

   ```
   f=~/.claude/settings.json
   cp "$f" "$f.bak.$(date +%Y%m%d-%H%M%S)"
   jq '.permissions.allow = ((.permissions.allow // []) - ["Skill(handoff)", "mcp__auto-handoff"])' "$f" >"$f.tmp" && cat "$f.tmp" >"$f" && rm "$f.tmp"
   ```

5. **A status line:** the plugin's files can feed a status line (see the
   README's table of the plugin's files). Ask the operator whether they
   set one up that reads `setting.json` or `context-<session id>.json` (or,
   from an earlier version, `switch.json`); if
   they did, show them the `statusLine` setting
   (`jq '.statusLine' ~/.claude/settings.json`) and change it only as they
   say. If they want the dot (green on, red off), follow the README's
   section "A status line with the dot", which uses
   `examples/statusline.sh`.

**Check:** run

```
ls -d ~/.claude/skills/handoff ~/.claude/plugins/cache/claude-auto-handoff ~/.claude/plugins/marketplaces/claude-auto-handoff "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/auto-handoff"
claude plugin list |grep -c 'auto-handoff\|handoff@skills-dir'
grep -c 'claude-auto-handoff' ~/.claude/plugins/known_marketplaces.json ~/.claude/plugins/installed_plugins.json
ls ~/.claude/plugins/store/ |grep -c '^auto-handoff_'
find ~/.claude/plugins -maxdepth 1 -name 'store-backup-*'
find -H ~/.claude -maxdepth 1 -name 'auto-handoff-move.*'
```

then the state-folder search and the settings search from steps 3 and 4
again. The `ls` must find none of the four; every count must be `0`; the
two `find` commands must print no backup folder and no folder the move's
script was fetched into; the state-folder search must print nothing; and
the settings search must print `0` for each file it names.
A registry file that does not exist (`grep` says "No such file or
directory") counts as `0`: a machine that never had a marketplace install
has none. Only what the operator chose to keep may be left.

Tell the operator that the auto-compact window the plugin set, the size at
which Claude Code compacts by itself, stays saved in their user settings,
and that `/autocompact` sets another.

Each backup that step 4 made still holds the entries it removed. Name each
one to the operator (`ls <file>.bak.*` for each file you backed up), and
delete it on their yes.

Tell the operator what was removed, and what was kept on their word.
