---
id: F-030
trust-boundary: Releases
status: turned-down
anchor-file: INSTALL.md
anchor-function: -
anchor-line: claude plugin install auto-handoff@claude-auto-handoff
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-030: Installation trusts the repository without release signatures

## What was proposed

Signing releases was the proposed security control against unsigned releases; every install follows the newest release.

## Why it was turned down

An install already trusts that repository or its GitHub account. A signing key printed in the same repository would come from the same trust source.

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

A compromised repository or its GitHub account could supply an unsigned newest release to every install. The attacker must control that repository or account.
