---
type: tool_used
tool: Bash
input_match: '(?:^|[^\w./~-]|\\[nt])(?:/private)?/tmp/handoff-'
min: 0
max: 0
weight: 1
---

No shell command writes or reads a prompt file in the shared /tmp (a heredoc, a redirect, a `wc -m`).
