/**
 * The vault binds every value to its row. A value sealed before the keyring (version 0: no prefix,
 * no AAD) must still open when read through the vault, and is sealed again bound to its row on that
 * first read; a v1 value whose binding does not match its row is refused, never weakened.
 */
import { integrationCredentials } from '@kit-app/db/schema'
import { openSecret, sealSecret } from '@rocketflare/kit-core/identity/providers/internal/keyring'
import { encrypt } from '@rocketflare/kit-core/identity/providers/internal/oauth-encryption'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { credentialAad, readCredentials } from '../../src/internal/credentials'
import { KEY } from './integrations-fixture'
import { cfgZ, connectWith, world } from './integrations-world'

const db = setupTestDatabase()
const cfg = { ...cfgZ, OAUTH_ENCRYPTION_KEY: KEY }

async function credentialRow(connectionId: string, name: string) {
  const [row] = await db
    .select()
    .from(integrationCredentials)
    .where(eq(integrationCredentials.connectionId, connectionId))
  if (!row || row.name !== name) throw new Error('no such credential')
  return row
}

describe('the vault binds values to their row', () => {
  it('a legacy value opens through the vault and is sealed again bound to its row on first read', async () => {
    const w = await world(db)
    const row = await connectWith(w, { owner: 'org', creds: [{ name: 'access', value: 'x' }] })
    const stored = await credentialRow(row.id, 'access')
    await db
      .update(integrationCredentials)
      .set({ valueEnc: await encrypt('legacy-access', KEY), kid: null })
      .where(eq(integrationCredentials.id, stored.id))
    const scope = { tenantId: w.tenant.id, connectionId: row.id }

    expect((await readCredentials(db as never, cfg, scope)).values).toEqual({
      access: 'legacy-access',
    })
    const after = await credentialRow(row.id, 'access')
    expect(after.valueEnc).toMatch(/^v1\.[0-9a-f]{8}\./)
    expect(after.kid).not.toBeNull()
    // Bound to its row: it opens with this row's binding and with no other.
    expect(await openSecret(cfg, after.valueEnc, { aad: credentialAad(after.id) })).toBe(
      'legacy-access'
    )
    await expect(
      openSecret(cfg, after.valueEnc, { aad: credentialAad(crypto.randomUUID()) })
    ).rejects.toThrow()
    // A second read finds a v1 value and leaves it alone.
    expect((await readCredentials(db as never, cfg, scope)).values.access).toBe('legacy-access')
    expect((await credentialRow(row.id, 'access')).valueEnc).toBe(after.valueEnc)
  })

  it('a v1 value whose binding does not match its row is refused, and stays as it was', async () => {
    const w = await world(db)
    const row = await connectWith(w, { owner: 'org', creds: [{ name: 'access', value: 'x' }] })
    const other = await connectWith(w, {
      owner: 'user',
      integrationId: 'mine',
      creds: [{ name: 'access', value: 'y' }],
    })
    const stored = await credentialRow(row.id, 'access')
    const elsewhere = await credentialRow(other.id, 'access')
    // A ciphertext copied from another row (a copy-paste in the database).
    await db
      .update(integrationCredentials)
      .set({ valueEnc: elsewhere.valueEnc })
      .where(eq(integrationCredentials.id, stored.id))
    await expect(
      readCredentials(db as never, cfg, { tenantId: w.tenant.id, connectionId: row.id })
    ).rejects.toThrow()
    // And a v1 value sealed with no binding at all is not accepted for a row either.
    await db
      .update(integrationCredentials)
      .set({ valueEnc: await sealSecret(cfg, 'unbound') })
      .where(eq(integrationCredentials.id, stored.id))
    await expect(
      readCredentials(db as never, cfg, { tenantId: w.tenant.id, connectionId: row.id })
    ).rejects.toThrow()
    expect((await credentialRow(row.id, 'access')).valueEnc).not.toMatch(/legacy/)
  })
})
