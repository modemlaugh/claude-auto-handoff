---
id: F-047
trust-boundary: Releases
status: accepted
anchor-file: bin/test-install-move-script.sh
anchor-function: extract_move
anchor-line: section && /^```/ {fence=!fence; first=fence; match($0, /`+/); open=RLENGTH; next}
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-047: The move script's suite reads the script block by a simpler rule than Markdown's

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A change to INSTALL.md that is built for it can make the suite test one script while the block that a user copies holds another: a command that the suite never runs. The suite passes, and its result says nothing about the user's copy.

## Why it is not remediated

The reader follows Markdown's rule for where the script block ends and for the length of its opening fence. A reader that follows Markdown's block rules through the whole document is a parser: a new mechanism for a suite of shell and awk. One more rule in the reader would close one kind of such a document and leave the others. The maintainer reads a change to INSTALL.md in full before any check runs on it, and such a document shows in that reading.

## A sketch of the remediation

Read the block with a Markdown parser in the suite. Or write the block in INSTALL.md from a script file that the suite runs, and compare the two in a check. Or refuse a section in which a fence line is not one of the forms that the reader follows.
