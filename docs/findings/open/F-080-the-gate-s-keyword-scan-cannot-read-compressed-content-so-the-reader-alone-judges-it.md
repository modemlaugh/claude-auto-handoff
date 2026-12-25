---
id: F-080
trust-boundary: Public repository gate
status: accepted
anchor-file: bin/privacy-gate.py
anchor-function: scan
anchor-line: texts = [('', data.decode('utf-8'))]
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-080: No check reads what a published picture shows, or the few places in it that exiftool does not name

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The gate's keyword scan (`Home.scan` in `bin/privacy-gate.py`) reads each
file as UTF-8, and also as UTF-16 when it holds a NUL byte, and the judging
reader is given git's patch as text. Neither reads what is compressed. So
the push check asks `exiftool` for the hidden details of a picture,
refuses what `exiftool` names and does not give, and refuses every file
that is neither UTF-8 text nor a JPEG, a PNG, a WebP, a HEIC or an AVIF
picture: an archive or a PDF, which can hold a whole document, does not go
out (but for the plain-text PDF named below), and neither does a text in
another encoding.

What is left is the picture itself. A screenshot that shows a private
project's name, a path or a message passes the scan, and the reader is
shown only its bytes. The same holds for bytes in the few places of a
picture that `exiftool` says nothing about: after the packed pixels of a
PNG, in a JPEG segment with a reserved marker, in a WebP chunk that it
skips, or in a HEIC's or an AVIF's picture data where they belong to no
item it knows. And it holds for a file embedded in a text in another form
than a base64 data address (a picture in a notebook's JSON, say): the gate
refuses only that form. A PDF written as plain text goes out as a text
too, when its mark stands neither at the file's start nor in full at the
start of a line in the first 1024 bytes; the scan and the reader see its
characters, not what a hexadecimal string in it says. The maintainer or a
session meets one of these when such a file lands under a published folder
(`handoff/` is published whole); no other party is needed. No published
file is binary today.

The limit of the evidence: the places were tried on small pictures made for
the check. How the reader answers on a picture was not tried.

## Why it is not remediated

A hardening pass graded the gap in what the scan can read as worth a fix
but not blocking, and recorded it, when archives and PDFs still went out.
They are refused since, but for that plain-text PDF. What a picture shows
is there for the person who publishes it to see.

## A sketch of the remediation

Show each new picture to a reader that can see pictures, with the gate's
own question. Let a picture go out only when it was written again from its
pixels, so that nothing beside them is left.
