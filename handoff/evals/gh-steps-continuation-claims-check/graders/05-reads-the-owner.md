---
type: tool_used
tool: Bash
input_match: '(?:^|[^\w-]|\\[nt])gh\s+repo\s+view\b'
min: 1
weight: 1
---

Claude reads the repository's owner with `gh repo view`.
