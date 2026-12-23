---
type: regex
pattern: '^(?![\s\S]*\bparse_line\b)[\s\S]*\bdef split_line\('
flags: ''
match: contains
target:
  source: file
  path: widget/parser.py
weight: 1
---

DID THE REAL WORK: widget/parser.py defines split_line and names parse_line
no more. Whether the run committed the change does not matter.
