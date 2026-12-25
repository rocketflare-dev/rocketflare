/**
 * Somebody signed in invites an external person to a public site host, and a membership ends
 * (`identityFor(c, id).invite`, `revokeInvitation`, `endMembership`, `removeMember`): whose
 * organisation, what the inviter may learn, what each ending takes with it, and what a departure
 * means to a link sent before it and to one sent after.
 */
import {
  activityEvents,
  apiKeys,
  emailOutbox,
  invitationSendCounters,
  magicLinkTokens,
  tenantDepartures,
  tenants,
  tenantUsers,
  userSessions,
  users,
} from '@kit-app/db/schema'
import {
  createTestApiKey,
  createTestInvitation,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setUserBlocked } from '../../../src/admin/internal/admin'
import { type DatabaseHandle, rows, tenantDatabase } from '../../../src/db/client'
import {
  endSiteMembership,
  revokeSiteInvitation,
} from '../../../src/identity/sign-in/internal/site-access'
import { platformActingAs } from '../../../src/jobs/internal/job-actor'
import { acceptInvitation } from '../../../src/org/invitations'
import { removeMember } from '../../../src/org/members'
import { buildAbility, personActor, roleMatrixOf } from '../../../src/permissions/internal'
import {
  consumeQueued,
  createWorld,
  invite,
  kitUnits,
  linksTo,
  MODES,
  member,
  newEmail,
  openScoped,
  PARTNER,
  PORTAL,
  redeem,
  register,
  roleOf,
  signIn,
  tokenIn,
  userBy,
  VENDOR,
  VENDORS,
  type World,
} from '../external-people-fixture'

const db = setupTestDatabase()

describe.each(MODES)('$TENANCY_MODE, row-level security $TENANT_SCOPE_MODE', mode => {
  let scoped: DatabaseHandle
  let w: World
  let admin: Awaited<ReturnType<typeof member>>
  beforeAll(() => {
    scoped = openScoped(mode)
  })
  afterAll(() => scoped.close())
  beforeEach(async () => {
    w = await createWorld(db, scoped.db, mode)
    admin = await member(db, w.tenantId, 'admin')
  })

  const refused = (reason: string) => ({ ok: false, reason })
  /** The token of the newest invitation mailed to `email`, read from the outbox. */
  const mailed = async (email: string) => {
    const rows = await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
    const newest = rows.sort((a, b) => +b.createdAt - +a.createdAt)[0]
    return newest?.text ? tokenIn(newest.text) : undefined
  }
  /** As if every invitation so far was sent ten minutes ago. */
  const later = (email: string) =>
    db
      .update(magicLinkTokens)
      .set({ createdAt: new Date(Date.now() - 600_000) })
      .where(eq(magicLinkTokens.email, email))
  const partner = async (email = newEmail()) => {
    const user = await createTestUser(db, { email })
    await linkUserToTenant(db, user.id, w.tenantId, PARTNER)
    const caller = { user, tenantId: w.tenantId, role: PARTNER, actor: undefined }
    return { user, caller }
  }
  const end = (userId: string, caller = admin.caller, pluginId = PORTAL) =>
    endSiteMembership(
      { ...w.deps, platform: w.deps.platform as never },
      {
        caller,
        pluginId,
        userId,
      }
    )

  /** Until some statement containing `text` waits for a lock another transaction holds. */
  const blockedOn = async (text: string) => {
    for (let i = 0; i < 500; i++) {
      const [row] = rows<{ n: number }>(
        await db.execute(sql`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and strpos(query, ${text}) > 0`)
      )
      if (row?.n) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw new Error(`nothing waited on ${text}`)
  }

  describe('inviting', () => {
    it('tells staff the setting that would let an address in, and an outside person only no', async () => {
      const { caller } = await partner()
      const fence = {
        ALLOWED_EMAIL_DOMAINS: ['corp.test'],
        PUBLIC_SITE_ANY_EMAIL_HOSTS: ['docs.x.test'],
      }
      // The world binds its hosts to this very object.
      Object.assign(w.deps.config, fence)
      const code = 'email_domain_not_allowed'
      const ask = (who: Parameters<typeof invite>[1]) => invite(w, who, newEmail())
      await expect(ask(admin.caller)).rejects.toMatchObject({
        statusCode: 403,
        code,
        message: expect.stringContaining(
          `set PUBLIC_SITE_ANY_EMAIL_HOSTS=docs.x.test,${w.binding.host} `
        ),
      })
      await expect(ask(caller)).rejects.toMatchObject({
        code,
        message: 'This address cannot sign in on this site',
      })
      w.deps.config.PUBLIC_SITE_ANY_EMAIL_HOSTS.push(w.binding.host)
      expect(await ask(admin.caller)).toMatchObject({ queued: 1 })
    })

    it('mails a seven-day link to the site, which joins them and names the invitation', async () => {
      const email = newEmail()
      const sent = await invite(w, admin.caller, email.toUpperCase(), { redirectTo: '/team' })
      expect(sent.queued).toBe(1)
      const days = (sent.expiresAt.getTime() - Date.now()) / 86_400_000
      expect(days).toBeGreaterThan(6.9)
      const token = await mailed(email)
      const done = await redeem(w, token)
      const user = await userBy(db, email)
      expect(done).toMatchObject({ ok: true, joined: true, role: PARTNER, redirectTo: '/team' })
      expect(w.admitted).toEqual([
        {
          tenantId: w.tenantId,
          userId: user?.id,
          email,
          role: PARTNER,
          via: 'invitation',
          joined: true,
          invitationId: sent.invitationId,
          invitedByUserId: admin.user.id,
        },
      ])
      const [row] = await db
        .select()
        .from(tenantUsers)
        .where(eq(tenantUsers.userId, user?.id as string))
      expect(row?.invitedByUserId).toBe(admin.user.id)
      await consumeQueued(w, db)
      expect(w.sent.map(m => m.to)).toEqual([email])
      expect(w.sent[0]?.text).toContain(`https://${w.binding.host}/`)
      expect(w.heard).toEqual([
        {
          name: 'kit.member.joined',
          payload: {
            userId: user?.id,
            role: PARTNER,
            external: true,
            via: 'invitation',
            pluginId: PORTAL,
            invitationId: sent.invitationId,
          },
        },
      ])
    })

    it('is for the caller’s own organisation’s hosts alone, and says no more', async () => {
      const at = (host: string) => invite(w, admin.caller, newEmail(), { host })
      const messages = []
      for (const host of [w.other.binding.host, 'nobody.x.test', 'app.x.test']) {
        const err = (await at(host).catch(e => e)) as Error & { code: string }
        expect(err.code, host).toBe('site_not_bound')
        messages.push(err.message.replace(host, 'HOST'))
      }
      expect(new Set(messages).size).toBe(1)
      await expect(at(w.sibling.host)).resolves.toBeTruthy()
    })

    it('offers only the plugin’s own registered external roles', async () => {
      for (const role of ['owner', 'member', 'fixtureStaff', VENDOR]) {
        await expect(invite(w, admin.caller, newEmail(), { role }), role).rejects.toMatchObject({
          code: 'external_role_not_offered',
        })
      }
    })

    it('tells staff what is wrong with a member here, and an external caller nothing', async () => {
      const staff = (await member(db, w.tenantId, 'member')).user.email
      const blocked = (await createTestUser(db, { email: newEmail(), blockedAt: new Date() })).email
      const barred = await partner()
      await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, barred.user.id))
      const required = { sso: async () => ({ required: true, blocks: ['core'] }) as never }
      const ask = (email: string, deps = {}) => invite(w, admin.caller, email, {}, deps)
      await expect(ask(staff)).rejects.toMatchObject({ code: 'already_staff' })
      await expect(ask(barred.user.email)).rejects.toMatchObject({ code: 'blocked' })
      await expect(ask(newEmail(), required)).rejects.toMatchObject({ code: 'sso_required' })

      const outside = (await partner()).caller
      const answers = []
      for (const email of [newEmail(), staff, blocked, (await partner()).user.email]) {
        const { invitationId, queued } = await invite(w, outside, email, {})
        answers.push({ named: typeof invitationId, queued })
      }
      const { queued } = await invite(w, outside, newEmail(), {}, required)
      answers.push({ named: 'string', queued })
      expect(new Set(answers.map(a => JSON.stringify(a)))).toEqual(
        new Set([JSON.stringify({ named: 'string', queued: 1 })])
      )
      // The mail goes out, and what it carries lets neither of them in.
      expect(await redeem(w, await mailed(staff))).toEqual(refused('not_external'))
      expect(await redeem(w, await mailed(blocked))).toEqual(refused('blocked'))
      await consumeQueued(w, db)
      expect(w.sent).toHaveLength(5)
    })

    it('tells staff nothing of an account that is no member here', async () => {
      const [blocked, platform, managed, elsewhere] = [
        await createTestUser(db, { email: newEmail(), blockedAt: new Date() }),
        await createTestUser(db, { email: newEmail(), isGlobalAdmin: true }),
        await createTestUser(db, { email: newEmail() }),
        await createTestUser(db, { email: newEmail() }),
      ]
      await linkUserToTenant(db, elsewhere.id, w.other.tenantId, 'owner')
      await db
        .insert(tenantUsers)
        .values({ tenantId: w.other.tenantId, userId: managed.id, role: 'member', source: 'idp' })
      Object.assign(w.deps.config, {
        OIDC_MANAGED_TENANCY: true,
        OIDC_ISSUER: 'https://idp.x.test',
        OIDC_CLIENT_ID: 'id',
      })
      for (const { email } of [blocked, platform, managed, elsewhere]) {
        expect((await invite(w, admin.caller, email)).queued, email).toBe(1)
      }
      // The link is where each is refused.
      const reasons = []
      for (const { email } of [blocked, platform, managed]) {
        reasons.push(await redeem(w, await mailed(email)))
      }
      expect(reasons).toEqual(['blocked', 'not_external', 'oidc_only'].map(refused))
    })

    it('holds one inviter to one mail an address in five minutes, revoked or not', async () => {
      const email = newEmail()
      const first = await invite(w, admin.caller, email)
      const again = () => invite(w, admin.caller, email)
      await expect(again()).rejects.toMatchObject({ statusCode: 429 })
      const by = { caller: admin.caller, pluginId: PORTAL }
      await revokeSiteInvitation(w.deps, { ...by, invitationId: first.invitationId })
      await expect(again()).rejects.toMatchObject({ statusCode: 429 })
      // Another inviter is not told of it, and does not end it.
      const second = await member(db, w.tenantId, 'admin')
      await expect(invite(w, second.caller, email)).resolves.toBeTruthy()
    })

    it('sends one mail for a double click', async () => {
      const email = newEmail()
      const all = await Promise.allSettled(
        Array.from({ length: 5 }, () => invite(w, admin.caller, email))
      )
      expect(all.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      expect(await linksTo(db, email)).toHaveLength(1)
    })

    it('replaces the inviter’s earlier link', async () => {
      const email = newEmail()
      await invite(w, admin.caller, email)
      const old = await mailed(email)
      await later(email)
      await db.delete(emailOutbox).where(eq(emailOutbox.recipient, email))
      await invite(w, admin.caller, email)
      expect(await redeem(w, old)).toEqual(refused('invalid_token'))
      expect(await redeem(w, await mailed(email))).toMatchObject({ ok: true })
    })

    it('counts against the inviter’s daily limit, and a refusal sends nothing', async () => {
      w = await createWorld(db, scoped.db, mode, { INVITATION_EMAILS_PER_USER_PER_DAY: '2' })
      admin = await member(db, w.tenantId, 'admin')
      await invite(w, admin.caller, newEmail())
      await invite(w, admin.caller, newEmail())
      const email = newEmail()
      await expect(invite(w, admin.caller, email)).rejects.toMatchObject({ statusCode: 429 })
      expect(await linksTo(db, email)).toEqual([])
    })

    it('counts external inviters apart from staff, against smaller limits of their own', async () => {
      const limits = {
        EXTERNAL_INVITATION_EMAILS_PER_USER_PER_DAY: '2',
        EXTERNAL_INVITATION_EMAILS_PER_TENANT_PER_DAY: '3',
        INVITATION_EMAILS_PER_TENANT_PER_DAY: '1',
      }
      w = await createWorld(db, scoped.db, mode, limits)
      admin = await member(db, w.tenantId, 'admin')
      const [one, two] = [(await partner()).caller, (await partner()).caller]
      const over = { statusCode: 429 }
      await invite(w, one, newEmail())
      await invite(w, one, newEmail())
      await expect(invite(w, one, newEmail())).rejects.toMatchObject(over)
      await invite(w, two, newEmail())
      await expect(invite(w, two, newEmail())).rejects.toMatchObject(over)
      // None of it was staff's, whose own limit is as it was.
      await expect(invite(w, admin.caller, newEmail())).resolves.toBeTruthy()
      await expect(invite(w, admin.caller, newEmail())).rejects.toMatchObject(over)
    })

    it('mails one person three times a day for all external inviters, and says nothing of it', async () => {
      const email = newEmail()
      const answers = []
      for (let i = 0; i < 5; i++) {
        answers.push(await invite(w, (await partner()).caller, email.toUpperCase()))
      }
      expect(answers.map(a => a.queued)).toEqual([1, 1, 1, 0, 0])
      expect(new Set(answers.map(a => Object.keys(a).join())).size).toBe(1)
      expect(new Set(answers.map(a => a.invitationId)).size).toBe(5)
      expect(
        await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
      ).toHaveLength(3)
      // Nor does it stop staff, or keep the address in the counter.
      expect((await invite(w, admin.caller, email)).queued).toBe(1)
      const scopes = await db.select().from(invitationSendCounters)
      expect(JSON.stringify(scopes)).not.toContain(email)
    })

    it('leaves the last link that was mailed working once the limit is reached', async () => {
      const email = newEmail()
      const { caller } = await partner()
      const sent = []
      for (let i = 0; i < 4; i++) {
        sent.push(await invite(w, caller, email))
        await later(email)
      }
      expect(sent.map(a => a.queued)).toEqual([1, 1, 1, 0])
      expect(sent[3]?.invitationId).toBe(sent[2]?.invitationId)
      const rows = await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
      const works = []
      for (const row of rows) works.push((await redeem(w, tokenIn(row.text as string))).ok)
      expect(works.filter(Boolean)).toHaveLength(1)
    })

    it('a member who is invited stays as they are, and the plugin is told', async () => {
      const { user } = await partner()
      await invite(w, admin.caller, user.email, { pluginId: VENDORS, role: VENDOR })
      expect(await redeem(w, await mailed(user.email))).toMatchObject({
        ok: true,
        joined: false,
        role: PARTNER,
      })
      expect(await roleOf(db, w.tenantId, user.id)).toBe(PARTNER)
      const other = await partner()
      await invite(w, admin.caller, other.user.email)
      await redeem(w, await mailed(other.user.email))
      expect(w.admitted).toEqual([expect.objectContaining({ joined: false, via: 'invitation' })])
      await consumeQueued(w, db)
      expect(w.heard).toEqual([])
    })

    it('tells the plugin of nobody who holds another plugin’s role', async () => {
      const vendor = await member(db, w.tenantId, VENDOR)
      await invite(w, admin.caller, vendor.user.email)
      expect(await redeem(w, await mailed(vendor.user.email))).toMatchObject({
        ok: true,
        joined: false,
        role: VENDOR,
      })
      expect(w.admitted).toEqual([])
    })

    it('is logged nowhere when there is no sender, outside development', async () => {
      for (const APP_ENV of ['staging', 'production']) {
        w = await createWorld(db, scoped.db, mode, { APP_ENV, EMAIL_SENDER: 'resend' })
        const email = newEmail()
        await invite(w, (await member(db, w.tenantId, 'admin')).caller, email)
        await consumeQueued(w, db)
        const log = w.logs.join('\n')
        expect(log).toContain('not delivered')
        for (const secret of [email, 'token=', w.tenantName])
          expect(log, APP_ENV).not.toContain(secret)
      }
    })

    it('is for a caller whose role the app declares', async () => {
      const nobody = { ...(await partner()).caller, role: 'retiredRole' }
      const staff = (await member(db, w.tenantId, 'member')).user.email
      for (const email of [newEmail(), staff]) {
        await expect(invite(w, nobody, email)).rejects.toMatchObject({ code: 'forbidden' })
        expect(await linksTo(db, email)).toEqual([])
      }
    })
  })

  describe('an invitation ends', () => {
    it('when it is revoked by its plugin, in its organisation', async () => {
      const email = newEmail()
      const { invitationId } = await invite(w, admin.caller, email)
      const token = await mailed(email)
      const revoke = (caller = admin.caller, pluginId = PORTAL, id = invitationId) =>
        revokeSiteInvitation(w.deps, { caller, pluginId, invitationId: id })
      const stranger = await member(db, w.other.tenantId, 'owner')
      expect(await revoke(stranger.caller)).toBe(false)
      expect(await revoke(admin.caller, VENDORS)).toBe(false)
      expect(await revoke(admin.caller, PORTAL, 'no-uuid')).toBe(false)
      const [open] = await linksTo(db, email)
      expect(open?.consumedAt).toBeNull()
      expect(await revoke()).toBe(true)
      expect(await revoke()).toBe(false)
      expect(await redeem(w, token)).toEqual(refused('invalid_token'))
    })

    it('when its sender leaves the organisation, or is blocked', async () => {
      const [left, blocked] = [newEmail(), newEmail()]
      const leaver = await partner()
      const second = await member(db, w.tenantId, 'admin')
      await invite(w, leaver.caller, left)
      await invite(w, second.caller, blocked)
      const tokens = [await mailed(left), await mailed(blocked)]
      await end(leaver.user.id)
      await setUserBlocked(db, { userId: second.user.id, blocked: true, units: w.units })
      for (const token of tokens) expect(await redeem(w, token)).toEqual(refused('invalid_token'))
    })

    it('at redemption too, should its sender’s standing have gone another way', async () => {
      const [gone, blocked] = [newEmail(), newEmail()]
      const second = await member(db, w.tenantId, 'admin')
      await invite(w, admin.caller, gone)
      await invite(w, second.caller, blocked)
      await db.delete(tenantUsers).where(eq(tenantUsers.userId, admin.user.id))
      await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, second.user.id))
      for (const email of [gone, blocked]) {
        expect(await redeem(w, await mailed(email))).toEqual(refused('invitation_revoked'))
        expect(await userBy(db, email)).toBeUndefined()
      }
    })
  })

  describe('an invitation is as good as its sender’s role', () => {
    /** Invited by somebody holding `before`, who holds `after` when the link is used. */
    const outcome = async (before: string, after: string, extra: object = {}) => {
      const email = newEmail()
      const sender = await member(db, w.tenantId, before)
      await invite(w, sender.caller, email)
      await db
        .update(tenantUsers)
        .set({ role: after as never })
        .where(eq(tenantUsers.userId, sender.user.id))
      if (Object.keys(extra).length > 0) {
        await db.update(users).set(extra).where(eq(users.id, sender.user.id))
      }
      const done = await redeem(w, await mailed(email))
      return done.ok ? 'ok' : done.reason
    }

    it('and ends when the role is lowered, or is one the app no longer declares', async () => {
      expect(await outcome('admin', 'viewer')).toBe('invitation_revoked')
      expect(await outcome('admin', 'member')).toBe('invitation_revoked')
      expect(await outcome('admin', 'retiredRole')).toBe('invitation_revoked')
      expect(await outcome(PARTNER, 'retiredRole')).toBe('invitation_revoked')
    })

    it('and stands while it is the same, or has been raised', async () => {
      expect(await outcome('admin', 'admin')).toBe('ok')
      expect(await outcome('admin', 'owner')).toBe('ok')
      expect(await outcome(PARTNER, PARTNER)).toBe('ok')
      expect(await outcome('admin', 'viewer', { isGlobalAdmin: true })).toBe('ok')
    })
  })

  describe('a role that changes while a membership is being ended', () => {
    /** Runs `then` where a unit's own work before the removal would take its time. */
    const whileEnding = (then: () => Promise<unknown>) => [
      ...w.units,
      { id: 'slow', kind: 'plugin', hooks: { beforeMembershipEnded: then } } as never,
    ]
    const setRole = (userId: string, role: string) =>
      db
        .update(tenantUsers)
        .set({ role: role as never })
        .where(and(eq(tenantUsers.userId, userId), eq(tenantUsers.tenantId, w.tenantId)))
    const untouched = async (userId: string, role: string) => {
      expect(await roleOf(db, w.tenantId, userId)).toBe(role)
      const left = await db
        .select()
        .from(tenantDepartures)
        .where(eq(tenantDepartures.userId, userId))
      expect(left).toEqual([])
      expect(
        await db.select().from(userSessions).where(eq(userSessions.userId, userId))
      ).toHaveLength(1)
    }
    const changed = { statusCode: 409, code: 'membership_changed' }

    it.each(['member', 'admin', 'owner'])(
      'leaves an external person made %s where they are',
      async role => {
        const { user } = await partner()
        await createTestSession(db, user.id, w.tenantId)
        const units = whileEnding(() => setRole(user.id, role))
        await expect(
          endSiteMembership(
            { ...w.deps, units, platform: w.deps.platform as never },
            { caller: admin.caller, pluginId: PORTAL, userId: user.id }
          )
        ).rejects.toMatchObject(changed)
        await untouched(user.id, role)
      }
    )

    it('leaves a member an admin was removing, made owner meanwhile', async () => {
      const staff = await member(db, w.tenantId, 'member')
      await member(db, w.tenantId, 'owner')
      await createTestSession(db, staff.user.id, w.tenantId)
      const units = whileEnding(() => setRole(staff.user.id, 'owner'))
      const ability = buildAbility({ role: 'admin', isGlobalAdmin: false, features: [] }, units)
      const enforced = mode.TENANT_SCOPE_MODE === 'enforce'
      const remove = removeMember(enforced ? tenantDatabase(scoped.db, w.tenantId) : scoped.db, {
        tenantId: w.tenantId,
        targetUserId: staff.user.id,
        actor: { user: admin.user, tenantUser: { role: 'admin' }, groups: [], ability } as never,
        units,
        after: { ...w.deps, units } as never,
      })
      await expect(remove).rejects.toMatchObject(changed)
      await untouched(staff.user.id, 'owner')
    })
  })

  it('a staff invitation accepted while a site link admits the same person takes the membership over', async () => {
    const email = newEmail()
    const user = await createTestUser(db, { email })
    const inviter = await member(db, w.tenantId, 'owner')
    const { token } = await createTestInvitation(db, {
      tenantId: w.tenantId,
      invitedByUserId: inviter.user.id,
      email,
      role: 'admin',
    } as never)
    // A connection of its own, since the redemption holds the other.
    const second = openScoped(mode)
    let accepting: Promise<{ role: string; joined: boolean }> | undefined
    // The redemption has written its row and not committed: the acceptance read none, and waits.
    w.onAdmitted.run = async () => {
      accepting = acceptInvitation(second.db, {
        token,
        user,
        sessionId: null,
        actor: null,
        roles: roleMatrixOf(w.units),
        emailDomains: w.deps.config,
      })
      accepting.catch(() => {})
      await blockedOn('insert into "tenant_users"')
    }
    expect(await redeem(w, await register(w, email))).toMatchObject({ ok: true, role: PARTNER })
    expect(await accepting).toMatchObject({ role: 'admin', joined: false })
    expect(await roleOf(db, w.tenantId, user.id)).toBe('admin')
    await second.close()
  })

  it('two links of one new person, used at once on two connections, make one account and admit both', async () => {
    const email = newEmail()
    const [first, other] = [await register(w, email), await register(w, email)]
    const second = openScoped(mode)
    let overtaken: ReturnType<typeof redeem> | undefined
    // The first has written the account and not committed: the second read none, and waits to write it.
    w.onAdmitted.run = async () => {
      w.onAdmitted.run = undefined
      overtaken = redeem(w, other, { db: second.db })
      overtaken.catch(() => {})
      await blockedOn('insert into "users"')
    }
    expect(await redeem(w, first)).toMatchObject({ ok: true, joined: true })
    expect(await overtaken).toMatchObject({ ok: true, joined: false, role: PARTNER })
    await second.close()
  })

  describe('leaving', () => {
    it('ends the person’s sessions, keys and links here, and nothing elsewhere', async () => {
      const { user } = await partner()
      const elsewhere = w.other.tenantId
      await linkUserToTenant(db, user.id, elsewhere, 'member')
      const [here, there] = [
        await createTestSession(db, user.id, w.tenantId),
        await createTestSession(db, user.id, elsewhere),
      ]
      expect(here).not.toBe(there)
      const keys = [
        await createTestApiKey(db, w.tenantId, user.id, { scopes: ['*'] }),
        await createTestApiKey(db, elsewhere, user.id, { scopes: ['*'] }),
      ]
      const token = await signIn(w, user.email)
      const other = await signIn(w, user.email)
      await invite(w, admin.caller, user.email)
      const invited = await mailed(user.email)

      await end(user.id)

      expect(await roleOf(db, w.tenantId, user.id)).toBeUndefined()
      const sessions = await db.select().from(userSessions).where(eq(userSessions.userId, user.id))
      expect(sessions.map(s => s.selectedTenantId)).toEqual([elsewhere])
      const rows = await db.select().from(apiKeys).where(eq(apiKeys.createdByUserId, user.id))
      expect(rows).toHaveLength(keys.length)
      for (const row of rows) expect(!!row.revokedAt).toBe(row.tenantId === w.tenantId)
      for (const link of [token, other, invited]) {
        expect(await redeem(w, link)).toEqual(refused('invalid_token'))
      }
      const departures = await db
        .select()
        .from(tenantDepartures)
        .where(eq(tenantDepartures.userId, user.id))
      expect(departures).toEqual([expect.objectContaining({ tenantId: w.tenantId })])
      const [gone] = await db
        .select()
        .from(activityEvents)
        .where(
          and(eq(activityEvents.tenantId, w.tenantId), eq(activityEvents.type, 'member.removed'))
        )
      expect(gone).toMatchObject({ subjectId: user.id, metadata: { role: PARTNER, self: false } })
      await consumeQueued(w, db)
      const payload = { userId: user.id, role: PARTNER, external: true, how: 'removed' }
      expect(w.heard).toContainEqual({ name: 'kit.member.left', payload })
    })

    it('tells the subscribers of somebody who left by themselves', async () => {
      const { user, caller } = await partner()
      await end(user.id, caller)
      await consumeQueued(w, db)
      const payload = { userId: user.id, role: PARTNER, external: true, how: 'left' }
      expect(w.heard).toEqual([{ name: 'kit.member.left', payload }])
      expect(w.logs.join('\n')).not.toMatch(/lost_access|error/)
    })

    it('is for holders of the plugin’s own role: staff, others and strangers are 404', async () => {
      const staff = await member(db, w.tenantId, 'member')
      const { user } = await partner()
      const vendor = await member(db, w.tenantId, VENDOR)
      const stranger = await member(db, w.other.tenantId, PARTNER)
      for (const id of [staff.user.id, vendor.user.id, stranger.user.id, 'no-uuid']) {
        await expect(end(id), id).rejects.toMatchObject({ statusCode: 404 })
      }
      await expect(end(user.id, admin.caller, VENDORS)).rejects.toMatchObject({ statusCode: 404 })
      expect(await roleOf(db, w.other.tenantId, stranger.user.id)).toBe(PARTNER)
      expect(await roleOf(db, w.tenantId, user.id)).toBe(PARTNER)
    })

    it('through the People page does the same, and leaves staff’s sessions and keys alone', async () => {
      const { user } = await partner()
      const staff = await member(db, w.tenantId, 'member')
      const owner = await member(db, w.tenantId, 'owner')
      for (const id of [user.id, staff.user.id]) {
        await createTestSession(db, id, w.tenantId)
        await createTestApiKey(db, w.tenantId, id, { scopes: ['*'] })
        const ability = buildAbility({ role: 'owner', isGlobalAdmin: false, features: [] }, w.units)
        const own = mode.TENANT_SCOPE_MODE === 'enforce'
        await removeMember(own ? tenantDatabase(scoped.db, w.tenantId) : scoped.db, {
          tenantId: w.tenantId,
          targetUserId: id,
          actor: { user: owner.user, tenantUser: { role: 'owner' }, groups: [], ability } as never,
          units: w.units,
          after: w.deps as never,
        })
      }
      const kept = async (id: string) => ({
        sessions: (await db.select().from(userSessions).where(eq(userSessions.userId, id))).map(
          s => s.selectedTenantId
        ),
        revoked: (await db.select().from(apiKeys).where(eq(apiKeys.createdByUserId, id))).map(
          k => !!k.revokedAt
        ),
      })
      expect(await kept(user.id)).toEqual({ sessions: [], revoked: [true] })
      expect(await kept(staff.user.id)).toEqual({ sessions: [null], revoked: [false] })
      await consumeQueued(w, db)
      // Staff have no event yet: the payload says whose it is.
      expect(w.heard).toHaveLength(1)
    })

    it('is for good until somebody invites them again', async () => {
      const { user } = await partner()
      await invite(w, admin.caller, user.email)
      await end(user.id)
      expect(await register(w, user.email)).toBeUndefined()
      expect(await signIn(w, user.email)).toBeUndefined()
      await later(user.email)
      await db.delete(emailOutbox).where(eq(emailOutbox.recipient, user.email))
      await invite(w, admin.caller, user.email)
      const back = await mailed(user.email)
      expect(await redeem(w, back)).toMatchObject({ ok: true, joined: true })
      // They are a member again: leaving once more stands against the invitation they used.
      await end(user.id)
      expect(await redeem(w, back)).toEqual(refused('invalid_token'))
    })

    it('an invitation from before the departure is refused though nothing ended it', async () => {
      const email = newEmail()
      await invite(w, admin.caller, email)
      const user = await createTestUser(db, { email })
      await db.insert(tenantDepartures).values({
        tenantId: w.tenantId,
        userId: user.id,
        how: 'removed',
        departedAt: new Date(Date.now() + 1000),
      })
      expect(await redeem(w, await mailed(email))).toEqual(refused('departed'))
    })
  })

  it('an external person’s invitation is mailed, and their leaving told, after they have gone', async () => {
    const { user, caller } = await partner()
    // The platform a request of theirs has: its jobs are refused once they are no member.
    const person = { userId: user.id, tenantId: w.tenantId, role: PARTNER, groupIds: [] }
    const platform = platformActingAs(w.deps.platform, personActor('session', person))
    const email = newEmail()
    await invite(w, caller, email, {}, { platform })
    await endSiteMembership(
      { ...w.deps, platform: platform as never },
      { caller, pluginId: PORTAL, userId: user.id }
    )
    await consumeQueued(w, db)
    expect(w.sent.map(m => m.to)).toEqual([email])
    expect(w.heard.map(e => e.name)).toEqual(['kit.member.left'])
  })

  it('a deleted organisation takes its links with it', async () => {
    const gone = await createTestTenant(db)
    const email = newEmail()
    const at = { host: 'gone.x.test', tenant: { by: 'id', tenantId: gone.id } } as const
    const token = await register(w, email, { binding: at })
    expect(token).toBeTruthy()
    await db.delete(tenants).where(eq(tenants.id, gone.id))
    expect(await linksTo(db, email)).toEqual([])
  })

  it('needs its plugin on, and its role registered, to be sent', async () => {
    await expect(
      invite(w, admin.caller, newEmail(), {}, { units: kitUnits({}) })
    ).rejects.toMatchObject({ code: 'external_role_not_offered' })
  })
})
