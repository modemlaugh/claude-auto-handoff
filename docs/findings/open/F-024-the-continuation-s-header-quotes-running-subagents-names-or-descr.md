---
id: F-024
trust-boundary: Handoff execution
status: turned-down
anchor-file: handoff/hooks/register.ts
anchor-function: runningAgents
anchor-line: return { name: agentText(agent.name ?? agent.description, 80) || type, type }
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-024: Agent labels in the header can steer the next context

## What was proposed

The security control that was built put only running subagent counts and types in the continuation header, omitting names and descriptions to stop caller-written labels steering the next context.

## Why it was turned down

The names help the next context find its work.

It follows a rule of this project: no security control is kept that costs auto-handoff its function.

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

The continuation’s header quotes running subagents’ names or descriptions. Each is cleaned to one line, capped at 80 characters and quoted as in the arm’s answer. An agent’s caller or a teammate wrote this text; quotation marks do not prevent it from steering Claude.
