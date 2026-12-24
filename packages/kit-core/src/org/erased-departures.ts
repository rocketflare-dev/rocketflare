/**
 * Departures that outlive the account they were about (`./tables/erased-departures.ts`). Read
 * wherever a departure is (`./departures.ts`); written only by the deletion of the account, in its
 * transaction. An organisation that has erased nobody costs one read and needs no key. Private to
 * kit-core.
 */
import { and, eq, max, sql } from 'drizzle-orm'
import { randomToken } from '../crypto/internal/ids'
import type { KitDatabase } from '../db/client'
import {
  type KeyringConfig,
  openSecret,
  resealSecret,
  sealSecret,
} from '../identity/providers/internal/keyring'
import { tenantDepartureKeys, tenantErasedDepartures } from './tables/erased-departures'

const aadOf = (tenantId: string) => ({ aad: `tenant_departure_keys:${tenantId}` })

async function sealedKeyOf(db: KitDatabase, tenantId: string): Promise<string | undefined> {
  const [row] = await db
    .select({ keyEnc: tenantDepartureKeys.keyEnc })
    .from(tenantDepartureKeys)
    .where(eq(tenantDepartureKeys.tenantId, tenantId))
  return row?.keyEnc
}

async function hashAddress(key: string, email: string): Promise<string> {
  const encoder = new TextEncoder()
  const hmac = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = await crypto.subtle.sign('HMAC', hmac, encoder.encode(email.toLowerCase()))
  return Array.from(new Uint8Array(mac), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Keep the organisation's record that whoever has `email` left it at `departedAt`. */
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
  const addressHash = await hashAddress(await openSecret(config, sealed, aadOf(tenantId)), email)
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
