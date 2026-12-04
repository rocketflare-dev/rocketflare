/**
 * The identity seam's provisioning half, through the example plugin: `provisionFor(ctx, id)`
 * directly, with no route. The sign-in half drives the dev-only example SSO's routes, so it is
 * scaffold: `routes/sso.test.ts`.
 *
 * Everything runs the real database, because what is being proved is what the kit writes on the
 * plugin's behalf — a user, a provider link under `plugin:example-feature`, an `idp` membership —
 * none of which the plugin touches itself.
 */

import { allTables } from '@rocketflare/kit-sdk/db'
import { provisionFor } from '@rocketflare/kit-sdk/identity'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
  uniqueId,
} from '@rocketflare/kit-testkit/integration'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EXAMPLE_FEATURE_FLAG } from '../../src/contracts/index'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()

const PROVIDER = 'plugin:example-feature'

let tenantId: string
let ownerCookie: Record<string, string>

async function setFlagFor(tenant: string, enabled: boolean) {
  const { featureFlags, tenantFeatureOverrides } = allTables(db)
  await db
    .insert(featureFlags)
    .values({ key: EXAMPLE_FEATURE_FLAG, state: 'off' })
    .onConflictDoNothing()
  await db
    .insert(tenantFeatureOverrides)
    .values({ tenantId: tenant, flagKey: EXAMPLE_FEATURE_FLAG, enabled })
    .onConflictDoUpdate({
      target: [tenantFeatureOverrides.tenantId, tenantFeatureOverrides.flagKey],
      set: { enabled },
    })
}

function newEmail() {
  return `sso_${uniqueId().toLowerCase()}@example.test`
}

async function userByEmail(email: string) {
  const { users } = allTables(db)
  return db.query.users.findFirst({ where: sql`lower(${users.email}) = ${email}` })
}

async function membership(userId: string, tenant = tenantId) {
  const { tenantUsers } = allTables(db)
  return db.query.tenantUsers.findFirst({
    where: and(eq(tenantUsers.tenantId, tenant), eq(tenantUsers.userId, userId)),
  })
}

async function linksOf(userId: string) {
  const { oauthProviders } = allTables(db)
  return db
    .select({ provider: oauthProviders.provider, subject: oauthProviders.providerUserId })
    .from(oauthProviders)
    .where(eq(oauthProviders.userId, userId))
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenantId))
  await setFlagFor(tenantId, true)
})

afterAll(async () => {
  const { tenantFeatureOverrides } = allTables(db)
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(
        eq(tenantFeatureOverrides.flagKey, EXAMPLE_FEATURE_FLAG),
        eq(tenantFeatureOverrides.tenantId, tenantId)
      )
    )
})

describe('provisionFor', () => {
  const provision = () => provisionFor(makeJobCtx({ db }), 'example-feature')

  it('creates a person with a link and no session, and finds them both ways', async () => {
    const email = newEmail()
    const created = await provision().upsertUser({
      subject: `scim|${email}`,
      email,
      name: 'Pat Provisioned',
      emailVerified: true,
      linkByEmail: true,
    })
    expect(created).toMatchObject({ email, name: 'Pat Provisioned', blocked: false })
    expect(await provision().findUser({ subject: `scim|${email}` })).toEqual(created)
    expect(await provision().findUser({ email: email.toUpperCase() })).toEqual(created)
    expect(await linksOf(created.id)).toEqual([{ provider: PROVIDER, subject: `scim|${email}` }])
    const { userSessions } = allTables(db)
    const sessions = await db.select().from(userSessions).where(eq(userSessions.userId, created.id))
    expect(sessions).toHaveLength(0)

    const renamed = await provision().upsertUser({
      subject: `scim|${email}`,
      email,
      name: 'Pat Renamed',
      emailVerified: true,
      linkByEmail: true,
    })
    expect(renamed).toMatchObject({ id: created.id, name: 'Pat Renamed' })
  })

  it('never links an unverified email to an existing account, and keeps a block', async () => {
    const existing = await createTestUser(db)
    await expect(
      provision().upsertUser({
        subject: `scim|${existing.email}`,
        email: existing.email,
        emailVerified: false,
        linkByEmail: true,
      })
    ).rejects.toMatchObject({ code: 'email_unverified' })
    expect(await linksOf(existing.id)).toHaveLength(0)

    const blocked = await createTestUser(db, { blockedAt: new Date() })
    const result = await provision().upsertUser({
      subject: `scim|${blocked.email}`,
      email: blocked.email,
      emailVerified: true,
      linkByEmail: true,
    })
    expect(result).toMatchObject({ id: blocked.id, blocked: true })
  })

  it('links an existing account by email only when the plugin says it may (linkByEmail)', async () => {
    const existing = await createTestUser(db)
    await expect(
      provision().upsertUser({
        subject: `scim|${existing.email}`,
        email: existing.email,
        emailVerified: true,
      })
    ).rejects.toMatchObject({ code: 'account_exists' })
    expect(await linksOf(existing.id)).toHaveLength(0)

    const linked = await provision().upsertUser({
      subject: `scim|${existing.email}`,
      email: existing.email,
      emailVerified: true,
      linkByEmail: true,
    })
    expect(linked.id).toBe(existing.id)
    expect(await linksOf(existing.id)).toEqual([
      { provider: PROVIDER, subject: `scim|${existing.email}` },
    ])
  })

  it('sets an idp membership the members API then refuses to edit, and removes it', async () => {
    const email = newEmail()
    const person = await provision().upsertUser({
      subject: `scim|${email}`,
      email,
      emailVerified: true,
      linkByEmail: true,
    })
    expect(
      await provision().setMembership({ tenantId, userId: person.id, role: 'member' })
    ).toEqual({ role: 'member', source: 'idp' })

    const patch = await request(
      `/api/members/${person.id}`,
      { method: 'PATCH', headers: ownerCookie },
      { json: { role: 'admin' } }
    )
    expect(patch.status).toBe(409)
    expect(await json(patch)).toMatchObject({ code: 'idp_managed' })

    const members = await provision().listMembers({ tenantId })
    expect(members.find(m => m.userId === person.id)).toMatchObject({
      email,
      role: 'member',
      source: 'idp',
      blocked: false,
    })

    expect(await provision().removeMembership({ tenantId, userId: person.id })).toBe(true)
    expect(await membership(person.id)).toBeUndefined()
    expect(await provision().removeMembership({ tenantId, userId: person.id })).toBe(false)
  })

  it('leaves manual and owner rows alone', async () => {
    const manual = await createTestUser(db)
    await linkUserToTenant(db, manual.id, tenantId, 'member')
    expect(await provision().removeMembership({ tenantId, userId: manual.id })).toBe(false)
    expect(await membership(manual.id)).toMatchObject({ source: 'manual' })

    const owner = await createTestUser(db)
    await linkUserToTenant(db, owner.id, tenantId, 'owner')
    expect(await provision().setMembership({ tenantId, userId: owner.id, role: 'member' })).toEqual(
      {
        role: 'owner',
        source: 'manual',
      }
    )
  })

  it('deprovisions a leaver from ONE tenant: membership, pinned sessions and keys there go', async () => {
    const email = newEmail()
    const person = await provision().upsertUser({
      subject: `scim|${email}`,
      email,
      emailVerified: true,
      linkByEmail: true,
    })
    await provision().setMembership({ tenantId, userId: person.id, role: 'member' })
    // Their other tenant is the app's own (a manual row), with a session of its own.
    const other = await createTestTenant(db)
    await linkUserToTenant(db, person.id, other.id, 'member')
    const here = sessionCookieHeader(await createTestSession(db, person.id, tenantId))
    const there = sessionCookieHeader(await createTestSession(db, person.id, other.id))
    const { key } = await createTestApiKey(db, tenantId, person.id)
    const otherKey = (await createTestApiKey(db, other.id, person.id)).key
    expect((await request('/api/tenant', { headers: bearerHeader(key) })).status).toBe(200)
    expect((await request('/api/tenant', { headers: here })).status).toBe(200)

    expect(await provision().deprovision({ tenantId, userId: person.id })).toEqual({
      removed: true,
      sessionsEnded: 1,
      retained: null,
      blocked: false,
    })

    expect(await membership(person.id)).toBeUndefined()
    expect(await membership(person.id, other.id)).toMatchObject({ source: 'manual' })
    const { userSessions } = allTables(db)
    const left = await db
      .select({ selected: userSessions.selectedTenantId })
      .from(userSessions)
      .where(eq(userSessions.userId, person.id))
    expect(left).toEqual([{ selected: other.id }])
    // Nothing global: not blocked, and the other tenant still works by cookie and by key.
    expect((await userByEmail(email))?.blockedAt).toBeNull()
    const stillThere = await request('/api/tenant', { headers: there })
    expect(stillThere.status).toBe(200)
    expect(await json(stillThere)).toMatchObject({ id: other.id })
    expect((await request('/api/tenant', { headers: bearerHeader(otherKey) })).status).toBe(200)
    // The ended session and the key in the tenant they left no longer authenticate.
    expect((await request('/api/tenant', { headers: here })).status).toBe(401)
    const keyRes = await request('/api/tenant', { headers: bearerHeader(key) })
    expect(keyRes.status).toBe(401)
    expect(await json(keyRes)).toMatchObject({ statusCode: 401 })

    // Idempotent: a SCIM retry finds nothing to remove and nothing pinned.
    expect(await provision().deprovision({ tenantId, userId: person.id })).toEqual({
      removed: false,
      sessionsEnded: 0,
      retained: null,
      blocked: false,
    })
  })

  it('deprovision leaves a membership the IdP does not own, with its sessions', async () => {
    const manual = await createTestUser(db)
    await linkUserToTenant(db, manual.id, tenantId, 'admin')
    await createTestSession(db, manual.id, tenantId)
    expect(await provision().deprovision({ tenantId, userId: manual.id })).toEqual({
      removed: false,
      sessionsEnded: 0,
      retained: { role: 'admin', source: 'manual' },
      blocked: false,
    })
    expect(await membership(manual.id)).toMatchObject({ role: 'admin', source: 'manual' })
    const { userSessions } = allTables(db)
    const sessions = await db.select().from(userSessions).where(eq(userSessions.userId, manual.id))
    expect(sessions).toHaveLength(1)

    await expect(
      provision().deprovision({ tenantId: crypto.randomUUID(), userId: manual.id })
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('refuses a tenant or a person that does not exist', async () => {
    const someone = await createTestUser(db)
    const missing = crypto.randomUUID()
    await expect(
      provision().setMembership({ tenantId: missing, userId: someone.id, role: 'member' })
    ).rejects.toMatchObject({ statusCode: 404 })
    await expect(
      provision().setMembership({ tenantId, userId: missing, role: 'member' })
    ).rejects.toMatchObject({ statusCode: 404 })
    await expect(provision().listMembers({ tenantId: missing })).rejects.toMatchObject({
      statusCode: 404,
    })
  })
})
