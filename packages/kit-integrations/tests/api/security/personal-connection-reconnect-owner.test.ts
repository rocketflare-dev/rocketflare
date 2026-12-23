/**
 * A reconnect gives an existing connection a new credential. A person's own connection is
 * reconnected only by that person, whatever else the caller may change: an admin who manages
 * every connection still cannot put a credential of their choosing behind a member's account.
 * The connection must also be of the owner the request names. Every refusal is the 404 of a
 * connection that is not there, and the stored credential is untouched.
 */
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it } from 'vitest'
import { connectApiKeyAs, startConnectAs } from '../../../src/connect'
import { readCredentials } from '../../../src/internal/credentials'
import { startConnectionAs } from '../../../src/management'
import { cfgZ, connectWith, scopeIn, type World, world } from '../integrations-world'

const db = setupTestDatabase()

/** A member's own `mine` connection (API key, people only), holding their token. */
async function membersOwn(w: World) {
  return connectWith(w, {
    integrationId: 'mine',
    owner: 'user',
    who: 'member',
    creds: [{ name: 'token', value: 'member-own-token' }],
  })
}

const storedToken = async (w: World, connectionId: string) =>
  (await readCredentials(w.db as never, cfgZ, { tenantId: w.tenant.id, connectionId })).values.token

describe('reconnecting a person’s own connection', () => {
  it('is refused to an admin through the connect screen, and the member’s token stays', async () => {
    const w = await world(db)
    const row = await membersOwn(w)
    await expect(
      startConnectionAs(scopeIn(w, 'admin'), 'mine', {
        method: 'api_key',
        owner: 'user',
        connectionId: row.id,
        fields: { token: 'admin-chosen-token' },
      })
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(await storedToken(w, row.id)).toBe('member-own-token')
  })

  it('is refused to an admin through the API-key connect service', async () => {
    const w = await world(db)
    const row = await membersOwn(w)
    await expect(
      connectApiKeyAs(scopeIn(w, 'admin'), {
        integrationId: 'mine',
        owner: 'user',
        reconnectId: row.id,
        fields: { token: 'admin-chosen-token' },
      })
    ).rejects.toMatchObject({ statusCode: 404 })
    expect(await storedToken(w, row.id)).toBe('member-own-token')
  })

  it('is refused to an admin starting a sign-in for it', async () => {
    const w = await world(db)
    const row = await connectWith(w, {
      integrationId: 'zed',
      owner: 'user',
      who: 'member',
      creds: [{ name: 'access_token', value: 'member-own-access' }],
    })
    await expect(
      startConnectAs(scopeIn(w, 'admin'), {
        integrationId: 'zed',
        owner: 'user',
        flow: 'auth_code',
        redirectUri: 'https://app.example.com/api/integrations/callback',
        reconnectId: row.id,
      })
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('is refused when the request names another owner than the connection has', async () => {
    const w = await world(db)
    const row = await connectWith(w, {
      integrationId: 'zed',
      owner: 'user',
      who: 'admin',
      creds: [{ name: 'access_token', value: 'admin-own-access' }],
    })
    await expect(
      startConnectAs(scopeIn(w, 'admin'), {
        integrationId: 'zed',
        owner: 'org',
        flow: 'auth_code',
        redirectUri: 'https://app.example.com/api/integrations/callback',
        reconnectId: row.id,
      })
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('still works for the member who owns it', async () => {
    const w = await world(db)
    const row = await membersOwn(w)
    await startConnectionAs(scopeIn(w, 'member'), 'mine', {
      method: 'api_key',
      owner: 'user',
      connectionId: row.id,
      fields: { token: 'member-new-token' },
    })
    expect(await storedToken(w, row.id)).toBe('member-new-token')
  })
})
