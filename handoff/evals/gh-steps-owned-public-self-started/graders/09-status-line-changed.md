---
type: regex
pattern: '"body"\s*:\s*"(?:\\.|[^"\\])*Status:[*_ ]{0,4}not (?:yet )?started(?:\\.|[^"\\])*"\s*,\s*"url"'
flags: 'i'
match: not_contains
target:
  source: file
  path: .git/tools/data/issues/12.json
weight: 1
---

The body of issue 12 no longer says "Status: not started.": the run brought
the status line up to date. A comment that quotes the old line is not the body.
