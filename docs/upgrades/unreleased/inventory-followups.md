---
breaking: false
migrations:
  - "new tenant table autonomy_limits (tenant_id, scope, key, max_autonomy, updated_by_user_id), primary key (tenant_id, scope, key), tenant isolation policy"
areas: [api, shared, ui, db, cli, docs]
touches_surfaces: [threat-model]
requires_surfaces: []
manual: false
---

## What changed

An organisation's admin can now lower an agent's or a unit's autonomy tier, and the unit inventory lists each unit's public functions and who calls them.

- New tenant table `autonomy_limits` (`tenantIsolation()`), one row per (tenant, `agent` | `domain`, key). `PUT|DELETE /api/agents/autonomy-limits/:scope/:key` (admin+, `manage Group`) sets or removes `{ maxAutonomy: 'approve' | 'suggest' }`. A value above the agent's own `maxAutonomy` is 400 `autonomy_above_ceiling`, an unknown target is 404 `autonomy_target_not_found`, and removing a limit that does not exist is 404 `autonomy_limit_not_found`.
- At run time, before each attempt, the lower of the agent's limit and its unit's applies. `approve` makes every write or egress tool in the agent's journaled loops ask a person on every call (`tightenTools`). `suggest` refuses such a loop before its first turn with `agent_autonomy_exceeded` and `details.limitedBy: 'organisation'`.
- Every change writes an `autonomy.changed` audit row (`{ scope, key, from, to }`) in the same transaction, plus an `autonomy_limit.set|removed` activity row.
- The inventory carries `tenantMaxAutonomy` on each unit and each agent, and `publicFunctions: [{ name, callers }]` on each unit. Settings → Domains edits the limits and lists the public functions. `rocketflare agents inventory` prints both.
- `node scripts/unit-doors.mjs` writes `apps/web/src/units/public-functions.json`, using the boundary check's own parser (`publicFunctions` in `scripts/lib/units.mjs`). The inventory serves that file, and `tests/config/units.test.ts` fails when it is stale. The core guard seals the file.
- `docs/THREAT-MODEL.md` gains sections on domains, grants, access, the kill switch, budgets and agent governance, including the surfaces that are documented as ungated.

## How to apply

- With `apps/web/src/db/schema/autonomy-limits.ts` and its line in `db/schema/index.ts` ported, run `pnpm db:generate --name kit-autonomy-limits`, then `pnpm db:migrate`.
- Check `apps/web/src/units/public-functions.json` lists your own domains' `definePublic` functions, not the kit's examples. `kit:upgrade --apply` regenerates it after a clean apply; if it warned that `node scripts/unit-doors.mjs` failed, run that after `pnpm install` and commit the file. Run it again whenever a `public.ts` or an import of one changes.
- Your `docs/THREAT-MODEL.md` is your own: read the kit's new sections in the diff and copy the parts that apply to your app.

## Conflicts to expect

- `apps/web/src/api/services/agents/runtime.ts` → the journal's `admit` and `auditTools` now take the organisation's limit (`tenantAutonomyFor`, `tightenTools`) → keep both beside your own changes.
- `apps/web/src/ui/pages/settings/UnitInventory.tsx` → a limit select per unit and per agent, and a public-functions table → keep both beside your own changes.

## Verify

- `pnpm test api apps/web/tests/api/autonomy-limits.test.ts` passes.
- `pnpm test config apps/web/tests/config/units.test.ts` passes.
- `pnpm gate` passes.
