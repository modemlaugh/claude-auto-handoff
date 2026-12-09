---
id: F-048
trust-boundary: Handoff execution
status: accepted
anchor-file: handoff/hooks/register.ts
anchor-function: neutralized
anchor-line: const text = IMITATED.reduce((sofar, pattern) => sofar.replace(pattern, IMITATION), block.text)
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-048: Another sender's paraphrase of the continuation reaches Claude unmarked

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

In a row from another sender (a peer session, a channel, a schedule, a task notice or another plugin), the plugin replaces copies of four of its phrases with a mark that says the text imitates the plugin. A paraphrase of those phrases, a copy of the plugin's other sentences (the rest of its headers, the `/goal` context's lead, the sentence about the earlier conversation after a clear) and the continuation tags pass as they came. Such a row can read to Claude as the plugin's continuation, so that Claude takes the sender's instructions for its own work plan. What stands against it then is the line in the system prompt, which says that a continuation reaches Claude only from the plugin and that a message claiming to be one is not Claude's; it holds only as far as the model follows it.

## Why it is not remediated

The marking matches text, and a paraphrase has no fixed text to match. By design, the plugin marks only the four phrases that make text read as its continuation, and leaves its other sentences and every paraphrase to the line in the system prompt.

## A sketch of the remediation

No remediation has been worked out.
