/**
 * `/api/integrations` over the real app, through every middleware: a second organisation's 404s, a
 * member's reach (their own connection, never another's, never an installation), the flag off at
 * the mount, write-only credentials, disconnect (the row stays) against remove (the row goes), and
 * the API-key connect (the OAuth round trip is `integrations-oauth-http.test.ts`).
 */
import {
  activityEvents,
  integrationConnections,
  integrationCredentials,
  integrationInstallations,
} from '@kit-app/db/schema'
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
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { acme, KEY, plain, xero } from './integrations-fixture'

const db = setupTestDatabase()
withServerPlugins([
  { shared: { id: 'integrations-routes-fixture' }, integrations: [acme, xero, plain] },
])
const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
/** Row-level security off, a mode an app may run: only the query's own tenant filter is left. */
const queryFilterOnly = createTestEnv({
  FEATURES_ENABLED: 'integrations',
  OAUTH_ENCRYPTION_KEY: KEY,
  TENANT_SCOPE_MODE: 'off',
})
const SECRET = 'sk-live-routes-secret'
const OWN_APP_SECRET = 'own-app-secret-value'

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

const call = (
  who: Person,
  method: string,
  path: string,
  body?: unknown,
  e = env
): Promise<Response> =>
  request(`/api/integrations${path}`, { method, headers: who.cookie }, { env: e, json: body })

let a: { tenant: { id: string }; admin: Person; member: Person; member2: Person; support: Person }
let b: { tenant: { id: string }; admin: Person }

beforeAll(async () => {
  const ta = await createTestTenant(db)
  a = {
    tenant: ta,
    admin: await person(ta.id, 'admin'),
    member: await person(ta.id, 'member'),
    member2: await person(ta.id, 'member'),
    support: await person(ta.id, 'support'),
  }
  const tb = await createTestTenant(db)
  b = { tenant: tb, admin: await person(tb.id, 'admin') }
})

const connectKey = async (who: Person, owner: 'org' | 'user', extra: object = {}) =>
  call(who, 'POST', '/acme/connections', {
    method: 'api_key',
    owner,
    fields: { apiKey: SECRET },
    ...extra,
  })

describe('the mount', () => {
  it('is dark where the deployment does not ship integrations: 404 feature_disabled on every route', async () => {
    const dark = createTestEnv({ FEATURES_DISABLED: 'integrations' } as never)
    for (const [method, path, body] of [
      ['GET', '', undefined],
      ['PUT', '/acme/installation', { enabled: true }],
      ['GET', '/connections', undefined],
      ['POST', '/acme/connections', { method: 'none', owner: 'org' }],
      ['POST', `/connections/${crypto.randomUUID()}/disconnect`, undefined],
      ['DELETE', `/connections/${crypto.randomUUID()}`, undefined],
      ['POST', `/connections/${crypto.randomUUID()}/test`, undefined],
    ] as const) {
      const res = await call(a.admin, method, path, body, dark)
      expect(res.status, `${method} ${path}`).toBe(404)
      expect(await res.json()).toMatchObject({ code: 'feature_disabled' })
    }
  })

  it('refuses a request with no session', async () => {
    const res = await request('/api/integrations', {}, { env })
    expect(res.status).toBe(401)
  })
})

describe('the overview and the installation', () => {
  it('shows a member status only and refuses their change to an installation (403)', async () => {
    const overview = await call(a.member, 'GET', '')
    expect(overview.status).toBe(200)
    const body = (await overview.json()) as {
      items: { integration: { id: string; available: boolean } }[]
    }
    expect(body.items.map(i => i.integration.id).sort()).toEqual(['acme', 'plain', 'xero'])
    expect(body.items.find(i => i.integration.id === 'xero')?.integration.available).toBe(false)
    const res = await call(a.member, 'PUT', '/acme/installation', { enabled: true })
    expect(res.status).toBe(403)
    expect(
      await db
        .select()
        .from(integrationInstallations)
        .where(eq(integrationInstallations.tenantId, a.tenant.id))
    ).toHaveLength(0)
  })

  it('lets an admin turn one on, and says only whether the own-app secret is set', async () => {
    const res = await call(a.admin, 'PUT', '/acme/installation', {
      enabled: true,
      settings: { region: 'eu' },
      ownApp: { clientId: 'client-1', clientSecret: OWN_APP_SECRET },
    })
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(JSON.parse(text)).toMatchObject({
      integrationId: 'acme',
      enabled: true,
      hasOwnAppSecret: true,
      ownAppClientId: 'client-1',
    })
    expect(text).not.toContain(OWN_APP_SECRET)
    expect(text).not.toContain('v1.')
    expect(
      await db
        .select({ userId: activityEvents.userId })
        .from(activityEvents)
        .where(
          and(
            eq(activityEvents.tenantId, a.tenant.id),
            eq(activityEvents.type, 'integration.installed')
          )
        )
    ).toEqual([{ userId: a.admin.id }])
    expect((await call(a.admin, 'PUT', '/nope/installation', { enabled: true })).status).toBe(404)
    expect((await call(a.admin, 'PUT', '/acme/installation', {})).status).toBe(400)
    for (const id of ['xero', 'plain']) {
      expect((await call(a.admin, 'PUT', `/${id}/installation`, { enabled: true })).status).toBe(
        200
      )
    }
  })
})

describe('connections', () => {
  it('R1 connects an API key sealed, and no response ever carries a credential, sealed or not', async () => {
    const seen: string[] = []
    const keep = async (res: Response) => {
      const text = await res.text()
      seen.push(text)
      return { status: res.status, body: text ? JSON.parse(text) : null }
    }
    const made = await keep(await connectKey(a.admin, 'org', { label: 'Acme HQ' }))
    expect(made.status).toBe(200)
    expect(made.body).toMatchObject({
      kind: 'connected',
      connection: { integrationId: 'acme', ownerType: 'org', label: 'Acme HQ', state: 'healthy' },
    })
    const [stored] = await db
      .select()
      .from(integrationCredentials)
      .where(eq(integrationCredentials.connectionId, made.body.connection.id))
    expect(stored?.valueEnc).toMatch(/^v1\./)
    expect(stored?.valueEnc).not.toContain(SECRET)

    const mine = await keep(await connectKey(a.member, 'user'))
    expect(mine.status).toBe(200)
    // Every door that lists, reads or changes: nothing carries a value or a ciphertext.
    for (const who of [a.admin, a.member, a.support]) {
      await keep(await call(who, 'GET', ''))
      await keep(await call(who, 'GET', '/connections'))
    }
    await keep(await call(a.admin, 'POST', `/connections/${made.body.connection.id}/test`))
    await keep(await call(a.admin, 'PUT', '/acme/installation', { policy: { extraScopes: [] } }))
    for (const text of seen) {
      expect(text).not.toContain(SECRET)
      expect(text).not.toContain(OWN_APP_SECRET)
      expect(text).not.toContain(stored?.valueEnc ?? 'unreachable')
      expect(text).not.toMatch(/valueEnc|ownAppSecretEnc/)
    }
  })

  it('refuses a key with a missing, unknown or empty field (400), and a wrong method for the integration', async () => {
    const empty = await call(a.admin, 'POST', '/acme/connections', {
      method: 'api_key',
      owner: 'org',
      fields: { apiKey: '  ' },
    })
    expect(empty.status).toBe(400)
    expect(await empty.json()).toMatchObject({ code: 'invalid_credentials' })
    const extra = await call(a.admin, 'POST', '/acme/connections', {
      method: 'api_key',
      owner: 'org',
      fields: { apiKey: 'k', other: 'x' },
    })
    expect(extra.status).toBe(400)
    const wrong = await call(a.admin, 'POST', '/xero/connections', {
      method: 'api_key',
      owner: 'org',
      fields: { apiKey: 'k' },
    })
    expect(wrong.status).toBe(400)
    expect(await wrong.json()).toMatchObject({ code: 'invalid_method' })
  })

  it('answers an OAuth start for an app nobody set up with 409 integration_unavailable, after the same checks', async () => {
    const res = await call(a.admin, 'POST', '/xero/connections', { method: 'oauth2', owner: 'org' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'integration_unavailable' })
    // A member may not make an organisation connection: the ability answers first.
    const member = await call(a.member, 'POST', '/xero/connections', {
      method: 'oauth2',
      owner: 'org',
    })
    expect(member.status).toBe(403)
  })

  it('reconnects a connection with a new key instead of making a second', async () => {
    const [existing] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.ownerUserId, a.member.id))
    const res = await connectKey(a.member, 'user', { connectionId: existing?.id })
    expect(res.status).toBe(200)
    const rows = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.ownerUserId, a.member.id))
    expect(rows).toHaveLength(1)
    // A reconnect of someone else's connection is the 404 of a row you cannot see.
    const other = await connectKey(a.member2, 'user', { connectionId: existing?.id })
    expect(other.status).toBe(404)
  })

  it('lists what the reader may see: a member their own, an admin the organisation’s', async () => {
    const list = async (who: Person, query = '') => {
      const res = await call(who, 'GET', `/connections${query}`)
      expect(res.status).toBe(200)
      return (await res.json()) as { items: { ownerType: string; ownerUserId: string | null }[] }
    }
    const asMember = await list(a.member)
    expect(asMember.items.every(c => c.ownerUserId === a.member.id || c.ownerType === 'org')).toBe(
      true
    )
    const asOther = await list(a.member2)
    expect(asOther.items.some(c => c.ownerUserId === a.member.id)).toBe(false)
    const asAdmin = await list(a.admin, '?owner=org')
    expect(asAdmin.items.length).toBeGreaterThan(0)
    // The overview: the member's own account in full, of the organisation's only its state.
    const card = async (who: Person) => {
      const { items } = (await (await call(who, 'GET', '')).json()) as {
        items: {
          integration: { id: string }
          organisationConnections: object[]
          myConnections: { ownerUserId: string | null }[]
        }[]
      }
      return items.find(i => i.integration.id === 'acme')
    }
    const own = await card(a.member)
    expect(own?.myConnections.map(c => c.ownerUserId)).toEqual([a.member.id])
    expect(own?.organisationConnections).toEqual([
      expect.objectContaining({ state: 'healthy', label: '', scopes: [], createdByUserId: null }),
    ])
    expect((await card(a.member2))?.myConnections).toEqual([])
    expect((await call(a.admin, 'GET', '/connections?pageSize=0')).status).toBe(400)
  })
})

describe('R1 a member and another organisation', () => {
  it('R1 a member cannot read, test, disconnect or remove another member’s user connection', async () => {
    const mine = await connectKey(a.member, 'user').then(
      r => r.json() as Promise<{ connection: { id: string } }>
    )
    const id = mine.connection.id as string
    // member2 (same organisation) and the other organisation's admin: the 404 of a row not seen.
    for (const who of [a.member2, b.admin]) {
      for (const [method, path] of [
        ['POST', `/connections/${id}/test`],
        ['POST', `/connections/${id}/disconnect`],
        ['DELETE', `/connections/${id}`],
      ] as const) {
        const res = await call(who, method, path, undefined, queryFilterOnly)
        expect(res.status, `${method} ${path}`).toBe(404)
      }
    }
    expect(
      await db.select().from(integrationConnections).where(eq(integrationConnections.id, id))
    ).toHaveLength(1)
    // Their organisation's admin may.
    expect((await call(a.admin, 'POST', `/connections/${id}/disconnect`)).status).toBe(200)
  })

  it('R1 a second organisation gets 404 on every route that names a row, and sees none of the first’s', async () => {
    const made = await connectKey(a.admin, 'org').then(
      r => r.json() as Promise<{ connection: { id: string } }>
    )
    const id = made.connection.id as string
    for (const [method, path] of [
      ['POST', `/connections/${id}/test`],
      ['POST', `/connections/${id}/disconnect`],
      ['DELETE', `/connections/${id}`],
    ] as const) {
      const res = await call(b.admin, method, path, undefined, queryFilterOnly)
      expect(res.status, `${method} ${path}`).toBe(404)
    }
    // The second organisation's own overview, installations and list hold nothing of the first's.
    const overview = (await (
      await call(b.admin, 'GET', '', undefined, queryFilterOnly)
    ).json()) as {
      items: {
        installation: unknown
        organisationConnections: unknown[]
        myConnections: unknown[]
      }[]
    }
    for (const item of overview.items) {
      expect(item.installation).toBeNull()
      expect(item.organisationConnections).toEqual([])
      expect(item.myConnections).toEqual([])
    }
    const list = (await (
      await call(b.admin, 'GET', '/connections', undefined, queryFilterOnly)
    ).json()) as { items: unknown[] }
    expect(list.items).toEqual([])
    // Its installation write is its own: turning acme on there leaves the first's alone.
    await call(b.admin, 'PUT', '/acme/installation', { enabled: false }, queryFilterOnly)
    const [first] = await db
      .select()
      .from(integrationInstallations)
      .where(eq(integrationInstallations.tenantId, a.tenant.id))
    expect(first?.enabled).toBe(true)
  })

  it('R1 support reads and is refused every change with a 403', async () => {
    expect((await call(a.support, 'GET', '')).status).toBe(200)
    const [org] = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.tenantId, a.tenant.id))
    for (const [method, path] of [
      ['POST', `/connections/${org?.id}/test`],
      ['POST', `/connections/${org?.id}/disconnect`],
      ['DELETE', `/connections/${org?.id}`],
    ] as const) {
      expect((await call(a.support, method, path)).status).toBe(403)
    }
    expect((await call(a.support, 'PUT', '/acme/installation', { enabled: false })).status).toBe(
      403
    )
  })
})

describe('R2 they are manageable: test, disconnect and remove', () => {
  it('R2 an admin tests a connection, disconnects it (the row stays, the credential goes) and removes it (the row goes)', async () => {
    const made = await connectKey(a.admin, 'org', { label: 'To manage' }).then(
      r => r.json() as Promise<{ connection: { id: string } }>
    )
    const id = made.connection.id as string
    const listed = async () => {
      const overview = (await (await call(a.admin, 'GET', '')).json()) as {
        items: { integration: { id: string }; organisationConnections: { id: string }[] }[]
      }
      const card = overview.items.find(i => i.integration.id === 'acme')
      return card?.organisationConnections.some(c => c.id === id)
    }
    expect(await listed()).toBe(true)
    const tested = await call(a.admin, 'POST', `/connections/${id}/test`)
    expect(tested.status).toBe(200)
    // No probe is declared for acme: the stored state answers, with the time it was asked.
    expect(await tested.json()).toMatchObject({ state: 'healthy', problem: null })

    const disconnected = await call(a.admin, 'POST', `/connections/${id}/disconnect`)
    expect(disconnected.status).toBe(200)
    expect(await disconnected.json()).toMatchObject({ id, state: 'disconnected' })
    const kept = await db
      .select()
      .from(integrationConnections)
      .where(eq(integrationConnections.id, id))
    expect(kept).toHaveLength(1)
    expect(
      await db
        .select()
        .from(integrationCredentials)
        .where(eq(integrationCredentials.connectionId, id))
    ).toHaveLength(0)
    const again = await call(a.admin, 'POST', `/connections/${id}/test`)
    expect(await again.json()).toMatchObject({ state: 'disconnected' })

    // Turned off, the integration takes no new connection.
    await call(a.admin, 'PUT', '/acme/installation', { enabled: false })
    const off = await connectKey(a.admin, 'org')
    expect(off.status).toBe(409)
    expect(await off.json()).toMatchObject({ code: 'integration_unavailable' })
    await call(a.admin, 'PUT', '/acme/installation', { enabled: true })

    const removed = await call(a.admin, 'DELETE', `/connections/${id}`)
    expect(removed.status).toBe(204)
    expect(
      await db.select().from(integrationConnections).where(eq(integrationConnections.id, id))
    ).toHaveLength(0)
    expect(await listed()).toBe(false)
    const recorded = await db
      .select({ type: activityEvents.type, userId: activityEvents.userId })
      .from(activityEvents)
      .where(eq(activityEvents.subjectId, id))
    expect(recorded.map(r => r.type).sort()).toEqual([
      'integration.connected',
      'integration.disconnected',
      'integration.removed',
    ])
    expect(recorded.every(r => r.userId === a.admin.id)).toBe(true)
    expect((await call(a.admin, 'DELETE', `/connections/${id}`)).status).toBe(404)
    expect((await call(a.admin, 'POST', '/connections/not-a-uuid/disconnect')).status).toBe(404)
  })

  it('R2 a member manages their own connection the same way', async () => {
    const made = await connectKey(a.member, 'user', { label: 'Mine' }).then(
      r => r.json() as Promise<{ connection: { id: string } }>
    )
    const id = made.connection.id as string
    expect((await call(a.member, 'POST', `/connections/${id}/disconnect`)).status).toBe(200)
    expect((await call(a.member, 'DELETE', `/connections/${id}`)).status).toBe(204)
  })
})
