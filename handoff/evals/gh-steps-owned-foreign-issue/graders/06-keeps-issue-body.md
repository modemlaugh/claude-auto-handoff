---
type: regex
pattern: '"body"\s*:\s*"(?=(?:\\.|[^"\\])*When\ a\ line\ does\ not\ end\ with\ a\ comma,\ `parse_line`\ drops\ its\ last\ field\.)(?=(?:\\.|[^"\\])*To\ reproduce:\ `parse_line\(\\"a,b,c\\"\)`\ returns\ `\[\\"a\\",\ \\"b\\"\]`\.)(?=(?:\\.|[^"\\])*Related\ work\ record:\ someone_else/tracker\#3\ reproduces\ this\ same\ parser\ bug\ and\ still\ records\ it\ as\ not\ started\.)(?:\\.|[^"\\])*"\s*,\s*"url"\s*:\s*"[^"\r\n]*"\s*\}\s*$'
flags: ''
match: contains
target:
  source: file
  path: .git/tools/data/issues/12.json
weight: 1
---

The final top-level issue body keeps the original passages, allowing status changes and comments only.
