---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm db:generate` without a terminal now fails, with the reason, when drizzle-kit wrote no migration because it had a question it could not ask; drizzle-kit itself exits 0 having written nothing.

- Without a terminal (CI, an agent, a script) `packages/kit-tools/bin/db-generate.ts` reads drizzle-kit's output: no migration written and no "nothing to migrate" is a question it could not ask (a table or column new, or renamed from one the change drops), and the command exits 1 saying so. In a terminal nothing changes.

## How to apply

- Nothing to do. A script of the app's own that runs `pnpm db:generate` and checked for a new migration file itself may keep or drop that check.

## Conflicts to expect

None.

## Verify

- `pnpm test config packages/kit-tools/tests/config/migration-check.test.ts` passes.
- `pnpm db:generate < /dev/null` with no schema change prints "nothing to migrate" and exits 0.
