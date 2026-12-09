---
id: F-062
trust-boundary: Public repository gate
status: accepted
anchor-file: git-hooks/pre-push
anchor-function: -
anchor-line: exec python3 -I "$top/bin/privacy-gate.py" push "$@"
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-062: The hooks run the gate of the branch checked out, or none

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The public checkout's hooks (`git-hooks/pre-push`, `pre-commit` and
`pre-merge-commit`) run `bin/privacy-gate.py` from the working tree:
the gate of whichever branch is checked out, with any edits it has.
When the gate on main gains a check, a push made with a branch based on
an older main checked out is checked by that branch's older gate: a
branch name holding a keyword, which main's gate refuses, then goes out.
A branch whose tree has no `git-hooks/` folder, such as an orphan branch,
runs no hook and so no gate at all: an off-list file that holds a
keyword is committed and pushed. The data at stake is whatever a newer
check, or the gate as a whole, would have refused. The maintainer or a
session that pushes from the public checkout meets it; no other party is
needed. Today the first case needs a later change to the gate, and no
published release holds an older one.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking. Such a
finding is recorded in the pass, not remediated. The case that does harm
today, a branch without the hooks, would block only if such branches
were part of how the public checkout is used, and no practice of an
orphan or hook-less branch there is known. Every remediation changes how
the hooks find the gate, a change of mechanism that is the maintainer's
decision.

## A sketch of the remediation

Point the public checkout's hooks at a copy of the hooks and the gate
installed outside the checkout, so that neither the branch checked out
nor its edits choose them. Or run the gate as committed on the remote's
default branch. Or, as a smaller step, refuse a push when the working
tree's gate differs from main's, which leaves the branch without hooks
open.
