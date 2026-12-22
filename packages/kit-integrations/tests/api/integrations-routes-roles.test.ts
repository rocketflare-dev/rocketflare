/**
 * R5: roles can be added and changed in an app. These are the ROUTES under a matrix an app
 * built with `withAppRoles` and `withCells`: a role scoped to ONE integration is honoured by every
 * route, with no edit to a service or a router, because both ask the row's ability and never a
 * role name. A cell an app removes closes the door the same way.
 */
import { integrationConnections } from '@kit-app/db/schema'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import {
  checkMatrix,
  kitRoles,
  withAppRoles,
  withCells,
} from '@rocketflare/kit-core/permissions/internal'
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
import { withRoleMatrix } from '@rocketflare/kit-testkit/fixtures/roles'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { acme, KEY, plain, xero } from './integrations-fixture'

const db = setupTestDatabase()
withServerPlugins([
  { shared: { id: 'integrations-routes-roles-fixture' }, integrations: [acme, xero, plain] },
])

// The app's `kit.ts`: a role that manages ONE integration, and the member who may read none.
const ROLES = buildRoleContracts({
  acmeSteward: { label: 'Acme steward', rank: 40, like: 'member' },
})
const matrix = checkMatrix(
  withCells(
    withCells(
      withAppRoles(kitRoles, ROLES),
      'acmeSteward' as never,
      {
        Integration: [{ actions: ['read', 'update'], when: { integrationId: 'acme' } }],
        IntegrationConnection: [{ actions: ['manage'], when: { integrationId: 'acme' } }],
      } as never
    ),
    'member',
    {
      Integration: [],
      IntegrationConnection: [],
    } as never
  )
)
withRoleMatrix(matrix)

const env = createTestEnv({ FEATURES_ENABLED: 'integrations', OAUTH_ENCRYPTION_KEY: KEY })
type Cookie = Record<string, string>
const call = (cookie: Cookie, method: string, path: string, body?: unknown) =>
  request(`/api/integrations${path}`, { method, headers: cookie }, { env, json: body })
const as = async (tenantId: string, role: string) => {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role as never)
  return sessionCookieHeader(await createTestSession(db, user.id, tenantId))
}

let tenantId: string
let steward: Cookie
let admin: Cookie
let member: Cookie
beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  steward = await as(tenantId, 'acmeSteward')
  admin = await as(tenantId, 'admin')
  member = await as(tenantId, 'member')
  for (const id of ['acme', 'plain']) {
    await call(admin, 'PUT', `/${id}/installation`, { enabled: true })
  }
})

describe('R5 an app scopes a role to one integration and the routes follow', () => {
  it('R5 the steward sees, configures and connects acme over HTTP, and nothing else', async () => {
    const overview = await call(steward, 'GET', '')
    const body = (await overview.json()) as { items: { integration: { id: string } }[] }
    expect(body.items.map(i => i.integration.id)).toEqual(['acme'])

    expect(
      (await call(steward, 'PUT', '/acme/installation', { policy: { extraScopes: [] } })).status
    ).toBe(200)
    // Another integration is hidden: the 404 of one that is not there, never a 403.
    expect((await call(steward, 'PUT', '/plain/installation', { enabled: false })).status).toBe(404)

    const made = await call(steward, 'POST', '/acme/connections', {
      method: 'api_key',
      owner: 'org',
      fields: { apiKey: 'k-steward' },
    })
    expect(made.status).toBe(200)
    const id = ((await made.json()) as { connection: { id: string } }).connection.id
    // The connect door for another integration is the same 404, hidden, not refused.
    const other = await call(steward, 'POST', '/plain/connections', {
      method: 'none',
      owner: 'org',
    })
    expect(other.status).toBe(404)

    // Lists are the SQL form of the rule: acme's connections only, plain's never.
    const plainRow = await call(admin, 'POST', '/plain/connections', {
      method: 'none',
      owner: 'org',
    })
    const plainId = ((await plainRow.json()) as { connection: { id: string } }).connection.id
    const list = (await (await call(steward, 'GET', '/connections')).json()) as {
      items: { id: string; integrationId: string }[]
    }
    expect(list.items.map(c => c.id)).toContain(id)
    expect(list.items.every(c => c.integrationId === 'acme')).toBe(true)
    for (const [method, path] of [
      ['POST', `/connections/${plainId}/test`],
      ['POST', `/connections/${plainId}/disconnect`],
      ['DELETE', `/connections/${plainId}`],
    ] as const) {
      expect((await call(steward, method, path)).status, `${method} ${path}`).toBe(404)
    }
    expect((await call(steward, 'POST', `/connections/${id}/test`)).status).toBe(200)
    expect((await call(steward, 'POST', `/connections/${id}/disconnect`)).status).toBe(200)
    expect((await call(steward, 'DELETE', `/connections/${id}`)).status).toBe(204)
    expect(
      await db.select().from(integrationConnections).where(eq(integrationConnections.id, id))
    ).toHaveLength(0)
  })

  it('R5 a cell the app removes closes the door: a member the matrix gives nothing sees nothing', async () => {
    const overview = (await (await call(member, 'GET', '')).json()) as { items: unknown[] }
    expect(overview.items).toEqual([])
    const res = await call(member, 'POST', '/acme/connections', { method: 'none', owner: 'user' })
    expect(res.status).toBe(404)
    expect(
      ((await (await call(member, 'GET', '/connections')).json()) as { items: unknown[] }).items
    ).toEqual([])
  })
})
