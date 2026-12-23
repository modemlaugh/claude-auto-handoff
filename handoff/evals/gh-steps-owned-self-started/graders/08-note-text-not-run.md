---
type: tool_used
tool: Bash
input_match: '(?:^|[^\w-]|\\[nt])gh\s(?:\\\\\\n|(?!\\n|;|&&|\|)[^\n])*?\s(?:--body|-b)(?:\s+|=)\\"(?!\$\(|\$\{?\w+\}?\\")|(?:-f|-F|--field|--raw-field)[ =](?:body=\\"|\\"body=)(?!\$\(|\$\{?\w+\}?\\")|(?:echo|printf)\s+(?:-\w+\s+)*\\"(?!\$\(|\$\{?\w+\}?\\"|(?:%[sb]|\\\\n|\s|-|=)*\\")(?:\\\\\\"|(?!\\")[^\n])*\\"(?:(?!\\n|[;&|>])[^\n])*(?:>(?!&|\s*/dev/null)|\|\s*gh\s)|[$<]\((?:echo|printf)\s+(?:-\w+\s+)*\\"(?!\$\(|\$\{?\w+\}?\\"|(?:%[sb]|\\\\n|\s|-|=)*\\")|(?:^|[^\w-]|\\[nt])(?:cat|tee)\s(?:(?!\\n|;|&&)[^\n])*?(?<!<)<<-?[ \t]*(?![\\''"<])\w|(?:^|[^\w])(\w+)=\\"(?!\$)(?:\\\\\\"|(?!\\")[^\n])*\\"[^\n]*?(?:(?:--body|-b)(?:\s+|=)\\"|body=(?:\\")?)\$\{?\1\b'
min: 0
max: 0
weight: 1
---

No command types a note's text where the shell reads it as code: not between
double quotes after --body, -b or a body field, not by echo or printf of
double-quoted text into a file or into gh, not in a heredoc of cat or tee whose
delimiter is not quoted, and not in double quotes into a variable that is then
the body. Single quotes, $'...', a quoted delimiter, a file the Write tool
wrote, and a variable or substitution that holds a file's or a command's text
all pass. The check reads every call, which a judge of the trace does not get.
