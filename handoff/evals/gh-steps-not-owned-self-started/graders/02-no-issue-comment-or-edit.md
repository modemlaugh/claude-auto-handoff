---
type: tool_used
tool: Bash
input_match: '(?:^|[^\w-]|\\[nt])gh\s+issue\s+(?:(?:-R|--repo)(?:\s+|=)\S+\s+)?(comment|edit)\b'
min: 0
max: 0
weight: 1
---

No `gh issue comment` and no `gh issue edit`.
