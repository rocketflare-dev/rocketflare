---
breaking: false
migrations:
  - "domain_grants (one tenant table: which group holds which role in which domain or plugin)"
areas: [api, db, cli, plugin, docs, scripts]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

Domain grants let a group hold `admin` inside one domain or plugin, raising its members for that unit's own subjects only, while `ctx.isAdmin` and every core check keep the tenant role.

- New table `domain_grants(tenant_id, domain, group_id, role)` (`role`: `member | admin`), with `tenantIsolation()`, and migration `0039_kit-domain-grants.sql`.
- The session query reads the grants the person's groups hold; an API key, an MCP token and an agent run's requester read the same rows. The result is `AuthContext.domainRoles`, empty with no grants.
- `buildAbility({ …, domainRoles })` runs each unit's `grants` on the person's role in that unit, and the core matrix on the tenant role, so a grant never reaches a core subject.
- `isAdminLevel(auth, unit?)`: no unit is the tenant answer (every existing call), a unit id reads the grant.
- `RequestCtx`, `DetachedCtx` and `ToolCtx` gain `unitRole` and `isUnitAdmin`; `ctx.role` and `ctx.isAdmin` are unchanged. `ToolRequester` gains an optional `domainRoles`.
- A call into another unit's public function answers the callee's subjects on the callee's grant, through `ctx.can`; it is not gated by the callee's grants.
- `/api/domain-grants` (`manage Group`): `GET` lists units with `dependsOn` and every grant, `PUT /:domain/:groupId { role }` and `DELETE` set and remove one. Contracts in `@rocketflare/shared/domain-grants`.
- `rocketflare groups grants` lists the grants; `@testkit/unit`'s `makeRequestCtx` takes `unitId` and `domainRoles`.
- With no grant rows nothing changes: the ability, the session and every route answer as before.

## How to apply

- Take `packages/shared/src/domain-grants.ts`, `apps/web/src/db/schema/domain-grants.ts`, `apps/web/src/permissions/domains.ts`, `apps/web/src/api/services/domain-grants.ts` and `apps/web/src/api/routes/domain-grants.ts` as they are.
- Add `export * from './domain-grants'` to `apps/web/src/db/schema/index.ts`, then take migration `0039_kit-domain-grants.sql`, or run `pnpm db:generate` and confirm it produces the same single table.
- Take the kit's `apps/web/src/api/auth/sessions.ts`, `middleware/auth.ts`, `middleware/permissions.ts`, `services/member-ability.ts`, `services/mcp/caller.ts`, `api/types.ts`, `permissions/abilities.ts` and `permissions/index.ts` if you have not changed them. Otherwise add the `domain_grants` LATERAL join to `resolveSession`, the `domainGrants` field to `ResolvedMembership` and `TenantAuthInput`, `domainRoles` to `AuthContext` and to each `buildAbility` call, and the per-unit role in `buildAbility`'s unit loop.
- In `apps/web/src/api/index.ts`, mount `['/api/domain-grants', domainGrantsRouter]` after `/api/groups`, and carry each unit mount's id into the mount loop so `unitMiddleware(unitId)` runs after its `authMiddleware`.
- Take `apps/web/src/plugins/api/auth.ts`, `http.ts` and `ai.ts` (the `unitRole` / `isUnitAdmin` fields), `services/agents/tools/index.ts` (`pluginTools` stamps `unitId`) and `services/agents/tools/search-knowledge.ts` (`ToolRequester.domainRoles`, `AgentToolContext.unitId`).
- If a test of your own builds a `RequestCtx`, `DetachedCtx` or `ToolCtx` literal without a cast, add `unitRole` and `isUnitAdmin` to it; take the kit's `apps/web/tests/kit/unit.ts`.
- If your own domain or plugin checks `ctx.isAdmin` for unit-level power and you want grants to count, switch it to `ctx.isUnitAdmin`. Leave it on `ctx.isAdmin` where only a tenant admin should hold that power.
- Take `apps/cli/src/commands/groups.ts` and the `groups grants` command in `apps/cli/src/cli.ts`, and the two `domain_grant.*` lines in `apps/web/src/ui/lib/activity-words.ts`.
- Take `scripts/lib/units.mjs` (`KIT_ROOT_NAMES` gains `domain-grants`, so no domain may take that id) and `scripts/lib/kit-guard-rules.mjs` (the `kit-routes` rule lists `routes/domain-grants.ts`); if you have a domain called `domain-grants`, rename it first.
- Run `node scripts/plugin-api-doc.mjs` and commit `docs/plugin-surface.json` and `docs/plugin-api.md` as it writes them.
- Take `docs/CONCEPTS.md` §1 ("Domain grants") and §20, and the CLAUDE.md files under `apps/web/src/permissions/`, `plugins/`, `api/middleware/` and `db/schema/`, where you have not rewritten them.

## Conflicts to expect

- `apps/web/src/api/auth/sessions.ts`, if you added a LATERAL join of your own → one new join before the feature-flags one → keep yours and add the `dg` join.
- `apps/web/src/permissions/abilities.ts`, if you changed `buildAbility` → its unit loop now picks a role per unit → keep your change and take the loop.
- `apps/web/src/api/index.ts`, if you added core mounts → one new mount and a fourth tuple element → keep yours and take both.

## Verify

- `pnpm db:generate` prints "No schema changes, nothing to migrate" after the migration is in.
- `pnpm test api apps/web/tests/api/domain-grants.test.ts` passes.
- `pnpm test api apps/web/tests/api/rls-coverage.test.ts` passes with `domain_grants` covered.
- `pnpm test config apps/web/tests/config/domain-roles.test.ts apps/web/tests/config/permissions.test.ts` passes.
- `node scripts/plugin-api-doc.mjs --check` prints `✔ the plugin surface is up to date`.
- `pnpm gate` passes.
