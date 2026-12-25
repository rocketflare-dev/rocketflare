/**
 * `native_sign_in_codes`: the one-time codes that hand a browser's sign-in to a native app
 * (`../sign-in/native-sign-in.ts`). A row lives from the person's "yes" until the first attempt to
 * use it, at most 60 seconds, and goes with the browser session it came from. Only the code's
 * SHA-256 is stored.
 *
 * Pre-tenant infrastructure: in `RLS_REVOKED_TABLES`, which is why the organisation's column is not
 * called `tenant_id`: a table with one carries a policy.
 */
import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { tenants } from '../../org/tables/tenants'
import { userSessions } from './user-sessions'

export const nativeSignInCodes = pgTable(
  'native_sign_in_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    codeHash: text('code_hash').notNull().unique(),
    /** base64url SHA-256 of the verifier the app keeps. */
    challenge: text('challenge').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => userSessions.id, { onDelete: 'cascade' }),
    /** The organisation the person was shown, whatever the browser's session selects by then. */
    selectedTenantId: uuid('selected_tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  table => [
    index('native_sign_in_codes_session_idx').on(table.sessionId),
    index('native_sign_in_codes_expires_idx').on(table.expiresAt),
  ]
)
