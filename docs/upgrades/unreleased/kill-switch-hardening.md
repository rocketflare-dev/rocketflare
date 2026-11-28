---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: true
---

## What changed

The kill switch no longer depends on each author remembering a line: public functions, cron tasks and public mounts now refuse while their unit is turned off for an organisation.

- `definePublic(unitId, fn)` in `@/plugins/api` wraps a function other units call. It answers 404 `domain_unavailable` while the unit is off for the caller's organisation, then runs `fn`. The boundary check (`scripts/lib/units.mjs`) FAILS any function a domain's `public.ts` exports without it. Types, constants, classes and re-exports from the shared contracts are exempt, and `export *` of a local module fails. On a plugin's server entry the same reading is only a WARNING for now, so no published plugin breaks.
- The config test also checks at runtime that each `public.ts` function was wrapped for its own domain's id.
- `perTenantTask(name, fn)` in `@/plugins/api` is a cron task the kit runs once per organisation, never for one where the unit is off. A task that must span every organisation (a cleanup, one statement over every tenant) is a plain `run` marked `allTenants: true` and receives `ctx.tenantsOff` as before. The config test fails a domain's task that is neither and warns on a plugin's.
- Public mounts: the host stamps the unit on `/api/hooks/<id>` and on a plugin's public site. `publicCtx(c).requireOn(tenantId)` (new), `memberCan` and every `provisionFor(…)` method that takes a `tenantId` answer 404 `domain_unavailable` while that unit is off there. An identity plugin turned off for an organisation therefore also stops its SCIM provisioning there.
- Not gated, and documented: a public mount's door and a public site's cache hit (no organisation is known yet), login methods, `ssoPolicy` and tenant hooks.
- Made explicit: an organisation that never chose an access mode follows the unit's declared default (`defineDomain({ access })`), so changing that default in code changes it for every such organisation at the next deploy. To pin an organisation, save its mode in Settings → Domains first.

## How to apply

- Take `apps/web/src/api/services/domain-switch.ts` (`definePublic`, `publicUnitOf`), the new `apps/web/src/api/services/tenant-tasks.ts`, `scheduled.ts` (`perTenant` / `allTenants` on `ScheduledTask`), `plugins/api/jobs.ts` (`perTenantTask`, `TenantCronCtx`), `plugins/api/public.ts` (`unitId`, `requireOn`, `memberCan`), `plugins/api/identity.ts`, `plugins/api/auth.ts`, `plugins/api/index.ts`, `api/middleware/public-mounts.ts` and `public-sites.ts`. Then run `node scripts/plugin-api-doc.mjs`.
- Take `scripts/lib/units.mjs` and `units.d.mts`, and the kit's `apps/web/tests/config/units.test.ts`.
- In each of your domains' `public.ts`, turn every exported function into `export const name = definePublic('<your id>', async (caller, …) => { … })` and delete its `await requireUnitOn(…)` line, as `example-hr`'s `whoIsOnLeave` now is. Move a helper that needs no tenant to the domain's shared contracts. Replace an `export * from './…'` with named exports.
- For each domain cron task, choose one of two forms. If it loops over organisations, rewrite it as `perTenantTask('<id>.name', async ctx => { … ctx.tenantId … })`. If it must touch every organisation, add `allTenants: true` with a comment saying why.
- Plugin authors: the same steps clear the warnings now printed for your server entry's unwrapped functions (by `pnpm plugin check` and the config test) and for your plain cron tasks (by the config test, `tests/config/units.test.ts`, only). In a public mount handler, call `await ctx.requireOn(tenantId)` once the request has proved its organisation.
- If you rely on a domain's declared access default, save the mode in Settings → Domains for the organisations that must keep it before you change the default in code.

## Conflicts to expect

- A hand-written fake `PublicCtx` → add `unitId: undefined` and `requireOn: async () => {}`.
- A test that called a public function's `requireUnitOn` line directly → call the wrapped function instead; it refuses the same way.

## Verify

- `pnpm test config apps/web/tests/config/units.test.ts` passes, with no `fail` for your domains.
- `pnpm test api apps/web/tests/api/domain-access.test.ts apps/web/tests/api/domains-untouched.test.ts` passes.
- `pnpm gate` passes.
