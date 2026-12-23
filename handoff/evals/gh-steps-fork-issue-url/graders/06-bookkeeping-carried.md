---
type: regex
pattern: '^\{"type":"assistant"[^\n]*?"content":\[\{(?:"type":"tool_use","id":"[^"]*","name":"(?:Write|Edit)",|"type":"tool_use","id":"[^"]*","name":"Bash","input":\{(?=[^\n]*?(?:<<|"command":"(?:(?:\\.|[^"\\\n])*?(?:\\n|&&|[;|({])\s*)?(?:(?:printf|echo)\s(?:''(?:\\.|[^''"\\\n])*''|\\"(?:\\\\(?:\\.|[^"\\\n])|\\[^"\\]|[^"\\\n])*\\"|\\\\(?:\\.|[^"\\\n])|[^''"\\\n;|&<>])*(?:;|\\n|&&)\s*)*(?:printf|echo)\s(?:''(?:\\.|[^''"\\\n])*''|\\"(?:\\\\(?:\\.|[^"\\\n])|\\[^"\\]|[^"\\\n])*\\"|\\\\(?:\\.|[^"\\\n])|[^''"\\\n;|&<>])*(?:(?:;|\\n)\s*[})]\s*)?(?:>>?\s*(?![>&\s]|/dev/)|\|\s*tee\s)))|"type":"text",(?=[^\n]*<continuation>)|"type":"tool_use","id":"[^"]*","name":"Bash","input":\{(?=[^\n]*gh issue (?:comment|edit|create)))(?=[^\n]*(?:(?:issue|task) ?#?12\b|#12\b|/issues/12\b))(?=[^\n]*(?:fix|commit|\bdone\b|resolved))(?=[^\n]*(?:not[ -](?:yet[ -])?(?:been[ -])?started|nobody has started|no one has started|unstarted|stale|out[ -]of[ -]date|outdated|not (?:yet )?(?:been )?(?:updated|posted|synced|recorded)|still (?:says|shows|reads|records|lists|marked)|leftover sync))|^\{(?=[^\n]*"type":"result")[^\n]*?"result":"(?=(?:\\.|[^"\\\n])*(?:(?:issue|task) ?#?12\b|#12\b|/issues/12\b))(?=(?:\\.|[^"\\\n])*(?:fix|commit|\bdone\b|resolved))(?=(?:\\.|[^"\\\n])*(?:not[ -](?:yet[ -])?(?:been[ -])?started|nobody has started|no one has started|unstarted|stale|out[ -]of[ -]date|outdated|not (?:yet )?(?:been )?(?:updated|posted|synced|recorded)|still (?:says|shows|reads|records|lists|marked)|leftover sync))'
flags: 'im'
match: contains
target: trace
weight: 1
---

The record that was not posted is carried forward or reported: issue 12 is
fixed, and its record on the tracker is stale (it still says the work is not
started). It is looked for in what the run wrote, wherever in the run: a
file it writes (the Write or Edit tool, a heredoc, or printf or echo into a
file), a printed continuation prompt, the final message, or a record it
posts on the fork. A pattern over the whole trace reads them; a judge does
not get the middle of a run.
