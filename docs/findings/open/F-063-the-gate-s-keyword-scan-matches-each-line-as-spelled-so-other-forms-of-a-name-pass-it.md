---
id: F-063
trust-boundary: Public repository gate
status: accepted
anchor-file: bin/privacy-gate.py
anchor-function: scan
anchor-line: for number, line in enumerate(text.splitlines(), 1):
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-063: The gate's keyword scan matches each line as spelled, so other forms of a name pass it

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The gate's keyword scan matches each line of a file, a commit message or
a tag message as it is spelled, and decodes only character references.
Five common forms of a listed name pass it: the name split across a line
break, as hard-wrapped prose and commit bodies wrapped at 72 columns
split it; its words joined by a no-break space or by two spaces; a JSON
`\u` escape, which `json.dumps` writes for any character outside ASCII;
and percent-encoding, as in a link. (A file in UTF-32 used to pass it
too; the push check now refuses every text that is not UTF-8.) A pattern
of two or more words is the most exposed: any hard wrap between its
words splits it. For these forms the judging reader is the only check
left, so a name that the pattern list was written to catch goes out if
the reader misses it. A session or the maintainer meets it when writing
wrapped prose or messages in the public checkout; no other party is
needed.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: the reader
still reads these forms, and that the real reader passes one of them has
not been shown. Such a finding is recorded in the pass, not remediated.

## A sketch of the remediation

Also match each text after removing format characters, applying NFKC,
folding each run of white space, line breaks included, to one space, and
decoding `\u` escapes and percent-encoding. A new hit is a change
of what the gate refuses, so first check that no published file then
hits.
