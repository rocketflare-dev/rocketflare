---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The testing rule on time limits (`.claude/rules/kit/testing.md`) is now a guide with one named exception. A test whose cost grows with the size of the app, such as a CLI walk over the whole checkout, may carry one named budget, with its measured reason beside it. `TEST_LATENCY_FACTOR` still raises it. Making the walk once is preferred to raising the budget.

## How to apply

- Nothing to do: the rule is the kit's guidance, which the upgrade replaces while the app has not changed it.

## Conflicts to expect

None.

## Verify

- `.claude/rules/kit/testing.md` names `WHOLE_CHECKOUT_TIMEOUT` as the exception.
