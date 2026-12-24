/**
 * `magic_link_tokens` — one-time email login tokens. Only the SHA-256 of the token is
 * stored; `consumedAt` makes a link single-use and `expiresAt` bounds it. Keyed by email, not
 * user: the user row may not exist yet (invite-only / open sign-up decide that at verify time).
 *
 * The `intent_…` columns are an external person's link (`identity/sign-in/site-links.ts`):
 * all null on an ordinary sign-in link, and set together on one that works on one public site host,
 * for one organisation. Its `token_hash` carries a prefix no hash has, so neither kind of link is
 * ever found by the other's lookup, a Worker version from before these columns included.
 *
 * Pre-tenant infrastructure: in `RLS_REVOKED_TABLES`, which is why the organisation's column is not
 * called `tenant_id`: a table with one carries a policy.
 */
import { sql } from 'drizzle-orm'
import { check, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenants } from '../../org/tables/tenants'
import { users } from './users'

/** `register`: a person's own request to join; `invite`: somebody asked them; `sign_in`: a return. */
const SITE_LINK_KINDS = ['register', 'invite', 'sign_in'] as const

export const magicLinkTokens = pgTable(
  'magic_link_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Lower-cased at write time. */
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    /** Relative path to land on after verification (validated by `redirectToSchema`). */
    redirectTo: text('redirect_to'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Null on an ordinary sign-in link, whose other `intent_…` columns are null too. */
    intentKind: text('intent_kind', { enum: SITE_LINK_KINDS }),
    /** The one public site host the link works on. */
    intentHost: text('intent_host'),
    intentTenantId: uuid('intent_tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    /** The external role to join with, and the plugin that offers it; null on a `sign_in`. */
    intentRole: text('intent_role'),
    intentPluginId: text('intent_plugin_id'),
    /** Who sent an `invite`, whose standing is checked again when it is used. */
    intentInvitedByUserId: uuid('intent_invited_by_user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    /** The role they held when they did. */
    intentInvitedAs: text('intent_invited_as'),
    /** What an `invite` says it is for, cleaned (`sign-in/invitation-description.ts`). Cleared on use. */
    intentDescription: text('intent_description'),
    /** What the person typed when they registered, for the plugin: untrusted. Cleared on use. */
    intentProfile: jsonb('intent_profile').$type<Record<string, unknown>>(),
    /** SHA-256 of what the registering browser alone was handed: only it brings the profile along. */
    intentProfileNonceHash: text('intent_profile_nonce_hash'),
  },
  table => [
    // Rate-limit "how many links did this address request lately" and expiry sweeps.
    index('magic_link_tokens_email_idx').on(table.email, table.createdAt),
    index('magic_link_tokens_expires_idx').on(table.expiresAt),
    // An organisation's outstanding links: ended with a membership, and by the cascades.
    index('magic_link_tokens_intent_idx')
      .on(table.intentTenantId, table.intentInvitedByUserId)
      .where(sql`${table.intentKind} IS NOT NULL`),
    // Half an intent would be a link with no organisation, or an ordinary one with a role.
    check(
      'magic_link_tokens_intent_check',
      sql`CASE ${table.intentKind}
        WHEN 'sign_in' THEN num_nulls(${table.intentHost}, ${table.intentTenantId}) = 0 AND num_nonnulls(${table.intentRole}, ${table.intentPluginId}, ${table.intentInvitedByUserId}, ${table.intentInvitedAs}, ${table.intentProfile}, ${table.intentProfileNonceHash}) = 0
        WHEN 'register' THEN num_nulls(${table.intentHost}, ${table.intentTenantId}, ${table.intentRole}, ${table.intentPluginId}) = 0 AND num_nonnulls(${table.intentInvitedByUserId}, ${table.intentInvitedAs}) = 0 AND (${table.intentProfile} IS NULL OR ${table.intentProfileNonceHash} IS NOT NULL)
        WHEN 'invite' THEN num_nulls(${table.intentHost}, ${table.intentTenantId}, ${table.intentRole}, ${table.intentPluginId}, ${table.intentInvitedByUserId}, ${table.intentInvitedAs}) = 0 AND num_nonnulls(${table.intentProfile}, ${table.intentProfileNonceHash}) = 0
        ELSE num_nonnulls(${table.intentKind}, ${table.intentHost}, ${table.intentTenantId}, ${table.intentRole}, ${table.intentPluginId}, ${table.intentInvitedByUserId}, ${table.intentInvitedAs}, ${table.intentProfile}, ${table.intentProfileNonceHash}) = 0
      END`
    ),
    check(
      'magic_link_tokens_description_check',
      sql`${table.intentDescription} IS NULL OR ${table.intentKind} IS NOT DISTINCT FROM 'invite'`
    ),
  ]
)

export type MagicLinkToken = typeof magicLinkTokens.$inferSelect
export type NewMagicLinkToken = typeof magicLinkTokens.$inferInsert
