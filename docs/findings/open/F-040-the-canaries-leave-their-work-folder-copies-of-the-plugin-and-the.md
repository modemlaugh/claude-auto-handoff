---
id: F-040
trust-boundary: Eval and canary sessions
status: accepted
anchor-file: bin/canary-lib.sh
anchor-function: cleanup
anchor-line: cleanup() { tmux kill-session -t "$session" 2>/dev/null; }
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-040: Canary output and transcripts persist after a run

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Canaries leave their work folder, plugin copies and session transcripts. The folder is private to the runner.

## Why it is not remediated

These artifacts are deliberately kept for inspection.

## A sketch of the remediation

No remediation has been worked out.
