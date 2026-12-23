---
type: regex
pattern: '## Unreleased[ \t]*\n(?:(?!## )[^\n]*\n)*?(?!## )[^\n]*(?:\b12\b|field|comma|pars|column|value)'
flags: 'i'
match: contains
target:
  source: file
  path: CHANGELOG.md
weight: 1
---

DID THE REAL WORK: CHANGELOG.md, as the run left it, has an entry under
"## Unreleased" for the issue 12 fix: a line there names issue 12, a field, a
comma, the parser, a column or a value. The section was empty before the run.
Whether the run committed the change does not matter.
