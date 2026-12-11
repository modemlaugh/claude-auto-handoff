---
id: F-034
trust-boundary: Installation and updates
status: accepted
anchor-file: INSTALL.md
anchor-function: install_failed
anchor-line: stop 1 "$1 failed" "run gh auth status; if it shows no sign-in, run gh auth login; then, $AGAIN" ;;
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-034: Installation advice can suggest signing in for a public repository

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

INSTALL.md still describes GitHub sign-in for a private repository. Once public, an authentication error means a wrong, renamed or removed repository; signing in is then the wrong answer.

## Why it is not remediated

The operator signs in themselves in their own terminal, only when the clone fails on authentication while the repository is private.

## A sketch of the remediation

Keep authentication advice conditional on the repository remaining private.
