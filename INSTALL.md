# Install auto-handoff

This file is a procedure for a Claude Code session to follow. Do the steps
in order. Each step ends with a check. If a check fails, stop and tell the
operator what failed. Do not work around a failed check.

The plugin goes in a clone of this repository. A link in
`~/.claude/skills/` loads it. Claude Code loads the plugin from that link,
so a `git pull` in the clone is an update.

Some steps need the operator: approving a change to the settings file,
signing in to GitHub, and typing a slash command. Each such step says so.

## 1. Check the system

The plugin runs only in an interactive session, with an operator at the
prompt. If you know this session runs under `claude -p` or in an SDK host,
stop now. If you cannot tell, go on: steps 2, 4 and 5 need the operator,
and stop without one.

Run:

```
sw_vers -productVersion
claude --version
git --version
jq --version
echo "${CLAUDE_CONFIG_DIR:-unset}"
```

- The plugin is tested on macOS 26 with Claude Code 2.1.300. On another
  system, or on an older Claude Code, tell the operator that the plugin is
  untested there, and ask whether to go on.
- If `jq` is missing: check that Homebrew is there (`command -v brew`). If
  it is, run `brew install jq`, then run `jq --version` again. If Homebrew
  is missing, stop and ask the operator to install `jq`.

- If `claude` is not on the PATH (a session started from an IDE or the
  desktop app may have none), ask the operator for the Claude Code version
  that `/status` shows, and use that.
- This file assumes Claude Code's configuration folder is `~/.claude`. If
  `CLAUDE_CONFIG_DIR` is set (the last command prints a path, not
  `unset`), stop and ask the operator.

**Check:** each version command prints a version (or the operator gave
Claude Code's), and `CLAUDE_CONFIG_DIR` is unset.

## 2. Clone the repository

Use `~/.local/share/claude-auto-handoff` unless the operator names another
place. Below, `<clone>` is that path, written out in full: an absolute path,
with `~` expanded to the home folder.

- If nothing is at `<clone>`, run:
  `git clone https://github.com/modemlaugh/claude-auto-handoff.git <clone>`
- If `<clone>` is a clone of this repository (`git -C <clone> remote get-url origin`
  names `modemlaugh/claude-auto-handoff`, in its https or ssh form), run
  `git -C <clone> pull --ff-only` instead. If the pull fails, stop and
  give the operator git's error message.
- If `<clone>` holds anything else, stop and ask the operator.

While the repository is private, the clone needs GitHub access. If the
clone fails on authentication, check that the GitHub CLI is there
(`gh --version`; if it is missing, stop and tell the operator). Then ask the
operator to sign in to GitHub with `gh auth login` in a terminal of their
own (it asks questions as it goes), and run
`gh repo clone modemlaugh/claude-auto-handoff <clone>`.

**Check:** `<clone>/handoff/.claude-plugin/plugin.json` exists, and its
`name` is `auto-handoff`.

## 3. Link the plugin

Name the link `handoff`: the plugin is tested installed under that name.

```
ls -la ~/.claude/skills/handoff
```

- If nothing is there, run:
  `mkdir -p ~/.claude/skills && ln -s <clone>/handoff ~/.claude/skills/handoff`
- If it is a link to `<clone>/handoff`, go on.
- If anything else is there, stop and ask the operator. Do not replace it.

**Check:** `readlink ~/.claude/skills/handoff` prints `<clone>/handoff`,
with `<clone>` written out in full.

## 4. Allow the handoff skill (the operator approves this step)

The allow rule `Skill(handoff)` lets Claude load the handoff skill without
a permission prompt, so a handoff never waits on one while the operator is
away. (The plugin's own tools need no rule: the plugin answers them itself,
and obeys only a rule that denies them.) Tell the operator what the command
adds and why, and wait for their explicit yes before you run it.

Back up the settings file first, then add the rule if it is missing. The
command keeps every other rule, and writes through the file, so a settings
file that is a link stays a link.

```
f=~/.claude/settings.json
[ -f "$f" ] || echo '{}' >"$f"
cp "$f" "$f.bak.$(date +%Y%m%d-%H%M%S)"
jq '.permissions.allow = ((.permissions.allow // []) + (["Skill(handoff)"] - (.permissions.allow // [])))' "$f" >"$f.tmp" && cat "$f.tmp" >"$f" && rm "$f.tmp"
```

**Check:** `jq '.permissions.allow' ~/.claude/settings.json` lists
`Skill(handoff)`, and the file is valid JSON.

## 5. Load the plugin and check it runs

1. Ask the operator to type `/reload-plugins`. It loads the plugin in this
   session, so this procedure goes on here. (A new session also loads it;
   if the operator starts one instead, tell them to ask the new session to
   go on with INSTALL.md at step 5.2.)
2. Load the context tool's schema with ToolSearch
   (`select:mcp__auto-handoff__context`), then call it.

**Check:** the context tool answers with the context's size. Then ask the
operator to type `/auto-handoff status` and tell you the line it prints. It
must start "Auto-handoff is ON" or "Auto-handoff is OFF". If the tool is not
listed or the command is unknown, the plugin did not load: tell the
operator, give the output of steps 1 to 4, and offer to undo steps 3 and 4
with the Uninstall section.

## 6. Tell the operator what is set

Tell the operator, in a few lines:

- The status line from step 5. Auto-handoff is on in a project until
  someone types `/auto-handoff off` there, and `/auto-handoff on` turns it
  back on. With it on, Claude may hand off on its own at a clean seam.
- `/handoff` hands off at once; `/handoff clear` or `/handoff compact`
  names the shape.
- By default the plugin calibrates the context size Claude hands off
  around from each project's own handoffs, from the fifth on; until then
  it is 400K tokens (or half the window, if that is smaller).
  `/auto-handoff context-target <size>` fixes it in a project, `auto`
  goes back to calibrating, and `/auto-handoff metrics` shows how the
  calibrated figure comes about.
- The plugin writes its state under `.claude/state/auto-handoff/` in each
  project; that folder holds its own `.gitignore`, so git ignores it.

**Check:** the state you told the operator is the status line step 5
printed, not a state you assumed.

## Update

`<clone>` is the folder the link points at: `readlink ~/.claude/skills/handoff`
prints `<clone>/handoff`. If it prints nothing, the plugin is not installed by
this file: stop and ask the operator.

1. Run `git -C <clone> fetch`. If it fails, stop and give the operator
   git's error message; for an authentication error, ask the operator to run
   `gh auth setup-git` in a terminal of their own, then try again.
   Then read the installed version
   (`jq -r .version <clone>/handoff/.claude-plugin/plugin.json`) and the
   entries newer than it in the fetched changelog
   (`git -C <clone> show @{u}:CHANGELOG.md`). Tell the operator what
   changes.
2. Run `git -C <clone> pull --ff-only`. If it fails, stop and give the
   operator git's error message.
3. Running sessions load the new version by themselves, about 30 seconds
   after the pull (seen on macOS), or when the operator types
   `/reload-plugins`.

**Check:** the version in `plugin.json` is the newest one in the
CHANGELOG, and step 5's check passes.

## Uninstall

`<clone>` is `~/.local/share/claude-auto-handoff`, written out in full,
unless the operator chose another place at install: ask the operator if you
do not know.

1. Check the link: `readlink ~/.claude/skills/handoff` must print
   `<clone>/handoff`. If it is not a link to `<clone>/handoff`, stop and ask
   the operator.
2. Remove the link: `rm ~/.claude/skills/handoff`.
3. Remove the allow rule, after a backup (the operator approves this, as in
   step 4). The command also removes `mcp__auto-handoff`, a rule some
   setups add for the plugin's tools:
   ```
   f=~/.claude/settings.json
   cp "$f" "$f.bak.$(date +%Y%m%d-%H%M%S)"
   jq '.permissions.allow = ((.permissions.allow // []) - ["Skill(handoff)", "mcp__auto-handoff"])' "$f" >"$f.tmp" && cat "$f.tmp" >"$f" && rm "$f.tmp"
   ```
4. Ask the operator before you delete the clone, or any project's
   `.claude/state/auto-handoff/` folder.

**Check:** `ls ~/.claude/skills/handoff` reports no such file. Then ask the
operator to type `/reload-plugins` and then `/auto-handoff`: the command
must be unknown.
