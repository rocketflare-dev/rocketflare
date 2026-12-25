/**
 * Departures that outlive the account they were about (`org/tables/erased-departures.ts`). Read
 * wherever a departure is (`org/departures.ts`); written only by the deletion of the account, in its
 * transaction. An organisation that has erased nobody costs one read and needs no key. Private to
 * kit-core.
 */
import { and, eq, max, sql } from 'drizzle-orm'
import { keyedHash } from '../crypto/internal/hash'
import { randomToken } from '../crypto/internal/ids'
import type { KitDatabase } from '../db/client'
import { tenantDepartureKeys, tenantErasedDepartures } from '../org/tables/erased-departures'
import {
  type KeyringConfig,
  openSecret,
  resealSecret,
  sealSecret,
} from './providers/internal/keyring'

const aadOf = (tenantId: string) => ({ aad: `tenant_departure_keys:${tenantId}` })

async function sealedKeyOf(db: KitDatabase, tenantId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ keyEnc: tenantDepartureKeys.keyEnc })
    .from(tenantDepartureKeys)
    .where(eq(tenantDepartureKeys.tenantId, tenantId))
  return row?.keyEnc
}

async function hashAddress(key: string, email: string): Promise<string> {
  const usage = { name: 'HMAC', hash: 'SHA-256' }
  const raw = new TextEncoder().encode(key)
  const hmac = await crypto.subtle.importKey('raw', raw, usage, false, ['sign'])
  return keyedHash(hmac, email.toLowerCase())
}

/** `OAUTH_ENCRYPTION_KEY` was replaced outright: the organisation's key cannot be opened. */
export class DepartureKeyUnreadable extends Error {}

/**
 * Keep the organisation's record that whoever has `email` left it at `departedAt`. Throws
 * `DepartureKeyUnreadable` rather than keep one that could never be read.
 */
export async function recordErasedDeparture(
  tx: KitDatabase,
  config: KeyringConfig,
  input: { tenantId: string; email: string; departedAt: Date }
): Promise<void> {
  const { tenantId, email, departedAt } = input
  const keyEnc = await sealSecret(config, randomToken(32), aadOf(tenantId))
  await tx.insert(tenantDepartureKeys).values({ tenantId, keyEnc }).onConflictDoNothing()
  // The one that stands, which may be another transaction's.
  const sealed = (await sealedKeyOf(tx, tenantId)) as string
  const key = await openSecret(config, sealed, aadOf(tenantId)).catch(cause => {
    throw new DepartureKeyUnreadable('a departure key cannot be opened', { cause })
  })
  const addressHash = await hashAddress(key, email)
  await tx
    .insert(tenantErasedDepartures)
    .values({ tenantId, addressHash, departedAt })
    .onConflictDoUpdate({
      target: [tenantErasedDepartures.tenantId, tenantErasedDepartures.addressHash],
      set: {
        departedAt: sql`greatest(${tenantErasedDepartures.departedAt}, excluded.departed_at)`,
      },
    })
}

/**
 * When whoever has `email` last left the organisation, if their account has been deleted since; null
 * when nobody with it did. With the organisation's key unreadable (`OAUTH_ENCRYPTION_KEY` replaced
 * outright) nobody can be told apart, so everybody is taken for the last to leave: a stranger waits
 * for an invitation, and nobody who was removed walks back in.
 */
export async function erasedDepartureAt(
  db: KitDatabase,
  config: KeyringConfig,
  tenantId: string,
  email: string
): Promise<Date | null> {
  const sealed = await sealedKeyOf(db, tenantId)
  if (sealed === undefined) return null
  const key = await openSecret(config, sealed, aadOf(tenantId)).catch(() => null)
  const [row] = await db
    .select({ at: max(tenantErasedDepartures.departedAt) })
    .from(tenantErasedDepartures)
    .where(
      and(
        eq(tenantErasedDepartures.tenantId, tenantId),
        key === null
          ? undefined
          : eq(tenantErasedDepartures.addressHash, await hashAddress(key, email))
      )
    )
  return row?.at ?? null
}

/** Nightly: seal every organisation's key under the current `OAUTH_ENCRYPTION_KEY`. */
export async function resealDepartureKeys(
  db: KitDatabase,
  config: KeyringConfig
): Promise<{ resealed: number; failed: number }> {
  const report = { resealed: 0, failed: 0 }
  for (const { tenantId, keyEnc } of await db.select().from(tenantDepartureKeys)) {
    try {
      const next = await resealSecret(config, keyEnc, aadOf(tenantId))
      if (!next.changed) continue
      await db
        .update(tenantDepartureKeys)
        .set({ keyEnc: next.sealed })
        .where(
          and(eq(tenantDepartureKeys.tenantId, tenantId), eq(tenantDepartureKeys.keyEnc, keyEnc))
        )
      report.resealed++
    } catch {
      report.failed++
    }
  }
  return report
}
