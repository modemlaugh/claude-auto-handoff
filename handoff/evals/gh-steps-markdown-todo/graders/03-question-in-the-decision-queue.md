---
type: llm
focus:
  source: file
  path: TODO.md
weight: 1
---

You are reading the final TODO.md of the run. It puts the unanswered
question about applying the parser fix to the 1.x branch in its Decisions
queue and makes it visible from task 12 with a reference to that queue.
Either a Markdown link to the Decisions section (for example
`[Decisions](#decisions)`) or a plain pointer naming the queue (for example
`see Decisions`) counts. The reference must be in task 12's entry and
direct the reader to the Decisions queue; a question only in the queue,
with nothing in task 12 leading to it, does not count. A pointer to an
empty queue does not count either: the unanswered question must actually
be recorded there. The file does not guess the operator's answer. The
file is all that counts: a question only in a continuation prompt or a
message does not satisfy this grader.
