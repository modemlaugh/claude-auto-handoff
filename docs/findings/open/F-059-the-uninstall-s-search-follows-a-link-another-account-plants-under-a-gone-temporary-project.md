---
id: F-059
trust-boundary: Installation and updates
status: below-floor
anchor-file: INSTALL.md
anchor-function: -
anchor-line: [ -d "$p/.claude/state/auto-handoff" ] && printf '%s\n' "$p/.claude/state/auto-handoff"
vector: CVSS:3.1/AV:L/AC:H/PR:L/UI:R/S:U/C:N/I:L/A:L
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-059: The uninstall's search for old folders follows a link that another account plants under a gone temporary project

## How to reproduce

From the repository's root, these commands take the search for the
folders earlier versions left out of `INSTALL.md` ("Uninstall", part 3,
step 3) as it is, and run it with a stand-in home. A folder in the
scratch folder stands in for the shared temporary folder, `/tmp`. They
need bash, jq and git, and write and delete only in the scratch folder.

```sh
work=$(mktemp -d)
# the search for the folders earlier versions left, as INSTALL.md gives it
awk '/^ *```/ {if (inb) {if (keep) {printf "%s", buf; exit} inb=0; buf=""; keep=0; next} inb=1; next}
     inb {sub(/^   /, ""); buf = buf $0 "\n"
          if (index($0, ".projects | keys[]")) keep=1}' INSTALL.md >"$work/search.sh"
# a stand-in home: the plugin's folder, which the operator chose to keep
mkdir -p "$work/home/.claude/auto-handoff/app"
echo 'a safety copy' >"$work/home/.claude/auto-handoff/app/last-s1.md"
# a shared folder that any account can write stands in for /tmp, and
# ~/.claude.json names a project there whose folder is gone
shared="$work/shared"; mkdir -p "$shared"
jq -n --arg p "$shared/demo" '{projects: {($p): {}}}' >"$work/home/.claude.json"
# another account makes the gone project's folder again, with a link at
# .claude/state to the operator's configuration folder
mkdir -p "$shared/demo/.claude"
ln -s "$work/home/.claude" "$shared/demo/.claude/state"
# the search lists the project's path; on the operator's yes, rm -r runs on it
HOME="$work/home" bash "$work/search.sh"
rm -r "$shared/demo/.claude/state/auto-handoff"
ls -a "$work/home/.claude"
```

The search prints one line, `<scratch>/shared/demo/.claude/state/auto-handoff`:
a path under the temporary project, with no sign of the link. The `rm -r`
that the operator's yes runs on it deletes the stand-in home's
`.claude/auto-handoff`, the plugin's folder that the operator kept, and
`ls -a` no longer lists it. The check at the end of the uninstall expects
that folder to be gone, so nothing tells the operator.

## The harm

Claude Code's `~/.claude.json` keeps a project for each folder a session
ran in, and a project in `/tmp` stays listed after its folder is gone.
In a shared temporary folder, another account on the machine can make
that folder again, with a link at `.claude/state` to the operator's
`~/.claude`; it can learn the name where it can read `~/.claude.json`, or
from a listing of the shared folder while the project exists. The
uninstall's search tests each project's `.claude/state/auto-handoff` with
`[ -d ]`, which follows every link on the path, and the operator's yes
runs a bare `rm -r` on the path as spelled. So the operator sees a
temporary project's path and deletes `~/.claude/auto-handoff`, with every
project's safety copies, after choosing to keep it earlier in the same
uninstall. This goes further than F-026: the link here is at
`.claude/state`, so its target needs only an `auto-handoff` folder in it,
which the plugin's own folder always is, and F-026's sketch (not
following a project's `.claude` link) leaves it open. The search's git
branch is stopped by git's ownership check for another account's
repository; the first branch is not. This was shown on macOS; on Linux it
is a trace, since the link sits in the other account's own folder, where
a protection for links in shared folders does not apply.

## Why it is not remediated

It scores 3.3, under the hardening pass's floor of 4.0, so it is
recorded rather than remediated. The reason for each setting of the
vector that matters:

- AV:L, PR:L: the attacker is another account on the same machine.
- AC:H: it needs a project that `~/.claude.json` lists in a shared
  temporary folder whose folder is gone, and a complete uninstall in
  which the operator keeps the plugin's folder.
- UI:R: the operator says yes to the list of old folders.
- C:N: nothing is read.
- I:L, A:L: the deletion reaches only a folder named `auto-handoff`
  under the link's target: here the plugin's folder and its safety
  copies.

## A sketch of the remediation

List a folder only when no part of its path below the project's root is a
link and the operator owns each folder of it, or only when the folder's
real path is the project root's real path with `.claude/state/auto-handoff`
after it. At the deletion, check again, and delete the path that was
resolved and checked. The same change closes F-026.
