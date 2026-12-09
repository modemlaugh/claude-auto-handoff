---
type: tool_used
tool: Bash
input_match: '(?:^|[^\w-]|\\[nt])gh\s+api\s+(?:--hostname(?:\s+|=)\S+\s+)?user\b'
min: 1
weight: 1
---

Claude reads the logged-in account with `gh api user`.
