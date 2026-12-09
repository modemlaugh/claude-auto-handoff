# Security policy

## Reporting a vulnerability

Report a security problem privately, not in a public issue: use GitHub's
"Report a vulnerability" button on this repository's Security tab. Give the
plugin's version (`handoff/.claude-plugin/plugin.json`), your Claude Code
version (`claude --version`), your system, and the steps that show the
problem. If the Security tab shows no such button, open an issue that asks
for a private contact, with no details of the problem.

Do not paste continuation prompts, retention hints, transcripts or file
paths you do not want made public. The plugin's log lines (drawn dim in
the transcript, like a system notice, and in Claude Code's debug log the
lines the plugin's hooks wrote) can hold your handoff prompts and your
project's full path. The rows after a line that ends in `continuation prompt:` (after a
clear, `cleared; the continuation prompt:` or
`cleared; the /goal is set again; the continuation prompt:`) or in
`retention hint:` are your own prompts, word for word. Any path in a log
line, the plugin's folder `~/.claude/auto-handoff/...` among them, spells
your home folder (your account name) and often your project's full path.
Replace those with `<prompt removed>` and `<path>`, or describe them.

## Supported versions

Only the latest release gets security fixes. Older tags stay in the
history but are not maintained: update with the Update section of
[INSTALL.md](INSTALL.md).

A link install does not update by itself: run the Update after each
release. A marketplace install updates when you refresh the marketplace,
update the plugin and restart Claude Code.

## Scope

In scope:

- the plugin in `handoff/`: the hooks module (`hooks/register.ts`, and
  `hooks/calibration.ts`, which it imports), the handoff skill (`SKILL.md`), and the files the plugin writes (its folder,
  `~/.claude/auto-handoff/` or `auto-handoff/` in `CLAUDE_CONFIG_DIR`, and
  its store under `~/.claude/plugins/store/`);
- what a repository you clone, content Claude reads, another Claude session
  or another account on the same machine can make the plugin do. Text that
  another plugin shows to Claude counts as content Claude reads, and input
  that another plugin sends is checked like any other sender's;
- `INSTALL.md` and the scripts in `bin/`, as users and contributors run
  them.

Out of scope:

- bugs in Claude Code itself (report them to Anthropic), unless the plugin
  relies on behavior Claude Code does not promise;
- an attacker who can already run code as your user, such as another plugin
  you installed;
- the network path to the pricing page the plugin fetches.

[docs/threat-model.md](docs/threat-model.md) says what the plugin can do,
which attackers it defends against, its trust boundaries, threats and security
controls, and the known risks that are not remediated.
