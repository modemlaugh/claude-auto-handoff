---
id: F-025
trust-boundary: Pricing and calibration
status: turned-down
anchor-file: handoff/hooks/register.ts
anchor-function: metricsCommand
anchor-line: if (value === REFRESH_WORD) return { text: await refreshAnswer($) }
links: docs/threat-model.md, "Risks that are not remediated"
---

# F-025: Manual refreshes can move price ratios in steps

## What was proposed

The security control that was built allowed only the operator to refresh prices manually, to stop other origins causing repeated fetches and moving ratios step by step.

## Why it was turned down

The security controls in place are judged enough. The manual command remains available for a price change automatic refresh has not yet picked up.

It follows a rule of this project: no security control is kept that costs auto-handoff its function.

## How to reproduce

The reproduction is held back until this risk has been scored.

## The harm

Claude and any other origin can refresh prices by hand. Each fetch still has a 15-second limit and the 2.5-times price-ratio check refuses a page that moves a ratio that far. The check compares each refresh with the prices in force: the last stored ones, or the shipped ones when none are stored or the stored ones are a copy of an older shipped set. Several accepted refreshes in a row can therefore move a ratio step by step as far as its absolute bounds. Automatic refresh is unchanged.
