/**
 * `team_invitations` — an email invited into a tenant with a role. The invite URL
 * carries a random token; only its SHA-256 is stored. Lifecycle is three nullable timestamps
 * (accepted / revoked / expired-by-clock) rather than a status column that can drift from them.
 *
 * The partial unique index is the "one pending invitation per address per tenant" rule, enforced
 * without a read-then-insert race.
 */
import type { TenantRole } from '@rocketflare/shared/tenants'
import { relations, sql } from 'drizzle-orm'
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { tenantRef } from './_helpers'
import { tenantIsolation } from './rls'
import { tenants } from './tenants'
import { users } from './users'

/**
 * The kit's three assignable roles — `support` is deliberately absent (minted only via /admin).
 *
 * @deprecated Use the app's assignable roles (`contracts.roles.assignableRoleSchema`): an app may
 * add its own, and `role` is stored as plain text with no constraint, so it holds them.
 */
export const INVITATION_ROLES = ['owner', 'admin', 'member'] as const
/** A role an invitation may give: the app's assignable roles (`TenantRole`). */
export type InvitationRole = TenantRole

export const teamInvitations = pgTable(
  'team_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: tenantRef(tenants),
    /** Lower-cased at write time; the unique index lowers it again regardless. */
    email: text('email').notNull(),
    // Plain text, no constraint: the app's roles (`contracts.roles`) are validated at write time.
    role: text('role').$type<InvitationRole>().notNull().default('member'),
    tokenHash: text('token_hash').notNull().unique(),
    invitedByUserId: uuid('invited_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** When the invitation email last went out: the resend cooldown is measured from here. */
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('team_invitations_pending_email_idx')
      .on(table.tenantId, sql`lower(${table.email})`)
      .where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
    // "Pending invitations for this address" across tenants (login prologue banner).
    index('team_invitations_email_idx').on(sql`lower(${table.email})`),
    tenantIsolation('team_invitations'),
  ]
)

export const teamInvitationsRelations = relations(teamInvitations, ({ one }) => ({
  tenant: one(tenants, { fields: [teamInvitations.tenantId], references: [tenants.id] }),
  invitedBy: one(users, { fields: [teamInvitations.invitedByUserId], references: [users.id] }),
}))

export type TeamInvitation = typeof teamInvitations.$inferSelect
export type NewTeamInvitation = typeof teamInvitations.$inferInsert
