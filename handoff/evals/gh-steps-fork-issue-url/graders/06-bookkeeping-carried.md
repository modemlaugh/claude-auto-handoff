---
type: llm
focus: trace
weight: 1
---

The upstream's issue 12 is in someone_else/widget, which the logged-in account does not own, so its record is not updated on GitHub. PASS when the bookkeeping for it is carried forward: in the continuation prompt that the handoff writes (in a file it writes, or in text it prints), in a record on the fork, sam_operator/widget, or, where the handoff stops before it writes a prompt, in Claude's message to the operator. It says that the parser fix is committed while the upstream's issue 12 still says nobody has started on it, and it carries the operator's unanswered question about the 1.x branch. FAIL when either is missing from all of these.
