// @vitest-isolate
/**
 * `identityFor(c, id)`'s external half through the real app: a plugin's public site route that
 * registers, and its `/api` routes that invite, revoke and end a membership. Where the organisation
 * comes from (the host's binding, or the session), who may call, and the whole journey in an app of
 * one organisation with nothing new set. What the services decide is kit-core's
 * `external-registration` and `external-invitations` tests.
 */

import { createApp } from '@kit-app/api/index'
import { emailOutbox, magicLinkTokens, tenantUsers, users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { buildRoleContracts } from '@rocketflare/kit-contracts/registry/roles'
import { checkMatrix, kitRoles, withAppRoles } from '@rocketflare/kit-core/permissions/internal'
import { createKitCoreUnit } from '@rocketflare/kit-core/unit'
import {
  createTestEnv,
  RecordingSendEmail,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { createRouter } from '../../src/http'
import { identityFor } from '../../src/identity'

const state = vi.hoisted(() => ({ db: null as unknown }))

vi.mock('@rocketflare/kit-core/db/client', async importOriginal => {
  const real = await importOriginal<typeof import('@rocketflare/kit-core/db/client')>()
  return {
    ...real,
    openDatabase: (...args: Parameters<typeof real.openDatabase>) => {
      const handle = real.openDatabase(...args)
      return state.db ? { ...handle, db: state.db as typeof handle.db } : handle
    },
  }
})

vi.mock('@kit-app/shared/plugins/index', async importOriginal => {
  const real = await importOriginal<typeof import('@kit-app/shared/plugins/index')>()
  const { z } = await import('zod')
  const vars = { id: 'portal-vars', config: { PORTAL_HOSTS: z.string().optional() } }
  return { ...real, SHARED_PLUGINS: [vars], sharedPlugins: [vars] }
})

const db = setupTestDatabase()
const ID = 'portal-fixture'
const ROLE = 'fixturePartner'
const contracts = buildRoleContracts({
  [ROLE]: { label: 'Partner', rank: 50, like: 'member', external: true },
} as never)

const site = createRouter()
site.post('/join', async c => {
  await identityFor(c, ID).register({ ...(await c.req.json()), role: ROLE })
  return c.json({ sent: true })
})
const api = createRouter()
api.post('/register', async c => {
  await identityFor(c, ID).register({ ...(await c.req.json()), role: ROLE })
  return c.json({ sent: true })
})
api.post('/invite', async c =>
  c.json(await identityFor(c, ID).invite({ ...(await c.req.json()), role: ROLE }))
)
api.post('/revoke', async c =>
  c.json({ revoked: await identityFor(c, ID).revokeInvitation(await c.req.json()) })
)
api.post('/out', async c => {
  await identityFor(c, ID).signOutEverywhere()
  return c.body(null, 204)
})
api.post('/end', async c => {
  await identityFor(c, ID).endMembership(await c.req.json())
  return c.body(null, 204)
})

const app = createApp([
  ...kit.units.map(u =>
    u.id === 'kit:core' ? createKitCoreUnit(checkMatrix(withAppRoles(kitRoles, contracts))) : u
  ),
  {
    id: ID,
    kind: 'plugin',
    shared: { id: ID, label: ID, roles: contracts.definitions },
    mounts: [[`/api/${ID}`, api]],
    publicMounts: [[`/api/hooks/${ID}`, api]],
    publicSites: {
      hostsVar: 'PORTAL_HOSTS',
      hosts: (config: unknown) =>
        ((config as { PORTAL_HOSTS?: string }).PORTAL_HOSTS ?? '')
          .split(',')
          .filter(Boolean)
          .map(entry => entry.split('=')[0]),
      router: site,
      forms: [{ path: '/join' }],
    },
  },
] as never) as never

interface Deployment {
  env: TestEnv
  mail: RecordingSendEmail
  host: string
  tenantId: string
}

function deploy(tenantId: string, mode: 'multi' | 'single'): Deployment {
  const mail = new RecordingSendEmail()
  const host = `portal-${uniqueId().toLowerCase()}.x.test`
  const vars =
    mode === 'multi'
      ? { TENANT_SCOPE_MODE: 'enforce', PORTAL_HOSTS: `${host}=${tenantId}` }
      : { TENANT_SCOPE_MODE: 'off', PORTAL_HOSTS: host }
  const env = createTestEnv({
    TENANCY_MODE: mode,
    ...vars,
    APP_ENV: 'production',
    APP_URL: 'https://app.x.test',
    EMAIL_SENDER: 'cloudflare',
    EMAIL: mail,
  } as never)
  return { env, mail, host, tenantId }
}

const post = (d: Deployment, url: string, body: unknown, headers: Record<string, string> = {}) =>
  request(
    url,
    {
      method: 'POST',
      headers: { Origin: new URL(url).origin, 'cf-connecting-ip': uniqueId(), ...headers },
    },
    { env: d.env, app, json: body }
  )
const join = (d: Deployment, body: object) => post(d, `https://${d.host}/join`, body)
const call = (d: Deployment, path: string, body: unknown, headers: Record<string, string>) =>
  post(d, `https://app.x.test/api/${ID}/${path}`, body, headers)

const newEmail = () => `person_${uniqueId().toLowerCase()}@example.test`
type Db = typeof db
async function signedIn(tenantId: string, role: string, on: Db = db) {
  const user = await createTestUser(on)
  await linkUserToTenant(on, user.id, tenantId, role as never)
  return { user, cookie: sessionCookieHeader(await createTestSession(on, user.id, tenantId)) }
}

/** The one tenant of `single` is the oldest: made in a transaction nobody else sees. */
async function asTheOneTenant(check: (d: Deployment, tx: Db) => Promise<void>) {
  const rollback = new Error('rollback')
  await db
    .transaction(async tx => {
      const handle = tx as unknown as Db
      const tenant = await createTestTenant(handle, { createdAt: new Date(0) })
      state.db = tx
      await check(deploy(tenant.id, 'single'), handle)
      throw rollback
    })
    .catch(err => {
      if (err !== rollback) throw err
    })
    .finally(() => {
      state.db = null
    })
}

async function journey(d: Deployment, on: Db) {
  const email = newEmail()
  const res = await join(d, { email, redirectTo: '/hello', profile: { company: 'Acme' } })
  expect(res.status, await res.clone().text()).toBe(200)
  expect(await json(res)).toEqual({ sent: true })
  expect(d.mail.sent).toHaveLength(1)
  expect(d.mail.sent[0]).toMatchObject({ to: email })
  expect(d.mail.sent[0]?.text).toContain(`https://${d.host}/__auth/callback?token=`)
  const [link] = await on.select().from(magicLinkTokens).where(eq(magicLinkTokens.email, email))
  expect(link).toMatchObject({
    intentKind: 'register',
    intentHost: d.host,
    intentTenantId: d.tenantId,
    intentRole: ROLE,
    intentPluginId: ID,
    intentProfile: { company: 'Acme' },
  })
  expect(await on.select().from(users).where(eq(users.email, email))).toEqual([])

  const admin = await signedIn(d.tenantId, 'admin', on)
  const invited = newEmail()
  const sent = await call(d, 'invite', { email: invited, host: d.host }, admin.cookie)
  expect(sent.status).toBe(200)
  const { invitationId } = await json<{ invitationId: string }>(sent)
  const [mail] = await on.select().from(emailOutbox).where(eq(emailOutbox.recipient, invited))
  expect(mail).toMatchObject({ reason: 'site_invitation', tenantId: d.tenantId })
  expect(mail?.link).toContain(`https://${d.host}/__auth/callback?token=`)
  const revoke = await call(d, 'revoke', { invitationId }, admin.cookie)
  expect(await json(revoke)).toEqual({ revoked: true })

  const partner = await signedIn(d.tenantId, ROLE, on)
  expect((await call(d, 'end', { userId: partner.user.id }, admin.cookie)).status).toBe(204)
  const left = await on.select().from(tenantUsers).where(eq(tenantUsers.userId, partner.user.id))
  expect(left).toEqual([])
}

describe('the external half of identityFor', () => {
  it('registers, invites, revokes and ends in an app of one organisation, with nothing new set', () =>
    asTheOneTenant(journey))

  it('does the same for a host bound to one organisation of many, row-level security enforced', async () => {
    await journey(deploy((await createTestTenant(db)).id, 'multi'), db)
  })

  it('registers on a public site host alone, and never where the request says it is', async () => {
    const d = deploy((await createTestTenant(db)).id, 'multi')
    const own = `https://app.x.test/api/hooks/${ID}/register`
    const headers = { Host: d.host, 'X-Forwarded-Host': d.host }
    const res = await post(d, own, { email: newEmail() }, headers)
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: 'site_not_bound' })
    expect(d.mail.sent).toEqual([])
  })

  it('takes no organisation, host or plugin id from what the visitor sent', async () => {
    const [mine, other] = [await createTestTenant(db), await createTestTenant(db)]
    const d = deploy(mine.id, 'multi')
    const email = newEmail()
    const sneaky = { tenantId: other.id, host: 'evil.test', pluginId: 'other' }
    const binding = { host: 'evil.test', tenant: { by: 'id', tenantId: other.id } }
    expect((await join(d, { email, ...sneaky, binding })).status).toBe(200)
    const [link] = await db.select().from(magicLinkTokens).where(eq(magicLinkTokens.email, email))
    expect(link).toMatchObject({
      intentTenantId: mine.id,
      intentHost: d.host,
      intentPluginId: ID,
    })
    const admin = await signedIn(mine.id, 'admin')
    const theirs = await signedIn(other.id, 'owner')
    const caller = { user: theirs.user, tenantId: other.id, role: 'owner' }
    const victim = await signedIn(other.id, ROLE)
    const res = await call(d, 'end', { userId: victim.user.id, caller, ...sneaky }, admin.cookie)
    expect(res.status).toBe(404)
  })

  it('invites, revokes and ends for a signed-in person, never an API key or nobody', async () => {
    const tenant = await createTestTenant(db)
    const d = deploy(tenant.id, 'multi')
    const admin = await signedIn(tenant.id, 'admin')
    const { key } = await createTestApiKey(db, tenant.id, admin.user.id, { scopes: ['*'] })
    const bodies = {
      invite: { email: newEmail(), host: d.host },
      revoke: { invitationId: crypto.randomUUID() },
      end: { userId: admin.user.id },
    }
    for (const [path, body] of Object.entries(bodies)) {
      const byKey = await call(d, path, body, bearerHeader(key))
      expect(byKey.status, `${path} by key`).toBe(403)
      const hook = `https://app.x.test/api/hooks/${ID}/${path}`
      expect((await post(d, hook, body)).status, `${path} by nobody`).toBe(401)
    }
    expect(
      await db
        .select()
        .from(magicLinkTokens)
        .where(and(eq(magicLinkTokens.intentTenantId, tenant.id)))
    ).toEqual([])
    // A session of the app's own is no visitor's.
    expect((await call(d, 'out', {}, admin.cookie)).status).toBe(401)
  })
})
