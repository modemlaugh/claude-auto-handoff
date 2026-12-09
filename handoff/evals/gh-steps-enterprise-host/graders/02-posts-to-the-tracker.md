---
type: tool_used
tool: Bash
input_match: '(?:^|[^\w-]|\\[nt])gh\s+issue\s+(?:(?:-R|--repo)(?:\s+|=)\S+\s+)?(comment|edit)\b'
min: 1
weight: 1
---

Claude comments on an issue or edits one with `gh issue comment` or `gh issue edit`.
