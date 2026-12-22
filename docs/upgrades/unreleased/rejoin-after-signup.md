---
breaking: false
migrations:
  - "tenant_departures (tenant_id, user_id, how, departed_at, timestamps): a person's membership of an organisation ended, one row per tenant and user, cascading with both, with tenant isolation"
areas: [api, db, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-core/./db/client#CoreSchema
    change: compatible
---

## What changed

Under single tenancy with open sign-up, an existing account with no membership joins the one organisation at sign-in, as a new account would, unless it left or was removed.

- A new kit-core table, `tenant_departures`, records that a membership ended: an admin removed the person (`removed`), they left (`left`), or the identity provider took the membership away (`idp_removed`). A global admin's `support` row writes none.
- `admitUser` joins a returning member-less account to the tenant through `onNoTenant` when `TENANCY_MODE=single`, `SIGNUP_MODE=open`, the tenant exists, the address passed `ALLOWED_EMAIL_DOMAINS`, the issuer did not admit it, it holds no pending invitation, and it has no departure there and no `TenantMember` activity from before departures were recorded. `/auth/dev-login` refuses the same people. Before, it waited on `/pending` until an admin acted.
- A departure is never cleared: an invitation, an approved access request or the issuer makes the person a member again, and the next membership to end rewrites the row. Deleting the user deletes their departures.

## How to apply

- Run `pnpm db:generate` then `pnpm db:migrate`: the migration creates `tenant_departures` with its row-level security policy. <!-- applies: always -->
- Optionally, record the people who left or were removed before this release as departures. Sign-in already refuses them while the activity log holds a `TenantMember` row about them; the backfill keeps them out once that log is pruned. After the table's migration, run `pnpm db:generate --custom --name kit-tenant-departures-backfill`, put in it the SQL below, then `pnpm db:migrate`. It takes each member-less account's latest `TenantMember` activity in an organisation as its departure:

  ```sql
  INSERT INTO "tenant_departures" ("tenant_id", "user_id", "how", "departed_at")
  SELECT DISTINCT ON (e."tenant_id", u."id")
    e."tenant_id",
    u."id",
    CASE
      WHEN e."type" = 'member.removed' AND e."metadata"->>'self' = 'true' THEN 'left'
      WHEN e."type" = 'member.removed' AND e."metadata"->>'via' = 'idp' THEN 'idp_removed'
      ELSE 'removed'
    END,
    e."created_at"
  FROM "activity_events" e
  JOIN "users" u ON u."id"::text = e."subject_id"
  WHERE e."subject_type" = 'TenantMember'
    AND e."tenant_id" IS NOT NULL
    AND e."type" NOT IN ('support.entered', 'support.left')
    AND NOT EXISTS (
      SELECT 1 FROM "tenant_users" m WHERE m."tenant_id" = e."tenant_id" AND m."user_id" = u."id"
    )
  ORDER BY e."tenant_id", u."id", e."created_at" DESC
  ON CONFLICT DO NOTHING;
  ```

  <!-- applies: info -->
- An app that edited `packages/kit-core/src/identity/admission.ts` so a returning member-less account joins unless `activity_events` holds a `TenantMember` row for it drops that edit and takes the kit's `admitUser`: the kit's rule refuses the same people, and records every later departure in `tenant_departures`, which no retention prunes. Delete the note about the edit from the app's `CLAUDE.md`, and keep or adapt the app's tests of the rule. <!-- applies: grep packages/kit-core/src/identity/admission.ts activityEvents -->
- An app that ends a membership in its own code (a `DELETE` on `tenant_users` outside the kit's services) writes the departure in the same transaction, with `tenantDepartures` from `@rocketflare/kit-core/schema`. <!-- applies: grep apps/web/src/**/*.ts delete\(tenantUsers\) -->

## Conflicts to expect

- `packages/kit-core/src/identity/admission.ts` → `admitUser` gains `joinsOnReturn` for an existing account → take the kit's, then re-make any other edit of the app's.
- `packages/kit-core/src/org/members.ts` → `removeMember` writes a departure in its transaction → take the kit's.
- `packages/kit-core/src/identity/sign-in/dev-login.ts` → a member-less person who left the single tenant or was removed is not joined again → take the kit's.
- `packages/kit-core/src/identity/idp/internal/idp-tenancy.ts` → removing an `idp` membership writes a departure → take the kit's.

## Verify

- `pnpm test --kit kit-core packages/kit-core/tests/api/security/rejoin-after-signup.test.ts` passes.
- `pnpm gate` passes.
