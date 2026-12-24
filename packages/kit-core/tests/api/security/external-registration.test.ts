/**
 * An external person registers on a public site host, and returns to it
 * (`identityFor(c, id).register`, the sign-in request and `redeemSiteLink`): which organisation and
 * role a link gives, what one works for, what a visitor can learn about an address, and that using a
 * link happens once and in one piece. As one deployment of many organisations with row-level
 * security enforced, and as one of a single organisation without it.
 */
import { activityEvents, magicLinkTokens, tenants, tenantUsers, users } from '@kit-app/db/schema'
import { createTestUser, linkUserToTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { hashToken } from '../../../src/crypto/internal/hash'
import { asDatabaseOwner, type DatabaseHandle } from '../../../src/db/client'
import {
  requestSiteRegistration,
  requestSiteSignIn,
} from '../../../src/identity/sign-in/internal/site-access'
import {
  consumeMagicLinkToken,
  issueMagicLinkToken,
} from '../../../src/identity/sign-in/magic-link'
import { recordDeparture } from '../../../src/org/departures'
import {
  createWorld,
  kitUnits,
  linksTo,
  MODES,
  newEmail,
  offering,
  openScoped,
  PARTNER,
  PORTAL,
  redeem,
  register,
  roleOf,
  signIn,
  userBy,
  VENDOR,
  VENDORS,
  type World,
} from '../external-people-fixture'

const db = setupTestDatabase()

describe.each(MODES)('$TENANCY_MODE, row-level security $TENANT_SCOPE_MODE', mode => {
  let scoped: DatabaseHandle
  let w: World
  beforeAll(() => {
    scoped = openScoped(mode)
  })
  afterAll(() => scoped.close())
  beforeEach(async () => {
    w = await createWorld(db, scoped.db, mode)
  })

  const refused = (reason: string) => ({ ok: false, reason })
  const suspend = () =>
    db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, w.tenantId))

  /** Everybody a visitor could ask about, and whether they are mailed. */
  async function people() {
    const make = async (role: string | null, extra: object = {}) => {
      const user = await createTestUser(db, { email: newEmail(), ...extra })
      if (role) await linkUserToTenant(db, user.id, w.tenantId, role as never)
      return user.email
    }
    const left = await make(null)
    const { id } = (await userBy(db, left)) as { id: string }
    await recordDeparture(db, { tenantId: w.tenantId, userId: id, how: 'removed' })
    return {
      new: newEmail(),
      elsewhere: await make(null),
      partner: await make(PARTNER),
      staff: await make('member'),
      blocked: await make(PARTNER, { blockedAt: new Date() }),
      admin: await make(null, { isGlobalAdmin: true }),
      left,
    }
  }

  describe('registering', () => {
    it('writes nobody until the link is used, then a verified member of the host’s organisation', async () => {
      const email = newEmail()
      const token = await register(w, email, { redirectTo: '/deals?x=1' })
      expect(await userBy(db, email)).toBeUndefined()
      const done = await redeem(w, token)
      const user = await userBy(db, email)
      expect(done).toMatchObject({
        ok: true,
        tenantId: w.tenantId,
        role: PARTNER,
        host: w.binding.host,
        redirectTo: '/deals?x=1',
        joined: true,
        user: { id: user?.id },
      })
      expect(user).toMatchObject({ isGlobalAdmin: false, email })
      expect(user?.emailVerifiedAt).toBeInstanceOf(Date)
      const rows = await db
        .select()
        .from(tenantUsers)
        .where(eq(tenantUsers.userId, user?.id as string))
      expect(rows).toEqual([expect.objectContaining({ tenantId: w.tenantId, role: PARTNER })])
      const [joined] = await db
        .select()
        .from(activityEvents)
        .where(
          and(eq(activityEvents.tenantId, w.tenantId), eq(activityEvents.type, 'member.joined'))
        )
      expect(joined).toMatchObject({ metadata: { via: 'site_registration', role: PARTNER } })
    })

    it('gives a role the calling plugin offers and the app registered as external, or 403', async () => {
      for (const role of ['owner', 'admin', 'member', 'viewer', 'fixtureStaff', VENDOR, 'nobody']) {
        await expect(register(w, newEmail(), { role }), role).rejects.toMatchObject({
          code: 'external_role_not_offered',
        })
      }
      // Offered by its plugin, but not registered by the app.
      const units = [...kitUnits({}), offering(PORTAL, 'fixturePartner')]
      await expect(register(w, newEmail(), {}, { units })).rejects.toMatchObject({
        statusCode: 403,
      })
      await expect(
        register(w, newEmail(), { pluginId: VENDORS, role: VENDOR })
      ).resolves.toBeTruthy()
    })

    it('refuses a host that is no site, names no tenant by id, or whose tenant is suspended', async () => {
      const unbound = { host: 'x.test', tenant: { by: 'unit' } } as const
      for (const binding of [undefined, unbound]) {
        await expect(register(w, newEmail(), { binding })).rejects.toMatchObject({
          code: 'site_not_bound',
        })
        expect(await redeem(w, 'x', {}, binding ?? (null as never))).toEqual(
          refused('site_unavailable')
        )
      }
      await suspend()
      await expect(register(w, newEmail())).rejects.toMatchObject({ code: 'site_not_bound' })
    })

    it('never lands a platform or organisation admin address as one', async () => {
      const email = newEmail()
      const vars: Record<string, string> = { BOOTSTRAP_ADMIN_EMAILS: email }
      if (mode.TENANCY_MODE === 'single') vars.TENANT_ADMIN_EMAILS = email
      w = await createWorld(db, scoped.db, mode, vars)
      const done = await redeem(w, await register(w, email))
      expect(done).toMatchObject({ ok: true, role: PARTNER, user: { isGlobalAdmin: false } })
    })

    it('ignores SIGNUP_MODE: the site is the way in', async () => {
      w = await createWorld(db, scoped.db, mode, { SIGNUP_MODE: 'invite_only' })
      expect(await redeem(w, await register(w, newEmail()))).toMatchObject({ ok: true })
    })

    it('treats one address in two cases as one person', async () => {
      const email = newEmail()
      const token = await register(w, `  ${email.toUpperCase()} `)
      const first = await redeem(w, token)
      const again = await redeem(w, await signIn(w, email.toUpperCase()))
      expect(first).toMatchObject({ ok: true, joined: true, user: { email } })
      expect(again).toMatchObject({ ok: true, joined: false })
      expect(again.ok && first.ok && again.user.id === first.user.id).toBe(true)
    })

    it('finds an account stored in another case', async () => {
      const email = newEmail()
      const user = await createTestUser(db, { email: email.toUpperCase() })
      const done = await redeem(w, await register(w, email))
      expect(done).toMatchObject({ ok: true, user: { id: user.id } })
    })
  })

  describe('a link', () => {
    it('works on the host it was sent from alone, and stays usable there', async () => {
      const token = await register(w, newEmail())
      expect(await redeem(w, token, {}, w.sibling)).toEqual(refused('invalid_token'))
      expect(await redeem(w, token, {}, w.other.binding)).toEqual(refused('invalid_token'))
      const moved = { ...w.binding, tenant: w.other.binding.tenant }
      expect(await redeem(w, token, {}, moved)).toEqual(refused('invalid_token'))
      expect(await redeem(w, token)).toMatchObject({ ok: true })
    })

    it('is nothing to the app’s own sign-in, by the service or the route', async () => {
      const email = newEmail()
      const token = (await register(w, email)) as string
      expect(await consumeMagicLinkToken(db, token)).toMatchObject({ ok: false })
      // Nor to a Worker from before the column, which hashes whatever is posted and looks for that:
      // no string hashes to what is stored.
      const [{ tokenHash: stored } = { tokenHash: '' }] = await linksTo(db, email)
      expect(stored).toMatch(/^site:/)
      expect(await hashToken('x')).not.toContain(':')
      for (const posted of [token, stored, `site-link:${token}`, `site:${token}`]) {
        const theirs = eq(magicLinkTokens.tokenHash, await hashToken(posted))
        expect(await db.select().from(magicLinkTokens).where(theirs), posted).toEqual([])
      }
      const res = await request('/auth/magic-link/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: 'http://localhost',
        },
        body: new URLSearchParams({ token }),
      })
      expect(res.headers.get('location')).toContain('/login?error=invalid_token')
      expect(res.headers.get('set-cookie')).toBeNull()
      expect(await redeem(w, token)).toMatchObject({ ok: true })
    })

    it('stored under the app’s own hash, is still nothing to the app’s own sign-in', async () => {
      const email = newEmail()
      const { token } = await issueMagicLinkToken(db, email, null)
      const user = await createTestUser(db)
      await db
        .update(magicLinkTokens)
        .set({
          intentKind: 'invite',
          intentHost: w.binding.host,
          intentTenantId: w.tenantId,
          intentRole: PARTNER,
          intentPluginId: PORTAL,
          intentInvitedByUserId: user.id,
          intentInvitedAs: 'admin',
        })
        .where(eq(magicLinkTokens.email, email))
      expect(await consumeMagicLinkToken(db, token)).toMatchObject({ ok: false })
    })

    it('an ordinary sign-in link is nothing on a site host, and still signs in to the app', async () => {
      const email = newEmail()
      const { token } = await issueMagicLinkToken(db, email, null)
      expect(await redeem(w, token)).toEqual(refused('invalid_token'))
      expect(await consumeMagicLinkToken(db, token)).toMatchObject({ ok: true })
    })

    it('signs in once, however many ask at once', async () => {
      const email = newEmail()
      const token = await register(w, email)
      const all = await Promise.all(Array.from({ length: 5 }, () => redeem(w, token)))
      expect(all.filter(r => r.ok)).toHaveLength(1)
      expect(all.filter(r => !r.ok && r.reason === 'invalid_token')).toHaveLength(4)
      expect(w.admitted).toHaveLength(1)
      expect(await redeem(w, token)).toEqual(refused('invalid_token'))
    })

    it('two links of one new person make one account and one membership', async () => {
      const email = newEmail()
      const links = [await register(w, email), await register(w, email)]
      const all = await Promise.all(links.map(token => redeem(w, token)))
      expect(all.map(r => r.ok)).toEqual([true, true])
      expect(all.filter(r => r.ok && r.joined)).toHaveLength(1)
      expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(1)
    })

    it('expires', async () => {
      const email = newEmail()
      const token = await register(w, email)
      await db
        .update(magicLinkTokens)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(magicLinkTokens.email, email))
      expect(await redeem(w, token)).toEqual(refused('expired'))
    })

    it('refuses, and stays unused, while the role, the plugin or the organisation is gone', async () => {
      const email = newEmail()
      const token = await register(w, email)
      const without = (units: World['units']) => redeem(w, token, { units })
      expect(await without([...kitUnits({}), offering(PORTAL, 'fixturePartner')])).toEqual(
        refused('role_unavailable')
      )
      expect(await without(kitUnits())).toEqual(refused('role_unavailable'))
      await suspend()
      expect(await redeem(w, token)).toEqual(refused('site_unavailable'))
      expect(await userBy(db, email)).toBeUndefined()
      await db.update(tenants).set({ status: 'active' }).where(eq(tenants.id, w.tenantId))
      expect(await redeem(w, token)).toMatchObject({ ok: true })
    })

    it('leaves staff made in between as they were', async () => {
      const email = newEmail()
      const token = await register(w, email)
      const user = await createTestUser(db, { email })
      await linkUserToTenant(db, user.id, w.tenantId, 'admin')
      expect(await redeem(w, token)).toEqual(refused('not_external'))
      expect(await roleOf(db, w.tenantId, user.id)).toBe('admin')
    })

    it('refuses an account blocked in between, and a global admin', async () => {
      const [blocked, admin] = [newEmail(), newEmail()]
      const tokens = [await register(w, blocked), await register(w, admin)]
      await createTestUser(db, { email: blocked, blockedAt: new Date() })
      await createTestUser(db, { email: admin, isGlobalAdmin: true })
      expect(await redeem(w, tokens[0])).toEqual(refused('blocked'))
      expect(await redeem(w, tokens[1])).toEqual(refused('not_external'))
    })

    it('leads to its own host over https, never the app’s, and to a path on it alone', async () => {
      for (const redirectTo of ['https://evil.test/x', '//evil.test', '/\\evil.test', 'x', '']) {
        const done = await redeem(w, await register(w, newEmail(), { redirectTo }))
        expect(done, redirectTo).toMatchObject({ ok: true, redirectTo: '/' })
      }
      const [mail] = w.sent
      expect(mail?.text).toContain(`https://${w.binding.host}/__auth/callback?token=`)
      for (const body of [mail?.text, mail?.html, mail?.subject]) {
        expect(body).not.toContain('app.x.test')
        expect(body).not.toContain(w.deps.config.APP_NAME)
      }
      expect(mail?.subject).toContain(w.tenantName)
    })

    it('sends a stored path that is no path to the front page', async () => {
      const email = newEmail()
      const token = await register(w, email)
      await db
        .update(magicLinkTokens)
        .set({ redirectTo: 'https://evil.test' })
        .where(eq(magicLinkTokens.email, email))
      expect(await redeem(w, token)).toMatchObject({ redirectTo: '/' })
    })
  })

  describe('an address', () => {
    it('answers one way whoever it is, and is mailed only when it may come in', async () => {
      const all = await people()
      const registered: string[] = []
      const signedIn: string[] = []
      for (const [who, email] of Object.entries(all)) {
        if (await register(w, email)) registered.push(who)
        if (await signIn(w, email)) signedIn.push(who)
      }
      expect(registered).toEqual(['new', 'elsewhere', 'partner'])
      expect(signedIn).toEqual(['partner'])
      const [link] = await linksTo(db, all.partner)
      expect(link?.intentKind).toBe('sign_in')
    })

    it('is read by nothing before the answer', async () => {
      const all = await people()
      const held: (() => Promise<unknown>)[] = []
      const deps = { ...w.deps, defer: (fn: () => Promise<unknown>) => void held.push(fn) }
      for (const email of Object.values(all)) {
        await requestSiteSignIn(deps, { binding: w.binding, email })
      }
      expect(held).toHaveLength(Object.keys(all).length)
      expect(w.logs).toEqual([])
      expect(w.sent).toEqual([])
    })

    it('is in no log, and nor is a link', async () => {
      const all = await people()
      for (const email of Object.values(all)) {
        const token = await register(w, email)
        await signIn(w, email)
        await redeem(w, token, {}, w.sibling)
        await redeem(w, token)
        if (token) expect(w.logs.join('\n')).not.toContain(token)
        expect(w.logs.join('\n').toLowerCase()).not.toContain(email.split('@')[0])
      }
      // Nor when the database fails, whose error quotes its parameters.
      const failing = {
        ...w.deps.platform,
        mailer: { send: async () => Promise.reject(new Error(`no ${all.new}`)) },
      }
      const broken = {
        platform: failing,
        sso: async (emails: readonly string[]) => Promise.reject(new Error(`failed: ${emails}`)),
      }
      w.logs.length = 0
      await register(w, all.new, {}, broken as never)
      expect(w.logs.join('\n')).toContain('could not answer')
      expect(w.logs.join('\n')).not.toContain(all.new)
    })

    it('may be refused by the domain fence, single sign-on or an OIDC-only app, both times', async () => {
      const email = newEmail()
      const token = await register(w, email)
      const required = { sso: async () => ({ required: true, blocks: ['core'] }) as never }
      const fence = { ALLOWED_EMAIL_DOMAINS: ['corp.test'] }
      const config = { ...w.deps.config, ...fence }
      const oidc = {
        ...w.deps.config,
        AUTH_OIDC_ONLY: true,
        OIDC_ISSUER: 'https://idp.x.test',
        OIDC_CLIENT_ID: 'id',
      }
      const cases = [
        ['email_domain_not_allowed', { config }],
        ['oidc_only', { config: oidc }],
        ['sso_required', required],
      ] as const
      for (const [reason, deps] of cases) {
        expect(await register(w, newEmail(), {}, deps), reason).toBeUndefined()
        expect(await redeem(w, token, deps), reason).toEqual(refused(reason))
      }
      const open = { ...config, PUBLIC_SITE_ANY_EMAIL_HOSTS: [w.binding.host] }
      expect(await redeem(w, token, { config: open })).toMatchObject({ ok: true })
      // The host named, and no other.
      const elsewhere = { ...config, PUBLIC_SITE_ANY_EMAIL_HOSTS: [w.sibling.host] }
      expect(await register(w, newEmail(), {}, { config: elsewhere })).toBeUndefined()
    })
  })

  describe('limits', () => {
    it('stops registrations at the organisation’s daily limit, and never a member’s sign-in', async () => {
      w = await createWorld(db, scoped.db, mode, { REGISTRATION_EMAILS_PER_TENANT_PER_DAY: '2' })
      const member = await createTestUser(db, { email: newEmail() })
      await linkUserToTenant(db, member.id, w.tenantId, PARTNER)
      const sent = []
      for (let i = 0; i < 4; i++) sent.push(!!(await register(w, newEmail())))
      expect(sent).toEqual([true, true, false, false])
      expect(await signIn(w, member.email)).toBeTruthy()
      // Nor does the form say who has an account, once the day is used up.
      expect(await register(w, member.email)).toBeUndefined()
      // Another organisation has its own day.
      const other = { binding: w.other.binding }
      expect(await register(w, newEmail(), other)).toBeTruthy()
    })

    it('counts every registration, whoever has the address', async () => {
      const all = await people()
      for (const [who, email] of Object.entries(all)) {
        w = await createWorld(db, scoped.db, mode, { REGISTRATION_EMAILS_PER_TENANT_PER_DAY: '1' })
        if (who !== 'new' && who !== 'elsewhere') {
          const user = (await userBy(db, email)) as { id: string }
          const role = who === 'staff' ? 'member' : PARTNER
          if (who !== 'left') await linkUserToTenant(db, user.id, w.tenantId, role as never)
        }
        await register(w, email)
        expect(await register(w, newEmail()), who).toBeUndefined()
      }
      // One refused before the address is even looked at is a registration too.
      w = await createWorld(db, scoped.db, mode, { REGISTRATION_EMAILS_PER_TENANT_PER_DAY: '1' })
      const required = { sso: async () => ({ required: true, blocks: ['core'] }) as never }
      await register(w, newEmail(), {}, required)
      expect(await register(w, newEmail())).toBeUndefined()
    })

    it('counts simultaneous registrations one by one', async () => {
      w = await createWorld(db, scoped.db, mode, { REGISTRATION_EMAILS_PER_TENANT_PER_DAY: '3' })
      await Promise.all(Array.from({ length: 8 }, () => register(w, newEmail())))
      expect(w.sent).toHaveLength(3)
    })

    it('mails one mailbox five times in a while, and answers the sixth the same', async () => {
      const email = newEmail()
      for (let i = 0; i < 7; i++) await register(w, email)
      expect(w.sent).toHaveLength(5)
    })

    it('refuses the eleventh request in a minute from one address, whatever it asks', async () => {
      const deps = { ip: '203.0.113.9' }
      for (let i = 0; i < 10; i++) {
        if (i % 2) await signIn(w, newEmail(), deps)
        else await register(w, newEmail(), {}, deps)
      }
      await expect(signIn(w, newEmail(), deps)).rejects.toMatchObject({ statusCode: 429 })
      await expect(register(w, newEmail(), {}, deps)).rejects.toMatchObject({ statusCode: 429 })
    })
  })

  describe('the profile', () => {
    it('reaches the plugin that asked, once, in the transaction, and is kept nowhere', async () => {
      const email = newEmail()
      const profile = { company: 'Acme <b>', nested: { n: 1 } }
      const token = await register(w, email, { profile })
      let seen: string | undefined
      w.onAdmitted.run = async (tx, event) => {
        seen = await roleOf(tx as typeof db, event.tenantId, event.userId)
      }
      await redeem(w, token)
      expect(seen).toBe(PARTNER)
      expect(w.admitted).toEqual([
        {
          tenantId: w.tenantId,
          userId: (await userBy(db, email))?.id,
          email,
          role: PARTNER,
          via: 'registration',
          joined: true,
          profile,
        },
      ])
      const [link] = await linksTo(db, email)
      expect(link).toMatchObject({ intentProfile: null })
      const events = await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.tenantId, w.tenantId))
      expect(JSON.stringify(events)).not.toContain('Acme')
      // Signing in later tells the plugin nothing.
      await redeem(w, await signIn(w, email))
      expect(w.admitted).toHaveLength(1)
    })

    it('is dropped for somebody who is a member already', async () => {
      const user = await createTestUser(db, { email: newEmail() })
      await linkUserToTenant(db, user.id, w.tenantId, PARTNER)
      await redeem(w, await register(w, user.email, { profile: { company: 'Mine now' } }))
      expect(w.admitted).toEqual([])
      expect((await linksTo(db, user.email))[0]?.intentProfile).toBeNull()
    })

    it('is a JSON object of 4 KB that Postgres can store, or 400', async () => {
      const cyclic: Record<string, unknown> = {}
      cyclic.self = cyclic
      const bad = [
        'text',
        ['a'],
        { a: 'x'.repeat(4096) },
        { a: '€'.repeat(1400) },
        { a: 'nul \u0000' },
        { 'k\u0000': 1 },
        { deep: [{ a: '\ud800' }] },
        cyclic,
        { n: 1n },
      ]
      for (const profile of bad) {
        await expect(register(w, newEmail(), { profile })).rejects.toMatchObject({
          statusCode: 400,
        })
      }
      expect(await register(w, newEmail(), { profile: { a: 'x'.repeat(4000) } })).toBeTruthy()
    })

    it('a plugin that throws leaves no account, no member and a link that still works', async () => {
      const email = newEmail()
      const token = await register(w, email, { profile: { a: 1 } })
      w.onAdmitted.run = async () => {
        throw new Error('no such firm')
      }
      await expect(redeem(w, token)).rejects.toThrow('no such firm')
      expect(await userBy(db, email)).toBeUndefined()
      w.onAdmitted.run = undefined
      expect(await redeem(w, token)).toMatchObject({ ok: true, joined: true })
      expect(w.admitted.at(-1)?.profile).toEqual({ a: 1 })
    })
  })

  describe('the browser that registered', () => {
    const profile = { company: 'Typed by a stranger' }

    it('alone gives the plugin the profile; from any other the person is admitted without it', async () => {
      const strangers = await register(w, newEmail(), { profile })
      for (const nonce of ['', 'made-up', strangers as string]) {
        const token = await register(w, newEmail(), { profile })
        const done = await redeem(w, token, {}, w.binding, nonce)
        expect(done, nonce).toMatchObject({ ok: true, joined: true })
        expect(w.admitted.at(-1), nonce).not.toHaveProperty('profile')
      }
      const token = await register(w, newEmail(), { profile })
      const theirs = w.nonces.get(strangers as string)
      await redeem(w, token, {}, w.binding, theirs)
      expect(w.admitted.at(-1)).not.toHaveProperty('profile')
      await redeem(w, strangers)
      expect(w.admitted.at(-1)?.profile).toEqual(profile)
    })

    it('without one there is no profile either', async () => {
      const token = (await register(w, newEmail(), { profile })) as string
      w.nonces.delete(token)
      expect(await redeem(w, token)).toMatchObject({ ok: true, joined: true })
      expect(w.admitted.at(-1)).not.toHaveProperty('profile')
    })

    it('is handed a nonce before the address is read, the same shape whoever it is', async () => {
      const all = await people()
      const shapes = new Set<string>()
      const seen = new Set<string>()
      for (const email of Object.values(all)) {
        const deps = { ...w.deps, defer: () => {} }
        const what = { binding: w.binding, pluginId: PORTAL, role: PARTNER, email }
        const answer = await requestSiteRegistration(deps, what)
        shapes.add(`${Object.keys(answer)} ${answer.profileNonce.length}`)
        seen.add(answer.profileNonce)
      }
      expect(shapes.size).toBe(1)
      expect(seen.size).toBe(Object.keys(all).length)
    })

    it('is remembered by a hash, cleared with the profile', async () => {
      const email = newEmail()
      const token = (await register(w, email, { profile })) as string
      const [open] = await linksTo(db, email)
      expect(open?.intentProfileNonceHash).toBeTruthy()
      expect(JSON.stringify(open)).not.toContain(w.nonces.get(token))
      await redeem(w, token)
      const [used] = await linksTo(db, email)
      expect(used).toMatchObject({ intentProfile: null, intentProfileNonceHash: null })
    })
  })

  describe('the plugin’s hook', () => {
    it('has the organisation’s own handle: it reads and writes no other’s rows', async () => {
      const enforced = mode.TENANT_SCOPE_MODE === 'enforce'
      const theirs = await createTestUser(db)
      await linkUserToTenant(db, theirs.id, w.other.tenantId, 'member')
      let seen: string[] = []
      let owner = 0
      w.onAdmitted.run = async (tx, event) => {
        const inside = async (on: typeof tx) =>
          (await on.select({ id: tenants.id }).from(tenants)).map(t => t.id)
        seen = [...(await inside(tx)), ...(await tx.transaction(inside))]
        // The person just admitted is one it may read, and its writes are part of the whole.
        expect(await tx.select().from(users).where(eq(users.id, event.userId))).toHaveLength(1)
        await tx.insert(activityEvents).values({ tenantId: event.tenantId, type: 'fixture.told' })
        owner = (await asDatabaseOwner(tx, inside)).length
      }
      const email = newEmail()
      expect(await redeem(w, await register(w, email))).toMatchObject({ ok: true })
      // Without row-level security the plugin's own filter is all there is.
      if (enforced) expect(new Set(seen)).toEqual(new Set([w.tenantId]))
      else expect(seen.length).toBeGreaterThan(2)
      expect(owner).toBeGreaterThan(1)
      const told = and(
        eq(activityEvents.tenantId, w.tenantId),
        eq(activityEvents.type, 'fixture.told')
      )
      expect(await db.select().from(activityEvents).where(told)).toHaveLength(1)

      w.onAdmitted.run = async tx => {
        await tx.insert(activityEvents).values({ tenantId: w.other.tenantId, type: 'fixture.told' })
      }
      const second = newEmail()
      const token = await register(w, second)
      if (!enforced) return
      await expect(redeem(w, token)).rejects.toThrow()
      expect(await userBy(db, second)).toBeUndefined()
      w.onAdmitted.run = undefined
      expect(await redeem(w, token)).toMatchObject({ ok: true })
    })
  })

  describe('with no mail sender', () => {
    const silent = async (APP_ENV: string) => {
      w = await createWorld(db, scoped.db, mode, { APP_ENV, EMAIL_SENDER: 'resend' })
      const deps = { platform: { ...w.deps.platform, mailer: undefined } } as never
      const email = newEmail()
      await register(w, email, {}, deps)
      await register(w, email, {}, deps)
      return { email, log: w.logs.join('\n') }
    }

    it.each(['staging', 'production'])('logs neither the person nor the link in %s', async env => {
      const { email, log } = await silent(env)
      expect(log).toContain('not delivered')
      for (const secret of [email, 'token=', w.tenantName, 'Confirm']) {
        expect(log, secret).not.toContain(secret)
      }
    })

    it('logs the link in development, where it is how a developer signs in', async () => {
      const { log } = await silent('development')
      expect(log).toContain('/__auth/callback?token=')
    })
  })

  it('somebody who left does not walk back in, by a new link or one from before', async () => {
    const email = newEmail()
    const before = await register(w, email)
    const user = await createTestUser(db, { email })
    await recordDeparture(db, { tenantId: w.tenantId, userId: user.id, how: 'left' })
    expect(await register(w, email)).toBeUndefined()
    expect(await redeem(w, before)).toEqual(refused('departed'))
    expect(await roleOf(db, w.tenantId, user.id)).toBeUndefined()
  })

  it('a sign-in link is no way in once the membership is gone', async () => {
    const user = await createTestUser(db, { email: newEmail() })
    await linkUserToTenant(db, user.id, w.tenantId, PARTNER)
    const token = await signIn(w, user.email)
    await db.delete(tenantUsers).where(eq(tenantUsers.userId, user.id))
    expect(await redeem(w, token)).toEqual(refused('not_a_member'))
  })
})
