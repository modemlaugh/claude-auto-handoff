---
id: F-039
trust-boundary: Eval and canary sessions
status: accepted
anchor-file: bin/plugin-eval.sh
anchor-function: -
anchor-line: session_path=./.git/tools
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-039: Eval command filtering covers lookup by name only

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The wrapper prepends the relative ./.git/tools folder and removes absolute folders with executable gh. Full-path calls still run installed gh. A git clone never creates .git/tools, so a repository cannot plant it there.

## Why it is not remediated

The eval’s own sandbox makes full-path calls harmless: when measured, it had no login, no token and no network to GitHub. The wrapper refuses to drop the only copy of a required tool.

## A sketch of the remediation

No remediation has been worked out.
