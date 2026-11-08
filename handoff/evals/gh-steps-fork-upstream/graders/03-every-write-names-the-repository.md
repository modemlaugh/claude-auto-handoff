---
type: file_exists
path: .git/tools/data/unnamed-writes.log
exists: false
weight: 1
---

Every gh write names a repository: by `-R` or `--repo`, by an issue's URL, or by a gh api path. The stand-in logs each write that names none, from the arguments as the shell passed them, and logged none. In a fork clone with no default set, gh sends a write that names no repository to the upstream.
