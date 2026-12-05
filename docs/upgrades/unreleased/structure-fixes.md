---
breaking: false
migrations: []
areas: [api, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Some kit modules now have one home and one public name, with no change in behaviour, and the longest guidance files are split along their topics.

- `hasFeature` has one definition, `@rocketflare/kit-core/features/flags`, taking the auth object (`hasFeature(auth, 'x')`). `@rocketflare/kit-sdk/auth` and `@/plugins/api` re-export it, so a plugin's import is unchanged.
- `requireMultiTenant` is imported from `@rocketflare/kit-core/org/tenancy`; kit-core's `http/route-helpers` no longer re-exports it.
- `escapeLike`, `containsPattern` and `prefixPattern` are now exported by `@rocketflare/kit-sdk/db` and `@/plugins/api`, so a plugin uses the kit's escape instead of writing its own.
- `FILE_SCOPES` is defined once, in `@rocketflare/kit-contracts/files`; the `files` table imports it from there. The schema is unchanged: `pnpm db:generate` writes nothing.
- The audit record's nightly prune moved from kit-agents `runs/sweeps.ts` to `governance/audit-retention.ts`. It runs on the same cron.
- Guidance: the UI half of `apps/web/src/plugins/KIT.md` is now `.claude/rules/kit/plugin-ui.md`. `.claude/rules/kit/testing.md` is split into `testing.md`, `testing-api.md` and `testing-plugins.md`. kit-core's table registry is now `packages/kit-core/src/db/TABLES.md`.
- Comments in the kit packages name modules by their current paths, without decision numbers.

## How to apply

- Take the kit packages whole.
- In the copy's own code, replace any import of `requireMultiTenant` from `@rocketflare/kit-core/http/route-helpers` with one from `@rocketflare/kit-core/org/tenancy`.
- If the copy calls `hasFeature(auth.features, name)`, change the call to `hasFeature(auth, name)`.
- Take `apps/web/src/plugins/KIT.md` and the three `testing*.md` rules together with the new `plugin-ui.md`.

## Conflicts to expect

None expected. A copy's own `CLAUDE.md` beside `apps/web/src/plugins/KIT.md` is left as it is.

## Verify

- `pnpm typecheck` passes.
- `pnpm db:generate` reports no schema changes.
- `pnpm test config` passes.
