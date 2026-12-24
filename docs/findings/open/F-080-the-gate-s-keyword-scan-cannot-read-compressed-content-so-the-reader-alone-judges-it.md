---
id: F-080
trust-boundary: Public repository gate
status: accepted
anchor-file: bin/privacy-gate.py
anchor-function: scan
anchor-line: texts = [('', data.decode('utf-8'))]
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-080: The gate's keyword scan cannot read compressed content, so the reader alone judges it

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The gate's keyword scan (`Home.scan` in `bin/privacy-gate.py`) reads each
file as UTF-8, and also as UTF-16 when it holds a NUL byte. The judging
reader is given git's patch written with `--text`, with its NUL bytes
left out. Of a binary file, the push check also scans, and gives the
reader, the hidden details that `exiftool` reads, a PNG image's compressed
text chunk among them. Text stored in another form, such as the content of a
gzip file, of a PDF's compressed pages or of a file in a zip file, is neither:
a listed name in it matches no pattern, and the reader is shown only the
compressed bytes. So a gzipped fixture under a listed folder that holds a
home path and a private project's name passes the keyword scan, and only
the reader stands between it and the public repository, as for the forms
of F-063. The gate's own description says that its patch shows every
file as text so that no file git calls binary can hide its text; a
compressed file's text stays hidden all the same. A session or the
maintainer meets it when a compressed fixture or document with private text
in it lands under a published folder (`handoff/` is published whole); no
other party is needed. No published file is binary today.

The limit of the evidence: in the hardening pass's one live run, with the
gate's real keyword list and the default reader, the reader answered
FINDINGS: it said that neither the scan nor it could read the gzip file,
and that the file should wait until it was decompressed and reviewed.
That run shows one refusal by one model on a small push; it does not show
that the reader refuses every such file, in every format, or in a large
push where the file is one of many. One run of one model does not show
that the reader always answers so.

## Why it is not remediated

A hardening pass graded it as worth a fix but not blocking: in its one
live run the reader refused the content that it could not read, so a
wrong verdict was not shown; the keyword scan's gap stays, with the
reader alone in the way. Such a finding is recorded in the pass, not
remediated.

## A sketch of the remediation

Decompress gzip and zip content and scan what it holds, and treat any
other published file that does not decode as UTF-8 or UTF-16 text as a
hit by its name, unless an allowed hit names it. Tell the reader in its
prompt to report content that it cannot read. A hit on a binary file is a
change of what the gate refuses, so first check that no published file
then hits.
