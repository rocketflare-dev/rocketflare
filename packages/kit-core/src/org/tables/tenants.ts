/**
 * `tenants` — the organisation every domain row hangs off. The one table whose tenant
 * key is its own primary key, so its policy is `tenantIsolation('tenants', sql\`id\`)`.
 * `many()` relations live in `relations.ts` — importing dependents here would be circular
 * (`tenantRef(tenants)` is evaluated eagerly at module load).
 *
 * `status` lets a global admin suspend an org — the auth middleware then answers 403
 * `tenant_suspended`. `seedDataCreated` + `lastAccessedAt` are the demo-tenant lifecycle: a cron
 * may purge demo data from idle tenants.
 *
 * `externalOrgId` is the id of the organisation this tenant mirrors at the OIDC issuer under
 * `OIDC_MANAGED_TENANCY` — the key the sign-in reconcile and identity events find the tenant by.
 * Unique; NULL for every tenant the app made itself. `idpSyncedAt` is when the issuer last said
 * what the tenant is called (a sign-in's claims or an event's `occurredAt`): an older event is
 * stale and skipped, so events apply in any order.
 */
import { sql } from 'drizzle-orm'
import { boolean, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { timestamps } from '../../db/internal/columns'
import { tenantIsolation } from '../../db/internal/rls'

export const tenantStatusEnum = pgEnum('tenant_status', ['active', 'suspended'])

export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    /** URL-safe identifier (`slugSchema` in `@rocketflare/kit-contracts/org/tenants`). */
    slug: text('slug').notNull().unique(),
    status: tenantStatusEnum('status').notNull().default('active'),
    externalOrgId: text('external_org_id').unique(),
    idpSyncedAt: timestamp('idp_synced_at', { withTimezone: true }),
    /** True once demo/seed rows were generated for this tenant (`pnpm seed`, onboarding). */
    seedDataCreated: boolean('seed_data_created').notNull().default(false),
    /** Touched (fire-and-forget) by the auth middleware; drives idle-tenant housekeeping. */
    lastAccessedAt: timestamp('last_accessed_at', { withTimezone: true }),
    ...timestamps(),
  },
  () => [tenantIsolation('tenants', sql`id`)]
)

export type Tenant = typeof tenants.$inferSelect
export type NewTenant = typeof tenants.$inferInsert
