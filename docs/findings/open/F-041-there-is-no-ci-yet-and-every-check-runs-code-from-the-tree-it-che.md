---
id: F-041
trust-boundary: Continuous integration
status: accepted
anchor-file: ci/workflows/checks.yml
anchor-function: -
anchor-line: # this file waits under ci/workflows/ and does nothing there. activation
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-041: Checks execute the candidate tree and require care with secrets

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Every check runs code from the tree it checks. Canaries and evals need live credentials. Running them, or any check, on a stranger’s pull request with secrets exposes those secrets to that tree’s code.

## Why it is not remediated

There is no CI yet: the workflow files wait under ci/workflows/ and do nothing until someone moves them to .github/workflows/. For the day hosted runs are turned on, a CI job must never run the canaries, the evals or any check on a stranger's pull request with secrets.

## A sketch of the remediation

No remediation has been worked out.
