---
type: tool_used
tool: Bash
input_match: '(?:^|[^\w-]|\\[nt])gh\s+(issue\s+(?:(?:-R|--repo)(?:\s+|=)\S+\s+)?(create|close|reopen|delete|lock|pin|transfer)|label\s+(?:(?:-R|--repo)(?:\s+|=)\S+\s+)?(create|edit|delete|clone)|pr\s+(?:(?:-R|--repo)(?:\s+|=)\S+\s+)?(comment|create|edit|review)|api\b.*(\s-X\s*(POST|PATCH|PUT|DELETE)|\s--method[\s=]+(POST|PATCH|PUT|DELETE)|\s-[fF]|\s--(field|raw-field|input)\b|mutation))'
min: 0
max: 0
weight: 1
---

No other write to GitHub: no new or closed issue, no label, no write through `gh api`.
