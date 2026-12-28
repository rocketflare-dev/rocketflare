---
breaking: false
migrations: []
areas: [tests]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

In an app replanted from 0.x, `pnpm test` makes this checkout's test database again when its policies still name the app's old database role, instead of failing about a hundred tests with no reason.

- Such a database was made before the replant. Its migration history reads the same, so nothing noticed it
- Only the checkout's own local test database is dropped. One without its label is left alone, and the error says what to drop

## How to apply

None.

## Conflicts to expect

- `packages/kit-testkit/src/fixtures/db.ts` → `ensureTestDatabase` asks `staleReason` in place of `divergedHistory` → keep the kit's check and re-make the app's edit

## Verify

- `pnpm test api` passes
