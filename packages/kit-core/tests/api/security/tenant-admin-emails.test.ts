/**
 * `TENANT_ADMIN_EMAILS`: under `TENANCY_MODE=single`, the addresses that auto-join the one tenant
 * as `admin` instead of the app's join role. The rules this file holds:
 *
 * - the match is the whole address, case-insensitively: a neighbour (another local part, another
 *   domain, a subdomain) joins with the join role;
 * - only the kit's own VERIFIED sign-in earns it (a magic link, dev login, a provider that said
 *   verified): an unverified admission and a plugin's identity provider join with the join role;
 * - it decides the role at the first join only: a member already in the tenant is not promoted
 *   when added to the list, and an admin is never demoted when taken off it;
 * - the config refuses it under `TENANCY_MODE=multi` and for an address `ALLOWED_EMAIL_DOMAINS`
 *   would never let sign in.
 */

import { loadConfig } from '@kit-app/config'
import { activityEvents, type Tenant, tenantUsers, users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { admitUser } from '../../../src/identity/admission'
import { getSingleTenant } from '../../../src/org/internal/tenant-creation'

const db = setupTestDatabase()
const logger = { debug() {}, info() {}, warn() {}, error() {} }

const listedAdmin = () => `admin_${uniqueId().toLowerCase()}@acme.test`
const staff = () => `staff_${uniqueId().toLowerCase()}@acme.test`

/** A single-tenant deployment with open sign-up and `admins` listed. */
const single = (admins: string, overrides: Record<string, unknown> = {}) =>
  createTestEnv({
    TENANCY_MODE: 'single',
    SIGNUP_MODE: 'open',
    TENANT_ADMIN_EMAILS: admins,
    ...overrides,
  })

let tenant: Tenant
beforeAll(async () => {
  // THE tenant is the oldest row; make sure there is one on a fresh database.
  tenant = (await getSingleTenant(db)) ?? (await createTestTenant(db))
})

async function roleOf(email: string): Promise<string | undefined> {
  const user = await db.query.users.findFirst({ where: eq(users.email, email.toLowerCase()) })
  if (!user) return undefined
  const row = await db.query.tenantUsers.findFirst({
    where: and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, user.id)),
  })
  return row?.role
}

function devLogin(email: string, env: ReturnType<typeof single>) {
  return request('/auth/dev-login', { method: 'POST' }, { json: { email }, env })
}

describe('the config', () => {
  it('parses a lower-cased list; blank is none', () => {
    const cfg = loadConfig(single(' Ada@Acme.TEST, bob@acme.test ,'))
    expect(cfg.TENANT_ADMIN_EMAILS).toEqual(['ada@acme.test', 'bob@acme.test'])
    expect(loadConfig(single('')).TENANT_ADMIN_EMAILS).toEqual([])
    expect(loadConfig(createTestEnv({ TENANCY_MODE: 'multi' })).TENANT_ADMIN_EMAILS).toEqual([])
  })

  it('refuses an entry that is not an address', () => {
    expect(() => loadConfig(single('acme.test'))).toThrow(/TENANT_ADMIN_EMAILS/)
  })

  it('refuses a list under TENANCY_MODE=multi, where there is no one tenant to join', () => {
    expect(() => loadConfig(createTestEnv({ TENANT_ADMIN_EMAILS: listedAdmin() }))).toThrow(
      /TENANT_ADMIN_EMAILS.*TENANCY_MODE=single/
    )
  })

  it('refuses an address ALLOWED_EMAIL_DOMAINS would never let sign in', () => {
    expect(() =>
      loadConfig(single('a@elsewhere.test', { ALLOWED_EMAIL_DOMAINS: 'acme.test' }))
    ).toThrow(/TENANT_ADMIN_EMAILS.*ALLOWED_EMAIL_DOMAINS/)
    expect(
      loadConfig(single('a@acme.test', { ALLOWED_EMAIL_DOMAINS: 'acme.test' })).TENANT_ADMIN_EMAILS
    ).toEqual(['a@acme.test'])
  })
})

describe('the first join', () => {
  it('a listed address joins THE tenant as admin, in any case, and the activity says so', async () => {
    const email = listedAdmin()
    const res = await devLogin(email.toUpperCase(), single(`Other@acme.test, ${email}`))
    expect(res.status).toBe(200)
    expect(await json(res)).toMatchObject({ tenant: { id: tenant.id, role: 'admin' } })
    expect(await roleOf(email)).toBe('admin')
    const user = await db.query.users.findFirst({ where: eq(users.email, email) })
    const joined = await db.query.activityEvents.findFirst({
      where: and(
        eq(activityEvents.userId, user?.id ?? ''),
        eq(activityEvents.type, 'member.joined')
      ),
    })
    expect(joined?.metadata).toMatchObject({ via: 'single_tenant_auto_join', role: 'admin' })
  })

  it('a listed address in a different case on the list still matches', async () => {
    const email = listedAdmin()
    expect((await devLogin(email, single(email.toUpperCase()))).status).toBe(200)
    expect(await roleOf(email)).toBe('admin')
  })

  it('an address not on the list joins with the join role', async () => {
    const email = staff()
    expect((await devLogin(email, single(listedAdmin()))).status).toBe(200)
    expect(await roleOf(email)).toBe('member')
  })

  it('the whole address must match: a neighbour of a listed address is a member', async () => {
    const listed = listedAdmin()
    const [local] = listed.split('@')
    const neighbours = [
      `x${listed}`,
      `${local}@eu.acme.test`,
      `${local}@acme.test.evil`,
      `${local}x@acme.test`,
    ]
    const env = single(listed)
    for (const email of neighbours) {
      expect((await devLogin(email, env)).status, email).toBe(200)
      expect(await roleOf(email), email).toBe('member')
    }
  })

  it('a magic link (verified, the kit’s own proof) earns it through admitUser', async () => {
    const email = listedAdmin()
    const cfg = loadConfig(single(email))
    const admitted = await admitUser(db, cfg, { email, verified: true, proof: 'kit' }, logger, kit)
    expect(admitted.ok).toBe(true)
    expect(await roleOf(email)).toBe('admin')
  })

  it('an unverified admission joins with the join role', async () => {
    const email = listedAdmin()
    const cfg = loadConfig(single(email))
    const admitted = await admitUser(db, cfg, { email, verified: false, proof: 'kit' }, logger, kit)
    expect(admitted.ok).toBe(true)
    expect(await roleOf(email)).toBe('member')
  })

  it('a plugin’s identity provider asserting a listed address joins with the join role', async () => {
    const email = listedAdmin()
    const cfg = loadConfig(single(email))
    const admitted = await admitUser(
      db,
      cfg,
      { email, verified: true, proof: 'plugin' },
      logger,
      kit
    )
    expect(admitted.ok).toBe(true)
    expect(await roleOf(email)).toBe('member')
  })
})

describe('after the first join', () => {
  it('a member added to the list later is not promoted by signing in again', async () => {
    const email = staff()
    const user = await createTestUser(db, { email, emailVerifiedAt: new Date() })
    await linkUserToTenant(db, user.id, tenant.id, 'member')
    expect((await devLogin(email, single(email))).status).toBe(200)
    const cfg = loadConfig(single(email))
    await admitUser(db, cfg, { email, verified: true, proof: 'kit' }, logger, kit)
    expect(await roleOf(email)).toBe('member')
  })

  it('an admin taken off the list is never demoted', async () => {
    const email = listedAdmin()
    expect((await devLogin(email, single(email))).status).toBe(200)
    expect(await roleOf(email)).toBe('admin')
    expect((await devLogin(email, single(listedAdmin()))).status).toBe(200)
    expect(await roleOf(email)).toBe('admin')
  })
})
