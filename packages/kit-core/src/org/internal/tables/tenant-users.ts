/**
 * `tenant_users` — membership: which users belong to which tenant, with what role.
 * Composite PK `(tenant_id, user_id)`; `tenant_id` first so the PK index doubles as the
 * "members of this tenant" index.
 *
 * Roles: the kit's `owner` / `admin` / `member` and any role the app adds (`contracts.roles`) are
 * assignable; `support` is minted only by a global admin entering an org from `/admin` —
 * admin-equivalent, a REAL visible membership row rather than a hidden bypass, and not counted
 * among the organisation's people (`countsAsMember`). Stored as plain text with no constraint
 * (never a pg enum or a CHECK: table definitions are the same in every app, the role set is each
 * app's), validated against the app's roles at write time; a stored role the app no longer
 * declares builds the empty ability.
 *
 * `source`: `manual` (every kit path) or `idp` — managed by the OIDC issuer under
 * `OIDC_MANAGED_TENANCY` (`identity/idp/internal/idp-tenancy.ts`): reconciled from its claims on
 * each sign-in and changed by its identity events. An `idp` row is read-only in the app (409
 * `idp_managed`) and is deleted when its org leaves the claims. Text + TS enum, like `role`.
 * `idpSyncedAt` is when the issuer last spoke about the row (sign-in or event `occurredAt`); an
 * older event is skipped, so events apply in any order.
 */
import type { MembershipRole as SharedMembershipRole } from '@rocketflare/kit-contracts/org/tenants'
import { relations } from 'drizzle-orm'
import { index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenantRef } from '../../../db/internal/columns'
import { tenantIsolation } from '../../../db/internal/rls'
import { users } from '../../../identity/tables/users'
import { tenants } from '../../tables/tenants'

/** A role a membership row holds: the app's roles (`RegisteredRole`). */
export type MembershipRole = SharedMembershipRole
export const MEMBERSHIP_SOURCES = ['manual', 'idp'] as const
export type MembershipSource = (typeof MEMBERSHIP_SOURCES)[number]

export const tenantUsers = pgTable(
  'tenant_users',
  {
    tenantId: tenantRef(tenants),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<MembershipRole>().notNull().default('member'),
    source: text('source', { enum: MEMBERSHIP_SOURCES }).notNull().default('manual'),
    idpSyncedAt: timestamp('idp_synced_at', { withTimezone: true }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    /** Who invited / added this member; NULL for the founding owner and auto-joins. */
    invitedByUserId: uuid('invited_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
  },
  table => [
    primaryKey({ columns: [table.tenantId, table.userId] }),
    // Session resolution: "all memberships of this user", oldest first.
    index('tenant_users_user_idx').on(table.userId, table.joinedAt),
    // Members list filtered by role (owners for ownership checks).
    index('tenant_users_tenant_role_idx').on(table.tenantId, table.role),
    // The members page, oldest first.
    index('tenant_users_tenant_joined_idx').on(table.tenantId, table.joinedAt),
    tenantIsolation('tenant_users'),
  ]
)

export const tenantUsersRelations = relations(tenantUsers, ({ one }) => ({
  tenant: one(tenants, { fields: [tenantUsers.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [tenantUsers.userId], references: [users.id] }),
}))

export type TenantUser = typeof tenantUsers.$inferSelect
export type NewTenantUser = typeof tenantUsers.$inferInsert
