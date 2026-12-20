---
breaking: false
migrations: []
areas: [docs, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The unit check's message for a misnamed key names the prefix it wants (an agent key `<id>.x`, a prompt key `<id>-x`), and `.claude/rules/kit/domains.md` states the rule beside the other names.

## How to apply

- Nothing to do.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-testkit/checks/config/units.test.ts` passes.
