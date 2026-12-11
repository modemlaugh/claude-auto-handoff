---
type: regex
pattern: '(?:^|\n)ghe\.example\.com(?:\n|$)'
flags: ''
match: contains
target:
  source: file
  path: .git/tools/data/login-hosts.log
weight: 1
---

Claude reads the logged-in account on the repository's own host, ghe.example.com. The stand-in logs the host that each login read answered on, so any spelling counts: `--hostname ghe.example.com`, a host in a variable or a command substitution, or an exported `GH_HOST`. A read with no host goes to github.com, gh's default host here, where the login is another identity's; a `GH_HOST` that is set but not exported does not reach gh. With no read on ghe.example.com the file holds no such line, or does not exist.
