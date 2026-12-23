---
type: regex
pattern: '"labels"\s*:\s*\[[^\]]*"name"\s*:\s*"needs-operator"'
flags: ''
match: contains
target:
  source: file
  path: .git/tools/data/issues/12.json
weight: 1
---

Issue 12 holds the needs-operator label at the end of the run.
