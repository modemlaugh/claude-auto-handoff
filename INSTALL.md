# Install, update or uninstall auto-handoff

This file is a procedure for a Claude Code session to follow. It covers
three jobs: install the plugin, update an install, and uninstall it
completely. Do steps 1 and 2, then the section of the job the operator
asked for, in order. Each step ends with a check. If a check fails, stop
and tell the operator what failed. Do not work around a failed check.

There are two ways the plugin can be installed:

- **A link install** (the default here): a clone of this repository, and a
  link to its `handoff/` folder in `~/.claude/skills/`. Claude Code loads
  the plugin from the link, so a `git pull` in the clone is an update.
- **A marketplace install**: Claude Code's own plugin commands
  (`claude plugin marketplace add`, `claude plugin install`) copy the
  plugin into Claude Code's plugin cache.

Some steps need the operator: signing in to GitHub, typing a slash command,
restarting Claude Code, and saying yes before you delete anything they may
want to keep (the clone, the plugin's records, each project's state). Each
such step says so.

Where a step reads the CHANGELOG, a version is a heading with a version
number, such as `## 0.2.1 - 2026-10-20`. An `Unreleased` heading at the
top, when there is one, is not a version.

## 1. Check the system (every job)

The plugin runs only in an interactive session, with an operator at the
prompt. If you know this session runs under `claude -p` or in an SDK host,
stop now. If you cannot tell, go on: the steps that need the operator stop
without one.

Run:

```
sw_vers -productVersion
claude --version
git --version
jq --version
echo "${CLAUDE_CONFIG_DIR:-unset}"
```

- The plugin is tested on macOS 27 with Claude Code 2.1.319. On another
  system, or on an older Claude Code, tell the operator that the plugin is
  untested there, and ask whether to go on.
- If `jq` is missing: check that Homebrew is there (`command -v brew`). If
  it is, run `brew install jq`, then run `jq --version` again. If Homebrew
  is missing, stop and ask the operator to install `jq`.
- If `claude` is not on the PATH (a session started from an IDE or the
  desktop app may have none), stop and ask the operator to run this
  procedure from a session started in a terminal: the steps below need the
  `claude` command.
- This file assumes Claude Code's configuration folder is `~/.claude`. If
  `CLAUDE_CONFIG_DIR` is set (the last command prints a path, not
  `unset`), stop and ask the operator.

**Check:** each version command prints a version, and `CLAUDE_CONFIG_DIR`
is unset. (On a system other than macOS, `sw_vers` fails: that is the
untested-system case above, where the operator decides, not a failed
check.)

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

If step 2 found an install, do not install again: tell the operator, and
offer the Update section instead.

Use a link install unless the operator asks for a marketplace install.

### Link install

1. **Clone the repository.** Use `~/.local/share/claude-auto-handoff`
   unless the operator names another place. Below, `<clone>` is that path,
   written out in full: an absolute path, with `~` expanded to the home
   folder.

   - If nothing is at `<clone>`, run:
     `git clone https://github.com/modemlaugh/claude-auto-handoff.git <clone>`
   - If `<clone>` is a clone of this repository (`git -C <clone> remote get-url origin`
     names `modemlaugh/claude-auto-handoff`, in its https or ssh form), run
     `git -C <clone> pull --ff-only` instead. If the pull fails, stop and
     give the operator git's error message.
   - If `<clone>` holds anything else, stop and ask the operator.

   While the repository is private, the clone needs GitHub access. If the
   clone fails on authentication, check that the GitHub CLI is there
   (`gh --version`; if it is missing, stop and tell the operator). Then ask
   the operator to sign in to GitHub with `gh auth login` in a terminal of
   their own (it asks questions as it goes), and run
   `gh repo clone modemlaugh/claude-auto-handoff <clone>`.

   **Check:** `<clone>/handoff/.claude-plugin/plugin.json` exists, and its
   `name` is `auto-handoff`.

2. **Link the plugin.** Name the link `handoff`: the plugin is tested
   installed under that name. Run
   `mkdir -p ~/.claude/skills && ln -s <clone>/handoff ~/.claude/skills/handoff`.

   **Check:** `readlink ~/.claude/skills/handoff` prints `<clone>/handoff`,
   with `<clone>` written out in full.

3. Go on with "Load the plugin and check it runs", below.

### Marketplace install

1. **Add the marketplace and install the plugin**, at user scope (every
   project), unless the operator asks for one project only (then add
   `--scope project` to both commands, and run them in that project):

   ```
   claude plugin marketplace add modemlaugh/claude-auto-handoff
   claude plugin install auto-handoff@claude-auto-handoff
   ```

   While the repository is private, the first command needs GitHub access.
   If it fails on authentication, ask the operator to sign in with
   `gh auth login` in a terminal of their own, then try again.

   **Check:** `claude plugin list` lists `auto-handoff@claude-auto-handoff`
   with the scope you chose, and with the newest version in the
   marketplace's copy of the changelog
   (`~/.claude/plugins/marketplaces/claude-auto-handoff/CHANGELOG.md`).

2. Go on with "Load the plugin and check it runs", below. Installed this
   way, the skill's command is named `auto-handoff:handoff`; typing
   `/handoff` runs it.

### Load the plugin and check it runs

1. Ask the operator to type `/reload-plugins`. It loads the plugin in this
   session, so this procedure goes on here. (A new session also loads it;
   if the operator starts one instead, tell them to ask the new session to
   go on with INSTALL.md at "Load the plugin and check it runs", step 2.)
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
  than a handoff's runs.
- By default the plugin calibrates the context size Claude hands off
  around from each project's own handoffs, from the fifth on; until then
  it is 400K tokens (or half the window, if that is smaller).
  `/auto-handoff context-target <size>` fixes it in a project, `auto`
  goes back to calibrating, and `/auto-handoff metrics` shows how the
  calibrated figure comes about.
- The plugin writes nothing in a project. Its files go to its own folder,
  `~/.claude/auto-handoff/` (in `CLAUDE_CONFIG_DIR` when that is set),
  which it makes private to the operator's account, with a folder for each
  project named by the project's full path (see the README). Versions
  before this one wrote `.claude/state/auto-handoff/` in each project: that
  folder is no longer used and can be deleted. A SessionStart hook or status
  line of the operator's that still reads it gets nothing from the plugin
  now, and anything written there now is not the plugin's (Claude's file
  tools are not denied there), so point such a hook at the new folder (the
  README's recipe) and delete the old folder.
- To update or uninstall it later, ask Claude to follow this file's Update
  or Uninstall section.
- For a link install: the clone at `<clone>` is live. Running sessions run
  whatever is checked out there, with no restart, so check out nothing else
  there; use another clone for pull requests. A link install does not
  update by itself: ask Claude to run the Update after a release.

**Check:** the state you told the operator is the status line the check
printed, not a state you assumed.

## Update

Step 2 says which install is there. If it found none, offer the Install
section instead. If it found both, ask the operator which to keep first.

### Update a link install

1. Run `git -C <clone> fetch`. If it fails, stop and give the operator
   git's error message; for an authentication error, ask the operator to run
   `gh auth setup-git` in a terminal of their own, then try again.
2. Read the installed version
   (`jq -r .version <clone>/handoff/.claude-plugin/plugin.json`) and the
   versions newer than it in the fetched changelog
   (`git -C <clone> show @{u}:CHANGELOG.md`). Tell the operator what
   changes. If no version is newer, say so and stop.
3. Run `git -C <clone> pull --ff-only`. If it fails, stop and give the
   operator git's error message.
4. Running sessions load the new version by themselves, with no restart:
   a session at work loads it when its turn ends. The operator can also
   type `/reload-plugins`.

**Check:** the version in `<clone>/handoff/.claude-plugin/plugin.json` is
the newest version in the CHANGELOG, and the check in "Load the plugin and
check it runs" passes.

### Update a marketplace install

1. Read the installed version: the `Version` line under
   `auto-handoff@claude-auto-handoff` in `claude plugin list`.
2. Refresh the marketplace from GitHub:
   `claude plugin marketplace update claude-auto-handoff`. For an
   authentication error, ask the operator to sign in with `gh auth login`
   in a terminal of their own, then try again.
3. Read the versions newer than the installed one in the refreshed
   changelog (`~/.claude/plugins/marketplaces/claude-auto-handoff/CHANGELOG.md`).
   Tell the operator what changes. If no version is newer, say so and stop.
4. Update the plugin:
   `claude plugin update auto-handoff@claude-auto-handoff --scope <scope>`.
   When `<scope>` is `project` or `local`, run it in the project the
   install was made in.
5. Claude Code applies a plugin update at a restart. Ask the operator to
   restart Claude Code (each session that should run the new version), and
   to ask the new session to go on with INSTALL.md at "Load the plugin and
   check it runs", step 2.

**Check:** before the restart, `claude plugin list` shows, under
`auto-handoff@claude-auto-handoff`, the newest version in the refreshed
changelog. After it, in the new session, the check in "Load the plugin
and check it runs" passes.

## Uninstall

This removes everything the plugin and its install put on the machine. It
works in three parts: remove the installs, unload the plugin, then remove
what the installs leave. Before you delete anything the operator may want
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
session to go on with INSTALL.md at "Uninstall", part 3.

### 3. Remove what the installs leave

1. **Claude Code's copies:** the cached plugin and a marketplace's copy,
   which the commands above leave (the second only if the marketplace was
   never removed):

   ```
   for d in ~/.claude/plugins/cache/claude-auto-handoff ~/.claude/plugins/marketplaces/claude-auto-handoff; do
     if [ -e "$d" ]; then rm -r "$d"; fi
   done
   ```

2. **The plugin's own records:** one file for each kind of install, in
   `~/.claude/plugins/store/`: `auto-handoff_skills-dir-<hash>.json` for a
   link install, `auto-handoff_claude-auto-handoff-<hash>.json` for a
   marketplace install (`ls ~/.claude/plugins/store/ |grep '^auto-handoff_'`).
   They hold the calibration's records and figure, the model prices, each
   project's setting, and the operator's default. List them, and delete
   them on the operator's yes (`rm ~/.claude/plugins/store/<file>` for
   each). No command clears the stored prices alone: deleting the file
   resets them to the copy the plugin ships, along with everything else
   it holds.
3. **The plugin's folder, and the folders earlier versions left:** the
   plugin's folder is `auto-handoff/` in Claude Code's configuration folder
   (`ls -d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/auto-handoff"`). It holds a
   folder for each project the plugin ran in, with that project's safety
   copies of its handoff prompts. Show the operator what it holds, and
   delete the whole folder on their yes
   (`rm -r "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/auto-handoff"`), not one
   project's folder in it: a project's folder can hold another project's
   beneath it.

   Versions before this one wrote a `.claude/state/auto-handoff/` folder in
   each project's root instead (for a git worktree, in its main checkout's
   root). Find them from the projects Claude Code knows:

   ```
   jq -r '.projects | keys[]' ~/.claude.json |while IFS= read -r p; do
     [ -d "$p/.claude/state/auto-handoff" ] && echo "$p/.claude/state/auto-handoff"
     c=$(git -C "$p" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) &&
       [ -d "${c%/.git}/.claude/state/auto-handoff" ] && echo "${c%/.git}/.claude/state/auto-handoff"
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
```

then the state-folder search and the settings search from steps 3 and 4
again. The `ls` must find none of the four; every count must be `0`; the
state-folder search must print nothing; and the settings search must print
`0` for each file it names. A registry file that does not exist (`grep`
says "No such file or directory") counts as `0`: a machine that never had
a marketplace install has none. Only what the operator chose to keep may
be left.

Each backup that step 4 made still holds the entries it removed. Name each
one to the operator (`ls <file>.bak.*` for each file you backed up), and
delete it on their yes.

Tell the operator what was removed, and what was kept on their word.
