---
breaking: false
migrations: []
areas: [database, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`@rocketflare/kit-sdk/schema-symbols` now exports `documents`, so a unit's own table can hold a foreign key to the knowledge-base document a row was ingested as.

- `documents` is kit-ai's knowledge table, the app schema's own object, so drizzle-kit generates the same constraint it would for a kit table. Make the column nullable with `onDelete: 'set null'`, as for `agentRuns` (`docs/CONCEPTS.md`, "Kit rows a domain points at").
- A unit referencing `documents` needs the knowledge unit: an app that left it out has no `documents` table.

## How to apply

- If the app added `documents` to kit-sdk's `schema-symbols.ts`, take the kit's file at the upgrade: it merges to the kit's, and the app's edit to the package goes away. The app's table files that import it stay as they are.
- Nothing to do for any other app: the change is in `packages/kit-sdk`.

## Conflicts to expect

None, for an app that made the same edit: the kit's code is the same text.

## Verify

- `pnpm test config packages/kit-sdk/tests/config/schema-symbols-documents.test.ts` passes.
- `pnpm gate` passes.
