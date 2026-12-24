---
id: F-112
trust-boundary: Releases
status: accepted
anchor-file: INSTALL.md
anchor-function: -
anchor-line: claude plugin update auto-handoff@claude-auto-handoff --scope <scope>
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-112: An install made before installs followed `stable` takes `main`'s plugin folder at its update

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The plugin list's entry now fetches `handoff/` from the branch `stable`,
which moves only at a release, and `main` can hold work that no release
carries yet. Claude Code keeps the source that an install was made from.
A marketplace install made from the earlier entry, `./handoff` in the
marketplace's clone of `main`, keeps that source after the entry changed:
measured on Claude Code 2.1.340 and 2.1.341, its update took `main`'s
`handoff/` at the next version change on `main`, not `stable`'s. So at its
update it loads what `main` holds then, which can include work merged after
the release. A link install is a clone of the repository: its clone's own branch, for
a clone of this repository `main`, is what running sessions load at once.
The user then runs code that has passed the checks of a merge but not a
release's.

The install guide's Update now follows `stable`: for a marketplace install
it fetches `stable` into the marketplace's clone, reads the versions to
expect from the fetched changelog, and, where the install's record still
has the earlier entry's `relativeSource`, uninstalls the plugin and
installs it again at the same scope. For a link install it updates only a
clone whose branch is `stable`, by a fetch and a pull of `stable`, and
offers a clone on any other branch, `main` among them, the move to the
marketplace install. The Install section sends a link install that has
records straight to that move. What remains is an install that none of
these has moved: one whose user does not run the Update, the reinstall or
the move, keeps the source it was made from.

## Why it is not remediated

Claude Code does not move an install to a changed entry, and keeps the
source that an install was made from, so only an action of the user moves
such an install: a run of the install guide's Update, the changelog's
instruction to uninstall the plugin and install it again (which moves a
marketplace install to `stable` and keeps its settings, also measured), or
the guide's move from a link install. The plugin cannot start any of them.
A contributor's change is read in full before any check runs on it, and each
pull request to `main` runs the checks on GitHub, which bounds what an
install that stays behind loads; only a release waits for the full read and
the full test and mutation gate of every change.

## A sketch of the remediation

None is left in the plugin's hands: the guide's Update, the changelog's
reinstall and the guide's move are the remediation, and the risk is
accepted for an install whose user runs none of them.
