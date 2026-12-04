---
breaking: false
migrations: []
areas: [api, ui, shared, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A member whose selected organisation is suspended can now switch to another instead of being locked out, and signing out deletes the session even for a blocked person or a suspended organisation.

- `POST /auth/select-tenant` refuses a suspended organisation with 403 `tenant_suspended` and leaves the session's selection unchanged (`selectSessionTenant` in `api/auth/session-actions.ts`).
- A session whose selected organisation is suspended later answers `GET /auth/session` with 200, `tenant: null`, no permissions and the new optional `suspendedTenant` (`sessionResponseSchema`), and may still call `POST /auth/select-tenant` to an active membership. Both routes read the session through the new `resolveCookieAuthAllowingSuspended` (`api/middleware/auth.ts`); every other route still answers 403 `tenant_suspended`.
- A fresh sign-in selects the oldest ACTIVE membership, and falls back to a suspended one only when there is no other (`defaultTenantFor` in `api/services/auth.ts`).
- `/select-tenant` says which organisation is suspended, disables that row and offers the others, in single mode too (`useAuth().suspendedTenant`).
- `POST /auth/logout` deletes the session by the cookie's token (`deleteSessionByToken` in `api/auth/sessions.ts`) instead of through the resolved auth context, which a blocked person or a suspended organisation refused — so their session row used to survive sign-out until it expired. `signOut(deps, jar)` lost its third argument.

## How to apply

- Take the kit's `packages/shared/src/auth.ts` `suspendedTenant` field on `sessionResponseSchema`, and the kit's `packages/kit-core/src/http/middleware/auth.ts` (`resolveCookieAuthAllowingSuspended`, `SuspendedSelection`), `packages/kit-core/src/identity/sessions/session-actions.ts` (`selectSessionTenant`), `apps/web/src/api/routes/auth/session.ts` and `packages/kit-core/src/identity/admission.ts` (`defaultTenantFor`, the `options` argument of `buildSessionResponse`).
- If the copy rewrote `apps/web/src/api/routes/auth/session.ts`, make its `GET /auth/session` and `POST /auth/select-tenant` handlers read the session with `resolveCookieAuthAllowingSuspended(c)` instead of `resolveCookieAuth(c)`, and pass `{ suspendedTenantId: resolved.suspendedTenant?.id ?? null }` as the fourth argument of `buildSessionResponse` in `GET /auth/session`. Never use `resolveCookieAuthAllowingSuspended` in any other route.
- Take the kit's `packages/kit-ui/src/hooks/useAuth.tsx` (`suspendedTenant` on the context value) and `apps/web/src/ui/pages/SelectTenant.tsx`; a copy that restyled `SelectTenant.tsx` keeps its styling and adds the suspended notice, the disabled suspended row and the single-mode branch.
- Take the kit's `packages/kit-core/src/identity/sessions/internal/sessions.ts` `deleteSessionByToken` and the kit's `signOut` in `packages/kit-core/src/identity/sessions/session-actions.ts`. If the copy rewrote `apps/web/src/api/routes/auth/session.ts`, make its `POST /auth/logout` handler call `signOut(deps, cookieJar(c))` with no auth argument and drop its `resolveCookieAuth(c).catch(() => null)` line.
- In a test that asserted `GET /auth/session` answers 403 for a session whose selected organisation is suspended, assert 200 with `tenant: null` and `suspendedTenant` instead; a tenant route on the same session still answers 403 `tenant_suspended`.

## Conflicts to expect

- `packages/kit-core/src/http/middleware/auth.ts` → `resolveCookieAuth` now wraps a private `resolveCookie(c, token, mode)` → keep the copy's own additions inside `resolveCookie`.
- `apps/web/src/ui/pages/SelectTenant.tsx` → suspended notice and row state added → keep the copy's layout, take the new branches.

## Verify

- `pnpm test api packages/kit-core/tests/api/auth-session.test.ts packages/kit-core/tests/api/admin.test.ts` passes.
- `pnpm test ui apps/web/tests/ui/select-tenant.test.tsx` passes.
- `pnpm gate` passes.
