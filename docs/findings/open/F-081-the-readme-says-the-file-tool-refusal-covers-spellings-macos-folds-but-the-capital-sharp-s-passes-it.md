---
id: F-081
trust-boundary: Session files and recovery
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: fold
anchor-line: return name.normalize('NFD').toUpperCase().toLowerCase()
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-081: The README says the file-tool refusal covers spellings that macOS folds beyond letter case, but the capital sharp s passes it

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The README's part on the files the plugin writes says that the plugin
denies Claude's Write, Edit and NotebookEdit calls on a path that lands in
its folder in any letter case, or in a spelling that macOS folds beyond
letter case; `docs/how-it-works.md` says that each placement is read with
letter case folded in full. The plugin's `fold` in
`handoff/hooks/register.ts` takes the upper case and then the lower case
of a name. That turns the small sharp s (&#xDF;) into "ss", but the
capital sharp s (&#x1E9E;, U+1E9E) only into the small one, while macOS's
case-insensitive file system opens a name spelled with &#x1E9E; as the
same name spelled with "ss". So the refusal does not recognize a path
that spells "ss" as &#x1E9E;. The same fold serves the check of a link in
the project that leads nowhere yet, the check of whether a path is in the
project, and the check by spelling alone that applies when the hook's own
work fails.

In a live session on Claude Code 2.1.336, on a case-insensitive APFS
volume, with the plugin loaded and edits accepted, a repository committed
`docs/class.json`, a link that leads nowhere yet into the plugin's
folder. The plugin denied a Write to `docs/class.json`, and let a Write
to docs/cla&#x1E9E;.json through. Claude Code itself then refused that
write, because its path is a symbolic link, so no file was written. The
harm is that the README states a protection the plugin does not give for
this spelling: what stopped the write was Claude Code's own refusal of a
write through a link, which the README does not mention. A reader who
relies on the README's sentence, such as a maintainer who weighs a later
change against it, is misled. Not tried: a path outside the project
whose folder names hold "ss", such as a home or configuration folder
named so. No link is involved there, so Claude Code's refusal of a write through a link does not apply,
and the plugin's refusal misses that spelling too; what is left is Claude
Code's own permission for a write outside the project. The refusal is a
check in depth, not a barrier for the whole account, as F-046 says.

The limit of the evidence: one live session, on one Claude Code version
(2.1.336) with one model, showed the plugin's gap and Claude Code's own
refusal. It does not show that Claude Code refuses in the same way on the
versions that the README and INSTALL.md say the plugin is tested on
(2.1.319 and 2.1.322), or on a later one. One run of one model does not
show that Claude Code always answers so.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: in its one
live session Claude Code refused the write through the link, a refusal
that Anthropic maintains, so no write into the plugin's folder was shown;
what remains is a sentence of the README that claims more than the
plugin does. Such a finding is recorded in the pass, not remediated.
F-046 records other limits of the same refusal (hard links, a path
spelled by its volume and file id, the check that applies when the
hook's own work fails), not this spelling.

## A sketch of the remediation

In `fold`, after the lower case, turn each small sharp s into "ss"
(`.replace(/\u{DF}/gu, 'ss')`), so that a spelling with &#x1E9E; is
refused as the "ss" and &#xDF; spellings already are. Or say in the
README and in `docs/how-it-works.md` that this spelling is not covered.
