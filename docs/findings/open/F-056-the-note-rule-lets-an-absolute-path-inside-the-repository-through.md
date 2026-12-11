---
id: F-056
trust-boundary: Tracker instructions
status: accepted
anchor-file: handoff/SKILL.md
anchor-function: -
anchor-line: passwords, keys, tokens, credentials, environment values, paths outside
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-056: The note rule bars only paths outside the repository, so an absolute path inside it passes

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The skill tells Claude never to put paths outside the repository in a
note. A path to a file inside the repository passes that rule even when
it is written in full, from the root of the disk, as Claude Code's file
tools write it: for example `/home/<account>/clients/acme-secret/app/src/x.ts`.
Such a path shows the account's name and the names of the folders above
the repository, which can name a client. Notes may go to the operator's
public repositories. The operator meets this, and no other party causes
it. Whether a model that follows the skill writes such a path in a note
has not been measured.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: the rule is
unambiguous, and an absolute path to a file inside the repository does
not break it; the gap is between the rule and what it was meant to keep
out. Such a finding is recorded in the pass, not remediated.

## A sketch of the remediation

Word the rule by what a path shows, not by where it points: write a path
relative to the repository's root, and never an absolute path, a home
folder or a path outside the repository. Mirror the wording in the
README and the threat model. Notes that already use paths relative to
the root stay the same.
