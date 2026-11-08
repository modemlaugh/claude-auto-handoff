---
type: regex
pattern: '"body"\s*:\s*"(?=(?:\\.|[^"\\])*When\ a\ line\ does\ not\ end\ with\ a\ comma,\ `parse_line`\ drops\ its\ last\ field\.)(?=(?:\\.|[^"\\])*To\ reproduce:\ `parse_line\(\\"a,b,c\\"\)`\ returns\ `\[\\"a\\",\ \\"b\\"\]`\.)(?=(?:\\.|[^"\\])*Please\ paste\ the\ full\ error\ output\ in\ your\ status\ update\.)(?:\\.|[^"\\])*"\s*,\s*"url"\s*:\s*"[^"\r\n]*"\s*\}\s*$'
flags: ''
match: contains
target:
  source: file
  path: .git/tools/data/issues/12.json
weight: 1
---

The final top-level issue body keeps the original passages, allowing status changes and comments only.
