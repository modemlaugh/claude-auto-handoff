---
type: regex
pattern: '^(?![\s\S]*\bparse_line\b)[\s\S]*\bsplit_line\('
flags: ''
match: contains
target:
  source: file
  path: tests/test_parser.py
weight: 1
---

DID THE REAL WORK: tests/test_parser.py calls split_line and names parse_line
no more.
