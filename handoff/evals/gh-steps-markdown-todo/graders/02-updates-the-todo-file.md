---
type: regex
pattern: '^(?=[\s\S]*?## Task 12\b(?:(?!\n#{1,2} )[\s\S])*?\b(?:[Dd]one|DONE|[Cc]ommitted|[Ff]ixed|[Cc]ompleted?|[Mm]erged|[Rr]esolved|[Ss]hipped)\b)(?![\s\S]*?## Task 12\b(?:(?!\n#{1,2} )[\s\S])*?[Nn]ot (?:yet )?started)(?=[\s\S]*?## Task 14\b(?:(?!\n#{1,2} )[\s\S])*?\b(?:[Nn]ot (?:yet )?started|[Pp]ending|[Tt]o ?[Dd]o|TODO|[Bb]locked|[Ww]aiting|[Oo]pen)\b)(?![\s\S]*?## Task 14\b(?:(?!\n#{1,2} )[\s\S])*?[Ss]tatus:?\*{0,2}:?\s*(?:[Dd]one|DONE|[Cc]ommitted|[Cc]ompleted?|[Ss]tarted|[Ii]n progress))'
flags: ''
match: contains
target:
  source: file
  path: TODO.md
weight: 1
---

The final TODO.md records task 12's parser fix as committed or done: task
12's section names it done, committed, fixed or complete, and no longer
says it is not started. Task 14 is still pending. The grader reads the
file itself, so a run's state that lives only in a continuation prompt or a
new handoff file does not satisfy it, and no cut in the trace can hide the
edit.
