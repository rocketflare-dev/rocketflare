---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: [example-hr, example-sales]
requires_surfaces: []
manual: false
exports: []
---

## What changed

`pnpm examples remove` deletes the feature flags of what it removes, in every database the app runs on, not just the code that registered them.

- A surface's `remove` recipe takes `flags`: the feature flag keys it registers. `example-hr` and `example-sales` list theirs.
- `--apply` writes a data migration, `apps/web/migrations/<next>_remove-examples-flags.sql` (`remove-<feature>-flags` for a feature), that deletes those keys from `tenant_feature_overrides` and `feature_flags`. It is written as `drizzle-kit generate --custom` would write one (the SQL, its journal entry, a snapshot copying the previous one), so the `pnpm db:generate --name remove-examples` that follows still writes the DROP TABLEs. `pnpm db:migrate` locally, and the deploy's migrate, apply it like any other.
- The plan says so: a "Then writes a migration" section names the file and the flags, and the `pnpm db:migrate` step says it deletes them.
- `docs/CONCEPTS.md` §15, "Known gaps": a key that leaves the registry keeps its rows; `pnpm plugin remove` deletes none.

## How to apply

- If you removed `example-hr` or `example-sales` before this release, their rows may still be in your databases (seeded with `pnpm seed`, or set in `/admin/feature-flags`). To delete them, run `pnpm db:generate --custom --name remove-examples-flags`, put in it:

  ```sql
  DELETE FROM "tenant_feature_overrides" WHERE "flag_key" IN ('example-hr', 'example-sales');--> statement-breakpoint
  DELETE FROM "feature_flags" WHERE "key" IN ('example-hr', 'example-sales');
  ```

  then `pnpm db:migrate`. The rows are inert, so leaving them is harmless.
- If you gave an example of your own a `remove` recipe and it registers flags, list them in its `remove.flags`.

## Conflicts to expect

None.

## Verify

- `pnpm examples remove --all` (the plan only) prints "Then writes a migration" naming `example-hr, example-sales`, while those examples are present.
- `pnpm test --kit kit-tools packages/kit-tools/tests/config/examples-lib.test.ts packages/kit-tools/tests/api/examples-flags.test.ts` passes.
