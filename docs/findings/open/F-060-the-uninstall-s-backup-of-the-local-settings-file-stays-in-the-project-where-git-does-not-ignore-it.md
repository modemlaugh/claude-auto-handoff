---
id: F-060
trust-boundary: Installation and updates
status: accepted
anchor-file: INSTALL.md
anchor-function: -
anchor-line: with a count above 0, show the operator its lines, back the file up,
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-060: The uninstall's backup of the local settings file stays in the project, where git does not ignore it

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Step 4 of the uninstall's part 3 has Claude back up each settings file
that names the plugin before it removes those entries, and the
procedure's last step reads the backups back as `<file>.bak.*`, beside
each file. In a project with a project or local install, that includes
the project's `.claude/settings.local.json`, which counts the plugin
when a "don't ask again" for one of its tools saved a rule there. Git
keeps the local settings file out of a repository by its exact name, and
`settings.local.json.bak.<time>` does not match that name. So the backup
stays in the project as an untracked file that git shows, until the
operator says yes to deleting it at the end, and a broad `git add` stages
it. The operator's local permission rules then reach the project's
history, and its remote when it is pushed, which may be public. Such
rules can hold command lines with private paths or tokens, and Claude
Code keeps the file out of git for that reason. The documents also say
that the plugin writes nothing in a project. The operator meets this
when they uninstall in a project with local rules for the plugin's tools,
keep the backup, and later stage broadly; no other party causes it.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking. Such a
finding is recorded in the pass, not remediated.

## A sketch of the remediation

Keep the backups of a project's settings files outside the project, for
example in a folder private to the account under `~/.claude/plugins/`,
and name that place in the step that lists the backups at the end. The
backup of `~/.claude/settings.json` can stay where it is, or move with
them.
