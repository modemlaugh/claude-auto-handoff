---
id: F-112
trust-boundary: Releases
status: accepted
anchor-file: INSTALL.md
anchor-function: -
anchor-line: `claude plugin update auto-handoff@claude-auto-handoff --scope <scope>`.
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
the release. A link install is a clone of the repository: the install
guide's "Update a link install" pulls the clone's own branch, which for a
clone of this repository is `main`, and running sessions load it at once:
this part is read from the guide, not measured. The user then runs code
that has passed the checks of a merge but not a release's.

The install guide's "Update a marketplace install" does not check which
source an install was made from, and it reads the versions to expect from
the marketplace clone's changelog, which follows `main`.

## Why it is not remediated

Claude Code does not move an install to a changed entry. The changelog
tells users to uninstall the plugin once and install it again, which moves
a marketplace install to `stable` and keeps its settings (also measured).
A check for such an install in the install guide's Update is planned
before the next release.

## A sketch of the remediation

In the install guide's Update, read the source that the install was made
from; for an install made from the earlier entry, uninstall it and install
it again, and for a link install, move it to the marketplace install. Read
the versions to expect from `stable`'s changelog, not from the marketplace
clone's.
