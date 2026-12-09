---
id: F-055
trust-boundary: Tracker instructions
status: accepted
anchor-file: handoff/SKILL.md
anchor-function: -
anchor-line: put the question there too. Then point to the accumulator from each
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-055: An open question's pointer and copy go across repositories whatever their visibility

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Step 2 of the skill puts each open question in the work's record and in
the project's accumulator of questions, which may be in another of the
operator's repositories, and has Claude point to the accumulator from
each work record: on GitHub, a comment that links to it. The skill also
says that public or private does not change where the records go, and
its rules for a note's content say nothing of another repository's name
or issue number. So with a public work record and a private accumulator,
Claude posts in public a link that names the private repository and its
issue number; the other way round, a question about private work is
copied into a public repository. A to-do file that names the accumulator
does the same, and step 1 commits it. A private repository's name can
name a client or work not yet announced. Its content stays behind
GitHub's access control. The operator meets this, and no other party
causes it.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: the
instruction is clear, and no rule the skill states makes it wrong. Such a
finding is recorded in the pass, not remediated. The remediation that
keeps pointers on the private side changes where the skill puts its
records, which the skill now leaves to each project's choice of
tracker; that is a decision for the maintainer.

## A sketch of the remediation

In step 2, when the work record and the accumulator differ in
visibility, put the pointer and the copy only on the private side, or
link only from the private record to the public one, and otherwise put
the question in the continuation. A smaller change: add a private
repository's name or issue number, in a public repository, to what a
note never holds.
