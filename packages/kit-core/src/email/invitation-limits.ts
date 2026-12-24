/**
 * How long an invitation lasts, how soon another may follow it, and the Postgres counters that cap
 * the mail a person and an organisation cause per UTC day (`invitation_send_counters`). Read by the
 * organisation's own invitations (`org/invitations.ts`) and by an external person's registration and
 * invitation (`identity/sign-in/internal/site-access.ts`).
 */
import { sql } from 'drizzle-orm'
import type { CoreConfig } from '../config'
import type { KitDatabase } from '../db/client'
import { RateLimitedError } from '../http/errors'
import { invitationSendCounters } from '../org/tables/invitation-send-counters'

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** How long after an invitation email another can be sent for the same invitation. */
export const INVITATION_RESEND_COOLDOWN_SECONDS = 300

/** Seconds until the next UTC day, when the send counters start again. */
function secondsToNextUtcDay(): number {
  const now = Date.now()
  return Math.max(1, Math.ceil((86_400_000 - (now % 86_400_000)) / 1000))
}

/**
 * Count one email against `scope` today, or answer false at its limit. The upsert is the atomic
 * claim: the conditional update takes the row lock, so simultaneous sends cannot pass the limit.
 */
async function charge(db: KitDatabase, scope: string, limit: number): Promise<boolean> {
  const [counted] = await db
    .insert(invitationSendCounters)
    .values({ scope, sent: 1 })
    .onConflictDoUpdate({
      target: [invitationSendCounters.scope, invitationSendCounters.day],
      set: { sent: sql`${invitationSendCounters.sent} + 1` },
      setWhere: sql`${invitationSendCounters.sent} < ${limit}`,
    })
    .returning({ sent: invitationSendCounters.sent })
  return counted !== undefined
}

/**
 * Count one invitation email against the sender and the tenant, or refuse it with a 429. Runs
 * inside the caller's transaction, so a refused or failed send leaves both counters where they were.
 */
export async function chargeInvitationEmail(
  tx: KitDatabase,
  cfg: Pick<
    CoreConfig,
    'INVITATION_EMAILS_PER_USER_PER_DAY' | 'INVITATION_EMAILS_PER_TENANT_PER_DAY'
  >,
  input: { tenantId: string; userId: string }
): Promise<void> {
  const allowed =
    (await charge(tx, `user:${input.userId}`, cfg.INVITATION_EMAILS_PER_USER_PER_DAY)) &&
    (await charge(tx, `tenant:${input.tenantId}`, cfg.INVITATION_EMAILS_PER_TENANT_PER_DAY))
  if (!allowed) {
    throw new RateLimitedError(
      'The daily limit on invitation emails has been reached',
      secondsToNextUtcDay()
    )
  }
}

/** Count one registration email against the organisation; false once its day's are used up. */
export function chargeRegistrationEmail(
  db: KitDatabase,
  cfg: Pick<CoreConfig, 'REGISTRATION_EMAILS_PER_TENANT_PER_DAY'>,
  tenantId: string
): Promise<boolean> {
  return charge(db, `registration:${tenantId}`, cfg.REGISTRATION_EMAILS_PER_TENANT_PER_DAY)
}
