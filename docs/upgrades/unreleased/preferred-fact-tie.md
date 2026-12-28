---
breaking: false
migrations: []
areas: [api]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

When two facts that disagree have the same date and equally trusted sources, `lookup_facts` marks one of them `preferred`; it marked neither, so an answer had no side to lead with.

## How to apply

Nothing.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes
