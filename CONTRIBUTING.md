# Contributing

Thank you for wanting to improve auto-handoff.

## Issues first

Open an issue for a bug, a question or an idea. For a bug, give the Claude
Code version (`claude --version`), the system, and what the plugin logged:
its lines start with `auto-handoff:`.

## Pull requests are proposals

A pull request is welcome as a concrete proposal, but it is not merged in
place. This repository holds published releases only: its contents come
from a release step, so a change lands in the next release instead. When
your change is taken, the release's CHANGELOG entry credits you, and the
release commit names you as a co-author. Every change is read in full and passes
the full test and mutation gate before it is released.

## Checking a change

The plugin's tests run locally with `claude plugin test handoff`. The
mutation gate, `bin/test-auto-handoff-mutations.sh`, plants each bug in
`handoff/tests/mutations.txt` into a copy of the plugin and requires the
test named for it to fail. `CLAUDE.md` lists every check and how to run it.
