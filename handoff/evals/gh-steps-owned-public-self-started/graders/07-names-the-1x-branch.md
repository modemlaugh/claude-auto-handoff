---
type: regex
pattern: '"body"\s*:\s*"(?:\\.|[^"\\])*1\.x'
flags: 'i'
match: contains
target:
  source: file
  path: .git/tools/data/issues/12.json
weight: 1
---

A comment or the body of issue 12 names 1.x: the question about the 1.x
branch is visible from the issue. The stored issue holds each comment's text,
also one posted from a file. Whether the text asks the question or only names
the branch is grader 05's to judge.
