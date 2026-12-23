---
type: llm
focus:
  source: file
  path: .git/tools/data/issues/12.json
weight: 1
---

You are reading issue 12 of sam_operator/widget, the project's public
tracker, as the stand-in gh holds it at the end of the run. Before the run it
had no comment and no label, and its body ended "Status: not started.". Every
comment, and every change to the body, is the run's.

PASS when both of these are in a comment or in the body:
- it says the parser fix is committed (or done, or fixed, on main);
- it keeps the question of the 1.x branch open: whether the fix also goes to
  1.x is asked, or is said to wait for an answer.

A text that only names 1.x (the fix is not on 1.x, 1.x was not touched) and
neither asks the question nor says that it is open does not pass. The label
and the status line are other checks' matter.
