/**
 * What a refresh sends to the vault (`putCredential`'s `knownId`): it has just read the connection,
 * so it writes each value to the row it read and looks none up; and a row that is gone by then
 * costs a look-up, never the token.
 */
import { loadConfig } from '@kit-app/config'
import { registeredSchema } from '@kit-app/db/registered-schema'
import { integrationCredentials } from '@kit-app/db/schema'
import { cloudflareDatabase } from '@rocketflare/kit-platform-cloudflare/database'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { statementRecorder, statementsOn } from '@rocketflare/kit-testkit/fixtures/statements'
import { eq } from 'drizzle-orm'
import { expect, it } from 'vitest'
import { putCredential, readCredentials } from '../../src/internal/credentials'
import { fakeVendor, json, tokens } from './integrations-vendor'
import { cfgZ, clientFor, connectWith, world } from './integrations-world'

const db = setupTestDatabase()

async function stale() {
  const w = await world(db)
  const row = await connectWith(w, {
    owner: 'org',
    creds: [
      { name: 'access', value: 'access-old', expiresAt: new Date(Date.now() - 3600_000) },
      { name: 'refresh', value: 'refresh-old' },
      { name: 'grant', value: 'auth_code' },
    ],
  })
  return { w, row, scope: { tenantId: w.tenant.id, connectionId: row.id } }
}

it('a refresh reads the credential twice, writes two values and looks up neither', async () => {
  const { w, row, scope } = await stale()
  const vendor = fakeVendor(call =>
    call.url.pathname.endsWith('/token')
      ? tokens('access-new', { refresh_token: 'refresh-new' })
      : json({})
  )
  const env = createTestEnv()
  const { instrument, statements } = statementRecorder()
  const handle = cloudflareDatabase(env, loadConfig(env), registeredSchema, { instrument })
  try {
    const client = clientFor(w, row, { db: handle.db as never, fetch: vendor.fetch })
    await client.fetch('https://api.zed.example.com/things')
  } finally {
    await handle.close()
  }
  expect(statementsOn(statements, 'integration_credentials', 'from')).toBe(2)
  expect(statementsOn(statements, 'integration_credentials', 'update')).toBe(2)
  expect((await readCredentials(db as never, cfgZ, scope)).values).toMatchObject({
    access: 'access-new',
    refresh: 'refresh-new',
  })
})

it('a known row that is gone, or holds another name or connection, is looked up instead', async () => {
  const { scope } = await stale()
  const other = await stale()
  const { ids } = await readCredentials(db as never, cfgZ, scope)
  const elsewhere = await readCredentials(db as never, cfgZ, other.scope)
  const put = (value: string, knownId?: string) =>
    putCredential(db as never, cfgZ, scope, { name: 'refresh', value }, knownId)
  const held = async () => (await readCredentials(db as never, cfgZ, scope)).values

  await put('by-another-name', ids.access)
  expect(await held()).toMatchObject({ access: 'access-old', refresh: 'by-another-name' })
  await put('by-another-connection', elsewhere.ids.refresh)
  expect((await held()).refresh).toBe('by-another-connection')
  expect((await readCredentials(db as never, cfgZ, other.scope)).values.refresh).toBe('refresh-old')

  await db
    .delete(integrationCredentials)
    .where(eq(integrationCredentials.id, ids.refresh as string))
  await put('after-it-was-gone', ids.refresh)
  expect((await held()).refresh).toBe('after-it-was-gone')
})
