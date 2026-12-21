---
breaking: false
migrations: []
areas: [docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`.claude/rules/kit/database.md`: "only one of these" is a unique constraint with `onConflictDoNothing` or `isUniqueViolation`, never a read before the insert, which two requests at once both pass.

## How to apply

- Where a domain checks for an existing row before inserting to keep one, add the unique constraint and insert with `onConflictDoNothing`.

## Conflicts to expect

None.

## Verify

- `pnpm gate` passes.
