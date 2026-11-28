---
breaking: false
migrations: []
areas: [api, ui, plugins, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An identity plugin turned off for an organisation no longer signs anyone in there or holds its SSO requirement, and a unit's switch now invalidates the kit's public-site cache and calls the unit's new `hooks.onUnitToggled`.

- `identityFor(c, id).signIn({ tenantId })` redirects to `/login?error=domain_unavailable` while the plugin is off for that tenant, before it writes a link, account or membership. The login page has copy for the code.
- `SsoRequirement` gains an optional `tenantId`. A claim that names one is dropped while the claiming plugin is off for that tenant, so magic link, OAuth, OIDC and dev login work for its people again, admins included. A claim without `tenantId` stands as before.
- Under `TENANCY_MODE=single`, `GET /auth/methods` leaves out a plugin's login methods while the plugin is off for the one tenant.
- New `ServerPlugin.hooks.onUnitToggled(db, tenantId, enabled, env)`. It runs in `waitUntil` after `PATCH /api/domain-grants/:domain` changes `enabled`, and only when the value changes. It is best-effort: a failure is logged and swallowed. Domains can declare it too.
- The kit's public-site cache key now includes a per-unit switch value, stored in `RATE_LIMIT_KV` under `public-site-switch:<id>` by the new `services/public-site-switch.ts`. A switch of a unit that declares `publicSites.cache` writes a new value, so pages stored before the switch are not served after it. Because the value is per unit, every site of that unit renders again once. KV propagation means this can take about a minute.

## How to apply

- Take these new files as they are: `apps/web/src/api/services/public-site-switch.ts` and `apps/web/tests/api/domain-switch-identity.test.ts`.
- Take the kit's version of each changed core file you have not edited: `apps/web/src/plugins/api/identity.ts`, `plugins/types.ts`, `api/auth/sso-policy.ts`, `api/routes/auth/helpers.ts`, `api/routes/auth/session.ts`, `api/routes/domain-grants.ts`, `api/services/domain-settings.ts`, `api/middleware/public-sites.ts`, `ui/pages/Login.tsx`, and the tests `apps/web/tests/api/domain-access.test.ts` and `public-sites.test.ts`.
- If a plugin in your app owns an SSO connection per organisation, set `tenantId` on its `ssoPolicy` answer. If it keeps its own copy of public pages (KV, a CDN), purge that copy in `hooks.onUnitToggled`.

## Conflicts to expect

None.

## Verify

- `pnpm test api apps/web/tests/api/domain-switch-identity.test.ts apps/web/tests/api/domain-access.test.ts apps/web/tests/api/public-sites.test.ts` passes.
- `pnpm gate` passes.
