/**
 * `ALLOWED_EMAIL_DOMAINS`, the deployment's email-domain fence. Unset, every address signs in as
 * before. Set, only an address whose domain is listed, exactly and in any case, signs in, is
 * admitted, is invited or accepts an invitation; a subdomain of a listed domain is another domain;
 * a `BOOTSTRAP_ADMIN_EMAILS` address always passes. A magic link is never minted or mailed to an
 * address outside it, and the request answers the same 202. The OAuth and OIDC callbacks are
 * `auth-oauth.test.ts` and `auth-oidc.test.ts` ("ALLOWED_EMAIL_DOMAINS").
 */

import { loadConfig } from '@kit-app/config'
import {
  accessRequests,
  magicLinkTokens,
  oauthProviders,
  teamInvitations,
  tenantUsers,
  users,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import {
  createTestEnv,
  RecordingSendEmail,
  type TestEnv,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { identityFor, type PluginSignInInput, provisionFor } from '@rocketflare/kit-sdk/identity'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { RecordingJobsQueue, testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { decideAccessRequest } from '../../../src/admin/internal/admin'
import { contractsMiddleware } from '../../../src/http/middleware/contracts'
import { unitsMiddleware } from '../../../src/http/middleware/units'
import { createRouter } from '../../../src/http/router'
import { admitUser, emailDomainAllowed } from '../../../src/identity/admission'
import { SESSION_COOKIE_NAME } from '../../../src/identity/sessions/cookies'
import { requestMagicLink } from '../../../src/identity/sign-in/magic-link-sign-in'
import { createInvitation } from '../../../src/org/invitations'

/** A bare router with the app's units and contracts mounted, as the app's own routes have them. */
const hostRouter = () => {
  const router = createRouter()
  router.use('*', unitsMiddleware(testHost.units))
  router.use('*', contractsMiddleware(testHost.contracts))
  return router
}

// Multi-tenant behaviour: the mode is pinned here, whatever TENANCY_MODE .env.test sets.
vi.stubEnv('TENANCY_MODE', 'multi')

const db = setupTestDatabase()
const logger = { debug() {}, info() {}, warn() {}, error() {} }
const jobs = new RecordingJobsQueue()

const bootstrapAdmin = `boss_${uniqueId().toLowerCase()}@personal.test`
/** A deployment that admits `fence.test` only (and its bootstrap admin), signing up anyone else. */
const fenced = (overrides: Record<string, unknown> = {}) =>
  createTestEnv({
    SIGNUP_MODE: 'open',
    ALLOWED_EMAIL_DOMAINS: 'fence.test',
    BOOTSTRAP_ADMIN_EMAILS: bootstrapAdmin,
    ...overrides,
  })
const inFence = () => `in_${uniqueId().toLowerCase()}@fence.test`
const outside = () => `out_${uniqueId().toLowerCase()}@elsewhere.test`

function location(res: Response): URL {
  return new URL(res.headers.get('location') ?? '', 'http://localhost:3001')
}

describe('the config var', () => {
  it('reads a comma list, lowercased, a leading @ dropped; blank is no restriction', () => {
    expect(
      loadConfig(fenced({ ALLOWED_EMAIL_DOMAINS: '@Fence.TEST, other.co.uk' }))
        .ALLOWED_EMAIL_DOMAINS
    ).toEqual(['fence.test', 'other.co.uk'])
    expect(loadConfig(createTestEnv({ ALLOWED_EMAIL_DOMAINS: '' })).ALLOWED_EMAIL_DOMAINS).toEqual(
      []
    )
    expect(loadConfig(createTestEnv()).ALLOWED_EMAIL_DOMAINS).toEqual([])
  })

  it('refuses something that is not a domain name', () => {
    expect(() => loadConfig(createTestEnv({ ALLOWED_EMAIL_DOMAINS: 'fence' }))).toThrow(
      /ALLOWED_EMAIL_DOMAINS/
    )
    expect(() => loadConfig(createTestEnv({ ALLOWED_EMAIL_DOMAINS: 'a@fence.test' }))).toThrow(
      /ALLOWED_EMAIL_DOMAINS/
    )
  })
})

describe('emailDomainAllowed', () => {
  const cfg = loadConfig(fenced())

  it('admits a listed domain exactly, in any case; refuses another, a subdomain and no domain', () => {
    expect(emailDomainAllowed(cfg, 'a@fence.test')).toBe(true)
    expect(emailDomainAllowed(cfg, 'A@FENCE.Test')).toBe(true)
    expect(emailDomainAllowed(cfg, 'a@elsewhere.test')).toBe(false)
    expect(emailDomainAllowed(cfg, 'a@eu.fence.test')).toBe(false)
    expect(emailDomainAllowed(cfg, 'a@notfence.test')).toBe(false)
    expect(emailDomainAllowed(cfg, 'fence.test')).toBe(false)
  })

  it('always admits a BOOTSTRAP_ADMIN_EMAILS address; with no list, everyone', () => {
    expect(emailDomainAllowed(cfg, bootstrapAdmin.toUpperCase())).toBe(true)
    expect(emailDomainAllowed(loadConfig(createTestEnv()), 'a@elsewhere.test')).toBe(true)
  })
})

describe('POST /auth/magic-link/request', () => {
  const mailer = () => {
    const binding = new RecordingSendEmail()
    return { binding, env: fenced({ EMAIL_SENDER: 'cloudflare', EMAIL: binding }) }
  }
  const ask = (email: string, env: TestEnv) =>
    request('/auth/magic-link/request', { method: 'POST' }, { json: { email }, env })
  const tokensFor = (email: string) =>
    db.select().from(magicLinkTokens).where(eq(magicLinkTokens.email, email.toLowerCase()))

  it('an address outside the domains: the same 202, no token minted, no mail sent', async () => {
    const { binding, env } = mailer()
    const email = outside()
    const res = await ask(email, env)
    expect(res.status).toBe(202)
    expect(await json(res)).toEqual({ ok: true })
    expect(await tokensFor(email)).toHaveLength(0)
    expect(binding.sent).toHaveLength(0)
  })

  it('an address in a listed domain, in any case: a token and a mail', async () => {
    const { binding, env } = mailer()
    const email = inFence().toUpperCase()
    expect((await ask(email, env)).status).toBe(202)
    expect(await tokensFor(email)).toHaveLength(1)
    expect(binding.sent).toHaveLength(1)
  })

  it('a subdomain of a listed domain is another domain: nothing minted', async () => {
    const { binding, env } = mailer()
    const email = `sub_${uniqueId().toLowerCase()}@eu.fence.test`
    expect((await ask(email, env)).status).toBe(202)
    expect(await tokensFor(email)).toHaveLength(0)
    expect(binding.sent).toHaveLength(0)
  })

  it('the bootstrap admin gets a link from any domain', async () => {
    const { binding, env } = mailer()
    expect((await ask(bootstrapAdmin, env)).status).toBe(202)
    expect(binding.sent.some(m => m.to === bootstrapAdmin)).toBe(true)
  })
})

describe('the magic-link confirm', () => {
  /** A link minted directly (as before the fence), then confirmed under it. */
  async function confirm(email: string, env: TestEnv) {
    const { verifyUrl } = await requestMagicLink(db, loadConfig(createTestEnv()), logger, { email })
    const token = new URL(verifyUrl).searchParams.get('token') ?? ''
    return request(
      '/auth/magic-link/verify',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: 'http://localhost:3000',
        },
        body: new URLSearchParams({ token }).toString(),
      },
      { env }
    )
  }

  it('refuses a new address outside the domains and creates nobody', async () => {
    const email = outside()
    const res = await confirm(email, fenced())
    expect(location(res).searchParams.get('error')).toBe('email_domain_not_allowed')
    expect(res.headers.getSetCookie().some(c => c.startsWith(`${SESSION_COOKIE_NAME}=`))).toBe(
      false
    )
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(0)
  })

  it('refuses an existing account outside the domains: the fence is for every sign-in', async () => {
    const user = await createTestUser(db, { email: outside() })
    const res = await confirm(user.email, fenced())
    expect(location(res).searchParams.get('error')).toBe('email_domain_not_allowed')
  })

  it('signs in an address in a listed domain', async () => {
    const res = await confirm(inFence(), fenced())
    expect(res.status).toBe(303)
    expect(location(res).searchParams.get('error')).toBeNull()
  })
})

describe('admitUser', () => {
  it('refuses outside the domains whatever else would admit: an invitation, the IdP, open sign-up', async () => {
    const cfg = loadConfig(fenced())
    const { tenant, user: owner } = await createTestTenantWithUser(db, 'owner')
    const email = outside()
    await createInvitation(db, loadConfig(createTestEnv()), logger, jobs, {
      tenantId: tenant.id,
      email,
      role: 'member',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    for (const admittedBy of [undefined, 'idp' as const]) {
      const result = await admitUser(
        db,
        cfg,
        { email, verified: true, proof: 'kit', admittedBy },
        logger,
        kit
      )
      expect(result).toEqual({ ok: false, reason: 'email_domain_not_allowed' })
    }
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(0)
  })

  it('the bootstrap admin is admitted, and promoted, from any domain', async () => {
    const result = await admitUser(
      db,
      loadConfig(fenced({ SIGNUP_MODE: 'invite_only' })),
      { email: bootstrapAdmin, verified: true, proof: 'kit' },
      logger,
      kit
    )
    expect(result.ok && result.user.isGlobalAdmin).toBe(true)
  })
})

describe('invitations', () => {
  async function owner(env: TestEnv) {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner', { email: inFence() })
    return {
      user,
      tenant,
      cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
      env,
    }
  }

  it('inviting an address outside the domains is 403 email_domain_not_allowed, and nothing is sent', async () => {
    const o = await owner(fenced())
    const email = outside()
    const res = await request(
      '/api/invitations',
      { method: 'POST', headers: o.cookie },
      { json: { email, role: 'member' }, env: o.env }
    )
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: 'email_domain_not_allowed' })
    expect(
      await db.select().from(teamInvitations).where(eq(teamInvitations.email, email))
    ).toHaveLength(0)
    const allowed = await request(
      '/api/invitations',
      { method: 'POST', headers: o.cookie },
      { json: { email: inFence(), role: 'member' }, env: o.env }
    )
    expect(allowed.status).toBe(201)
  })

  it('a bulk invite skips each address outside the domains and says why', async () => {
    const o = await owner(fenced())
    const out = outside()
    const res = await request(
      '/api/invitations/bulk',
      { method: 'POST', headers: o.cookie },
      { json: { emails: [out, inFence()], role: 'member' }, env: o.env }
    )
    expect(res.status).toBe(200)
    const body = await json<{ results: Array<{ email: string; status: string; reason?: string }> }>(
      res
    )
    expect(body.results.find(r => r.email === out)).toMatchObject({
      status: 'skipped',
      reason: 'email_domain_not_allowed',
    })
    expect(body.results.filter(r => r.status === 'invited')).toHaveLength(1)
  })

  it('accepting an invitation sent before the fence, to an address outside it, is refused', async () => {
    const o = await owner(fenced())
    const invitee = await createTestUser(db, { email: outside() })
    const { token } = await createInvitation(db, loadConfig(createTestEnv()), logger, jobs, {
      tenantId: o.tenant.id,
      email: invitee.email,
      role: 'member',
      inviter: o.user,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const cookie = sessionCookieHeader(await createTestSession(db, invitee.id, null))
    const res = await request(
      `/api/invite/${token}/accept`,
      { method: 'POST', headers: cookie },
      { env: o.env }
    )
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: 'email_domain_not_allowed' })
    const unfenced = await request(
      `/api/invite/${token}/accept`,
      { method: 'POST', headers: cookie },
      { env: createTestEnv() }
    )
    expect(unfenced.status).toBe(200)
  })
})

describe("a plugin's identity provider", () => {
  const PLUGIN = 'acme-sso'
  const env = fenced({ APP_ENV: 'production', APP_URL: 'https://app.example' })
  const config = loadConfig(env)
  const fixture = hostRouter()
  fixture.use('*', async (c, next) => {
    c.set('db', db as never)
    c.set('config', config)
    c.set('logger', logger as never)
    await next()
  })
  fixture.get('/callback', c =>
    identityFor(c, PLUGIN).signIn(JSON.parse(c.req.query('a') ?? '{}') as PluginSignInInput)
  )
  const signIn = async (assertion: PluginSignInInput) => {
    const res = await request(
      `/callback?${new URLSearchParams({ a: JSON.stringify(assertion) })}`,
      {},
      { env, app: fixture }
    )
    return res.headers.get('location') ?? ''
  }

  it('cannot sign in a new address outside the domains', async () => {
    const email = outside()
    expect(
      await signIn({ subject: `c|${uniqueId()}`, email, emailVerified: true, linkByEmail: true })
    ).toContain('error=email_domain_not_allowed')
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(0)
  })

  it('cannot sign in a person it already linked, once their account is outside the domains', async () => {
    const user = await createTestUser(db, { email: outside() })
    const subject = `c|${uniqueId()}`
    await db.insert(oauthProviders).values({
      userId: user.id,
      provider: `plugin:${PLUGIN}`,
      providerUserId: subject,
      email: user.email,
    })
    expect(
      await signIn({ subject, email: inFence(), emailVerified: true, linkByEmail: true })
    ).toContain('error=email_domain_not_allowed')
  })
})

describe('what outlives the sign-in', () => {
  it('a pre-fence invitation to an address outside it is not resent', async () => {
    const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner', {
      email: inFence(),
    })
    const cookie = sessionCookieHeader(await createTestSession(db, owner.id, tenant.id))
    const { invitation } = await createInvitation(db, loadConfig(createTestEnv()), logger, jobs, {
      tenantId: tenant.id,
      email: outside(),
      role: 'member',
      inviter: owner,
      actor: { isGlobalAdmin: false, tenantUser: { role: 'owner' } },
    })
    const [before] = await db
      .select()
      .from(teamInvitations)
      .where(eq(teamInvitations.id, invitation.id))
    await db
      .update(teamInvitations)
      .set({ lastSentAt: new Date(Date.now() - 3_600_000) })
      .where(eq(teamInvitations.id, invitation.id))
    const res = await request(
      `/api/invitations/${invitation.id}/resend`,
      { method: 'POST', headers: cookie },
      { env: fenced() }
    )
    expect(res.status).toBe(403)
    expect(await json(res)).toMatchObject({ code: 'email_domain_not_allowed' })
    const [row] = await db
      .select()
      .from(teamInvitations)
      .where(eq(teamInvitations.id, invitation.id))
    expect(row?.tokenHash).toBe(before?.tokenHash)
  })

  it('a pre-fence access request from an address outside it cannot be approved', async () => {
    const admin = await createTestUser(db, { isGlobalAdmin: true, email: inFence() })
    const email = outside()
    const [pending] = await db.insert(accessRequests).values({ email }).returning()
    await expect(
      decideAccessRequest(db, loadConfig(fenced()), logger, jobs, {
        id: pending?.id as string,
        decision: {
          decision: 'approve',
          approve: { mode: 'new_org', name: 'Outside', slug: `out-${uniqueId().toLowerCase()}` },
        },
        admin,
        actor: null,
        units: kit.units,
        contracts: kit.contracts,
      } as never)
    ).rejects.toMatchObject({ statusCode: 403, code: 'email_domain_not_allowed' })
    expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(0)
    const [still] = await db
      .select()
      .from(accessRequests)
      .where(eq(accessRequests.id, pending?.id ?? ''))
    expect(still?.status).toBe('pending')
  })

  it("an API key whose maker is outside the fence stops working; one inside's still works", async () => {
    const { user: out, tenant } = await createTestTenantWithUser(db, 'owner', { email: outside() })
    const { user: ins } = await createTestTenantWithUser(db, 'owner', { email: inFence() })
    const outKey = await createTestApiKey(db, tenant.id, out.id)
    const insTenant = await db.select().from(tenantUsers).where(eq(tenantUsers.userId, ins.id))
    const insKey = await createTestApiKey(db, insTenant[0]?.tenantId ?? '', ins.id)
    expect((await request('/api/me', { headers: bearerHeader(outKey.key) })).status).toBe(200)
    const refused = await request(
      '/api/me',
      { headers: bearerHeader(outKey.key) },
      { env: fenced() }
    )
    expect(refused.status).toBe(403)
    expect(await json(refused)).toMatchObject({ code: 'email_domain_not_allowed' })
    expect(
      (await request('/api/me', { headers: bearerHeader(insKey.key) }, { env: fenced() })).status
    ).toBe(200)
  })

  describe("a plugin's provisioning", () => {
    const PLUGIN = 'acme-scim'
    const provision = () =>
      provisionFor(
        {
          db,
          config: loadConfig(fenced()),
          logger,
          env: fenced(),
          platform: testPlatform(createTestEnv()),
          units: testHost.units,
          contracts: testHost.contracts,
        } as never,
        PLUGIN
      )

    it('upsertUser will not link an existing account outside the fence, even by an allowed address', async () => {
      const user = await createTestUser(db, { email: outside() })
      const subject = `s|${uniqueId()}`
      await db.insert(oauthProviders).values({
        userId: user.id,
        provider: `plugin:${PLUGIN}`,
        providerUserId: subject,
        email: user.email,
      })
      await expect(
        provision().upsertUser({ subject, email: inFence(), emailVerified: true })
      ).rejects.toMatchObject({ statusCode: 403, code: 'email_domain_not_allowed' })
      await expect(
        provision().upsertUser({
          subject: `s|${uniqueId()}`,
          email: user.email,
          emailVerified: true,
          linkByEmail: true,
        })
      ).rejects.toMatchObject({ statusCode: 403, code: 'email_domain_not_allowed' })
    })

    it('setMembership will not grant a person outside the fence', async () => {
      const { tenant } = await createTestTenantWithUser(db, 'owner', { email: inFence() })
      const user = await createTestUser(db, { email: outside() })
      await expect(
        provision().setMembership({ tenantId: tenant.id, userId: user.id, role: 'member' })
      ).rejects.toMatchObject({ statusCode: 403, code: 'email_domain_not_allowed' })
      expect(
        await db.select().from(tenantUsers).where(eq(tenantUsers.userId, user.id))
      ).toHaveLength(0)
      const inside = await createTestUser(db, { email: inFence() })
      await expect(
        provision().setMembership({ tenantId: tenant.id, userId: inside.id, role: 'member' })
      ).resolves.toMatchObject({ role: 'member' })
    })
  })
})
