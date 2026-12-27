/**
 * Bring your own app, over HTTP: an administrator saves the organisation's App ID and App secret
 * (write-only, sealed to the installation), the connect then signs in with it, a member and another
 * organisation can neither set nor see it, and switching back to the provided app deletes it.
 */
import { integrationInstallations } from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineIntegration, oauth2Auth } from '../../src/define'
import { updateInstallationAs } from '../../src/installations'
import { startConnectionAs } from '../../src/management'
import { authFor, cfg, fixtureUnits, KEY, scopeFor } from './integrations-fixture'

const zen = defineIntegration({
  id: 'zen',
  title: 'Zen',
  description: 'Things in Zen.',
  hosts: ['api.zen.example.com', 'login.zen.example.com'],
  auth: [
    oauth2Auth({
      authorizeUrl: 'https://login.zen.example.com/authorize',
      tokenUrl: 'https://login.zen.example.com/token',
      scopes: ['things.read'],
      pkce: true,
      flows: ['auth_code'],
      operatorApp: { clientIdKey: 'ZEN_CLIENT_ID', clientSecretKey: 'ZEN_CLIENT_SECRET' },
    }),
  ],
  ownership: 'org',
  settings: z.object({}).strict(),
  identify: async () => ({ label: 'Zen', externalAccountId: 'z' }),
})

const db = setupTestDatabase()
withServerPlugins([{ shared: { id: 'integrations-own-app-fixture' }, integrations: [zen] }])
const env = createTestEnv({
  FEATURES_ENABLED: 'integrations',
  OAUTH_ENCRYPTION_KEY: KEY,
})
const SECRET = 'zen-own-app-secret-value'

type Cookie = Record<string, string>
interface Person {
  id: string
  cookie: Cookie
}
async function person(tenantId: string, role: string): Promise<Person> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role as never)
  return {
    id: user.id,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenantId)),
  }
}
const api = (who: Person, method: string, path: string, body?: unknown) =>
  request(`/api/integrations${path}`, { method, headers: who.cookie }, { env, json: body })
const clientIdOfStart = async (who: Person) => {
  const res = await api(who, 'POST', '/zen/connections', { method: 'oauth2', owner: 'org' })
  expect(res.status).toBe(200)
  const answer = (await res.json()) as { url: string }
  return new URL(answer.url).searchParams.get('client_id')
}
const saveOwn = (who: Person, extra: object = {}) =>
  api(who, 'PUT', '/zen/installation', {
    enabled: true,
    appMode: 'own_app',
    ownApp: { clientId: 'org-app-id', clientSecret: SECRET, secretExpiresAt: '2027-03-01' },
    ...extra,
  })
const rowOf = async (tenantId: string) =>
  (
    await db
      .select()
      .from(integrationInstallations)
      .where(eq(integrationInstallations.tenantId, tenantId))
  )[0]

let a: { tenant: { id: string }; admin: Person; member: Person }
let b: { tenant: { id: string }; admin: Person }
beforeAll(async () => {
  const ta = await createTestTenant(db)
  a = {
    tenant: ta,
    admin: await person(ta.id, 'admin'),
    member: await person(ta.id, 'member'),
  }
  const tb = await createTestTenant(db)
  b = { tenant: tb, admin: await person(tb.id, 'admin') }
})

describe('R2 an organisation brings its own app', () => {
  it('R2 the secret is sealed to the installation and never appears in any response', async () => {
    const res = await saveOwn(a.admin)
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(JSON.parse(body)).toMatchObject({
      appMode: 'own_app',
      ownAppClientId: 'org-app-id',
      hasOwnAppSecret: true,
    })
    expect(JSON.parse(body).ownAppSecretExpiresAt).toMatch(/^2027-03-01/)
    const overview = await (await api(a.admin, 'GET', '')).text()
    const start = await (
      await api(a.admin, 'POST', '/zen/connections', {
        method: 'oauth2',
        owner: 'org',
      })
    ).text()
    for (const text of [body, overview, start]) expect(text).not.toContain(SECRET)
    const row = await rowOf(a.tenant.id)
    expect(row?.ownAppSecretEnc).toBeTruthy()
    expect(row?.ownAppSecretEnc).not.toContain(SECRET)
  })

  it('R2 connecting after saving signs in with the organisation’s app, and clearing deletes the secret', async () => {
    expect(await clientIdOfStart(a.admin)).toBe('org-app-id')
    const back = await api(a.admin, 'PUT', '/zen/installation', { appMode: 'operator' })
    expect(back.status).toBe(200)
    expect(await back.json()).toMatchObject({
      appMode: 'operator',
      hasOwnAppSecret: false,
      ownAppSecretExpiresAt: null,
    })
    expect((await rowOf(a.tenant.id))?.ownAppSecretEnc).toBeNull()
  })

  it('R2 a member cannot set it, and a second organisation can neither set nor see it', async () => {
    await saveOwn(a.admin)
    const refused = await saveOwn(a.member, {
      ownApp: { clientId: 'x', clientSecret: 'member-secret' },
    })
    expect(refused.status).toBe(403)
    expect((await rowOf(a.tenant.id))?.ownAppClientId).toBe('org-app-id')

    const seen = await (await api(b.admin, 'GET', '')).text()
    expect(seen).not.toContain('org-app-id')
    expect(seen).not.toContain(SECRET)
    const mine = await api(b.admin, 'PUT', '/zen/installation', {
      enabled: true,
      appMode: 'own_app',
      ownApp: { clientId: 'b-app-id', clientSecret: 'b-secret' },
    })
    expect(mine.status).toBe(200)
    expect((await rowOf(a.tenant.id))?.ownAppClientId).toBe('org-app-id')
    expect(await clientIdOfStart(a.admin)).toBe('org-app-id')
    expect(await clientIdOfStart(b.admin)).toBe('b-app-id')
  })
})

describe('R2 an app the operator never set up', () => {
  it('R2 is available to the organisation that saved its own, and to no other, until it goes back', async () => {
    const [mine, other] = [await createTestTenant(db), await createTestTenant(db)]
    const admin = await person(mine.id, 'admin')
    const stranger = await person(other.id, 'admin')
    const available = async (who: Person) => {
      const { items } = (await (await api(who, 'GET', '')).json()) as {
        items: { integration: { id: string; available: boolean; needsOwnApp?: true } }[]
      }
      const zen = items.find(i => i.integration.id === 'zen')?.integration
      expect(zen?.needsOwnApp).toBe(true)
      return zen?.available
    }
    expect(await available(admin)).toBe(false)

    // What the card saves: the app alone. The integration is still off, and can now be turned on.
    const saved = await saveOwn(admin, { enabled: undefined })
    expect(await saved.json()).toMatchObject({ enabled: false, hasOwnAppSecret: true })
    expect(await available(admin)).toBe(true)
    expect(await available(stranger)).toBe(false)

    await api(admin, 'PUT', '/zen/installation', { appMode: 'operator' })
    expect(await available(admin)).toBe(false)
  })
})

describe('R2 clearing returns the organisation to the operator’s app', () => {
  it('R2 after switching back, connecting signs in with the operator’s client id again', async () => {
    const tenant = await createTestTenant(db)
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenant.id, 'admin')
    const scope = {
      ...scopeFor(db, authFor(user, tenant, 'admin')),
      cfg: { ...cfg, XERO_CLIENT_ID: 'operator-client', XERO_CLIENT_SECRET: 'operator-secret' },
      units: fixtureUnits,
    } as unknown as ReturnType<typeof scopeFor>
    const clientId = async () => {
      const answer = await startConnectionAs(scope, 'xero', { method: 'oauth2', owner: 'org' })
      if (answer.kind !== 'redirect') throw new Error('expected a redirect')
      return new URL(answer.url).searchParams.get('client_id')
    }
    await updateInstallationAs(scope, 'xero', {
      enabled: true,
      appMode: 'own_app',
      ownApp: { clientId: 'org-app-id', clientSecret: SECRET },
    })
    expect(await clientId()).toBe('org-app-id')
    await updateInstallationAs(scope, 'xero', { appMode: 'operator' })
    expect(await clientId()).toBe('operator-client')
  })
})
