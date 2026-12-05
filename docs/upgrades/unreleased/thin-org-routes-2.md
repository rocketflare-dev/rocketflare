---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The members, invitations, tenant, tenants, me, access-request and admin routes are now thin: their permission, owner, global-admin, tenancy-mode and session checks, locks, activity rows and nudges moved into services, with behaviour unchanged.

- `apps/web/src/api/services/members.ts`: `listMembers` now takes `({ db, tenantId, auth }, query)` and asserts `read TenantMember`; `changeMemberRole` and `removeMember` assert `manage TenantMember` from `input.actor.ability`, then take `targetUserId` as the RAW path id (404 `Not found: userId` after the 403). Its tables are imported from `db/schema/<table>.ts`.
- New `apps/web/src/api/services/invitation-admin.ts` (`listInvitationsAs`, `listMyPendingInvitations`, `inviteMemberAs`, `bulkInviteAs`, `resendInvitationAs`, `revokeInvitationAs`): `read` / `manage Invitation`, the raw `:id`, the four activity rows through `defer`, the nudges.
- New `apps/web/src/api/services/tenant-admin.ts` (`getCurrentTenant`, `updateCurrentTenant`, `deleteCurrentTenant`, `deleteTenantConfirmed`, `getCurrentTenantSettings`, `updateCurrentTenantSettings`, `listMyTenants`, `createTenantAs`, `assertOwner`): the admin-level and owner checks, the 409 `idp_managed` slug, the slug confirmation, the `tenant:delete:<id>` and `tenant:create:<userId>` locks (handed `kv: RATE_LIMIT_KV`), an API key's one-organisation list, the selection after a create.
- New `apps/web/src/api/services/profile.ts` (`getMyProfile`, `updateMyProfile`, `getMyPreferences`, `updateMyPreferences`) for `/api/me`; `services/auth.ts` gains `requestAccessAs` for `POST /api/access-requests`.
- New `apps/web/src/api/services/admin-console.ts`: every `/api/admin/*` operation as an `…As` function that asserts the global-admin flag itself first (`assertGlobalAdmin`, 403 `Global admin access required`), so a router remounted without `globalAdminMiddleware` exposes nothing; then `requireMultiTenant`, `requireFeatureKey`, the raw ids, the self-block and single-mode rollout refusals and the `features.changed` nudges. Support enter/leave take `refreshAuth`.
- `assertAccountSession` (`apps/web/src/api/auth/api-key-session.ts`) is the API-key refusal `withAccountAuth` raises; the account services assert it too. `requireMultiTenant` moved to `apps/web/src/api/utils/core/tenancy.ts` and is re-exported from `utils/routes/route-helpers.ts`.
- New service-level tests: `apps/web/tests/api/org-admin-rules.test.ts` and `apps/web/tests/api/admin-console-rules.test.ts`.

## How to apply

- Take the kit's new `apps/web/src/api/services/invitation-admin.ts`, `tenant-admin.ts`, `profile.ts`, `admin-console.ts` and `apps/web/src/api/utils/core/tenancy.ts`, and the kit's new `apps/web/tests/api/org-admin-rules.test.ts` and `admin-console-rules.test.ts`, unchanged.
- Take the kit's changes to `apps/web/src/api/services/members.ts`, `apps/web/src/api/services/auth.ts`, `apps/web/src/api/auth/api-key-session.ts` and `apps/web/src/api/utils/routes/route-helpers.ts`. If the copy calls `listMembers(db, tenantId, query)` anywhere else, change it to `listMembers({ db, tenantId, auth }, query)`; a caller of `changeMemberRole` / `removeMember` other than the members route now needs an `actor` whose ability holds `manage TenantMember`.
- If the copy has not edited `apps/web/src/api/routes/members.ts`, `invitations.ts`, `tenant.ts`, `tenants.ts`, `me.ts`, `access-requests.ts` or `admin.ts`, take the kit's version of each unedited file unchanged.
- If the copy has edited one of those routes, keep its edits and make each kit handler call the service the kit's handler now calls, passing `auth` from `withAuthAndDb(c)` / `withAuth(c)` / `withAccountAuth(c)` and each raw path id as `c.req.param(…)` rather than `uuidParam`; pass `jobs: c.env.JOBS_QUEUE`, `kv: c.env.RATE_LIMIT_KV`, `env: c.env`, `defer`, `realtime` and, for support enter/leave, `() => resolveCookieAuth(c)` where the kit's handler does. Delete the handler's `guardPermission`, `guardOwner`, `isAdminLevel`, `requireMultiTenant`, slug confirmation, `operationLock`, `recordActivity`, `nudge` and drizzle calls once the service makes them. Keep `globalAdminMiddleware` on `/api/admin/*`.

## Conflicts to expect

- `apps/web/src/api/routes/members.ts`, `invitations.ts`, `tenant.ts`, `tenants.ts`, `me.ts`, `access-requests.ts`, `admin.ts` → handler bodies were replaced by service calls → keep the copy's own handlers and extra checks, and call the kit's service for each rule instead of the copy's copy of it.
- `apps/web/src/api/services/members.ts` → `listMembers`'s signature and the raw `targetUserId` → keep both sides' other edits, take the kit's signatures.
- `apps/web/src/api/utils/routes/route-helpers.ts` → `withAccountAuth` calls `assertAccountSession` and `requireMultiTenant` is re-exported → take the kit's.

## Verify

- `pnpm test api apps/web/tests/api/org-admin-rules.test.ts apps/web/tests/api/admin-console-rules.test.ts apps/web/tests/api/members.test.ts apps/web/tests/api/invitations.test.ts apps/web/tests/api/tenants.test.ts apps/web/tests/api/admin.test.ts apps/web/tests/api/feature-flags.test.ts apps/web/tests/api/access-requests.test.ts apps/web/tests/api/security/tenant-creation.test.ts apps/web/tests/api/security/api-key-account-scope.test.ts` passes.
- `grep -nE "drizzle-orm|guardPermission|guardOwner|isAdminLevel|requireMultiTenant|operationLock" apps/web/src/api/routes/members.ts apps/web/src/api/routes/invitations.ts apps/web/src/api/routes/tenant.ts apps/web/src/api/routes/tenants.ts apps/web/src/api/routes/me.ts apps/web/src/api/routes/admin.ts` prints nothing.
- `pnpm gate` passes.
