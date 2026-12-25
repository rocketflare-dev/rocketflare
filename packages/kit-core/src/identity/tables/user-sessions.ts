/**
 * `user_sessions` — DB-backed cookie sessions. The cookie carries a random token; only its
 * SHA-256 (`tokenHash`) is stored, so a database read never yields a usable credential.
 * `selectedTenantId` IS the current-tenant mechanism: the auth middleware resolves the
 * membership for it, falling back to the oldest membership when it is stale.
 *
 * Pre-tenant infrastructure: in `RLS_REVOKED_TABLES` (no policy, app role has no grants).
 */
import { relations } from 'drizzle-orm'
import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenants } from '../../org/tables/tenants'
import { users } from './users'

export const userSessions = pgTable(
  'user_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** SHA-256 hex of the cookie token (`hashToken` in crypto/internal/hash.ts). */
    tokenHash: text('token_hash').notNull().unique(),
    selectedTenantId: uuid('selected_tenant_id').references(() => tenants.id, {
      onDelete: 'set null',
    }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * The latest `expiresAt` may slide to, however active the session. NULL = no cap; an OIDC
     * sign-in under `OIDC_MANAGED_TENANCY` stores sign-in + `OIDC_SESSION_MAX_AGE_DAYS`, so the
     * person signs in again and is reconciled from fresh claims.
     */
    maxExpiresAt: timestamp('max_expires_at', { withTimezone: true }),
    /**
     * Set on an external person's session: the one public site host it works on
     * (`../sessions/internal/site-sessions.ts`), for the organisation in `selectedTenantId`, which
     * nothing changes. Its `tokenHash` is `site:<hash>`, so the app's own lookup never finds it.
     */
    siteHost: text('site_host'),
    /**
     * The plugin whose single sign-on made the session, and its connection. A session handed to a
     * native app must satisfy an organisation's SSO rule as the sign-in did
     * (`../sign-in/native-sign-in.ts`). Null for the kit's own methods.
     */
    ssoPluginId: text('sso_plugin_id'),
    ssoConnectionId: text('sso_connection_id'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    /**
     * When the person signed in. A session handed to a native app keeps that of the browser session
     * it came from, so a suspension by the issuer, which ends the sessions older than itself, ends
     * it too.
     */
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    // "All sessions for this user" (signing out everywhere, a block, a suspension) and expiry sweeps.
    index('user_sessions_user_idx').on(table.userId, table.expiresAt),
    index('user_sessions_expires_idx').on(table.expiresAt),
  ]
)

export const userSessionsRelations = relations(userSessions, ({ one }) => ({
  user: one(users, { fields: [userSessions.userId], references: [users.id] }),
  selectedTenant: one(tenants, {
    fields: [userSessions.selectedTenantId],
    references: [tenants.id],
  }),
}))

export type UserSession = typeof userSessions.$inferSelect
export type NewUserSession = typeof userSessions.$inferInsert
