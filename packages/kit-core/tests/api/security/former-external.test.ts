/**
 * The account of an external person who has left is deleted (`deleteFormerExternal`): only when
 * nothing in the deployment needs it, never against something happening at the same moment, and
 * without letting the address walk back in. As one deployment of many organisations with row-level
 * security enforced, and as one of a single organisation without it.
 */
import { loadConfig } from '@kit-app/config'
import {
  accessRequests,
  activityEvents,
  files,
  invitationSendCounters,
  magicLinkTokens,
  oauthProviders,
  teamInvitations,
  tenantDepartureKeys,
  tenantErasedDepartures,
  tenants,
  tenantUsers,
  userSessions,
  users,
} from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestInvitation,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { enterSupport, leaveSupport, setGlobalAdmin } from '../../../src/admin/internal/admin'
import { hashToken } from '../../../src/crypto/internal/hash'
import { type DatabaseHandle, type KitDatabase, rows, tenantDatabase } from '../../../src/db/client'
import { APP_ROLE } from '../../../src/db/internal/rls'
import { admitUser } from '../../../src/identity/admission'
import { resealDepartureKeys } from '../../../src/identity/erased-departures'
import {
  applyIdentityEvent,
  reconcileIdpClaims,
  removeIdpMembership,
} from '../../../src/identity/idp/internal/idp-tenancy'
import { deleteFormerExternal } from '../../../src/identity/internal/former-external'
import { endSiteMembership } from '../../../src/identity/sign-in/internal/site-access'
import { endMembership } from '../../../src/org/end-membership'
import { getSingleTenant } from '../../../src/org/internal/tenant-creation'
import { createInvitation, resendInvitation } from '../../../src/org/invitations'
import { personActor } from '../../../src/permissions/internal'
import {
  createWorld,
  invite,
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
  tokenIn,
  userBy,
  type World,
} from '../external-people-fixture'

const db = setupTestDatabase()
const refused = (reason: string) => ({ ok: false, reason })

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

  const end = (userId: string, tenantId = w.tenantId) =>
    endSiteMembership(
      { ...w.deps, platform: w.deps.platform as never },
      { caller: { ...admin.caller, tenantId }, pluginId: PORTAL, userId }
    )
  /** Somebody who registered on the site and has left; their registration link is used. */
  async function leaver(email = newEmail()) {
    const done = await redeem(w, await register(w, email))
    if (!done.ok) throw new Error(done.reason)
    await end(done.user.id)
    return { id: done.user.id, email }
  }
  const erase = (userId: string, tenantId = w.tenantId, more: object = {}) =>
    deleteFormerExternal(
      { db: w.deps.db, config: w.deps.config, logger: w.deps.logger, actor: undefined, ...more },
      { tenantId, userId }
    )
  const erasedIn = (...ids: string[]) =>
    db.select().from(tenantErasedDepartures).where(inArray(tenantErasedDepartures.tenantId, ids))
  const accountOf = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0]
  const kept = async (id: string, why: string) => {
    expect(await accountOf(id), why).toBeDefined()
    expect(await erasedIn(w.tenantId, w.other.tenantId), why).toEqual([])
    expect(w.logs.at(-1), why).toContain(`"reason":"${why}"`)
  }
  /** Give back links that ended or were deleted: what a race with either leaves. */
  const revive = async (links: Awaited<ReturnType<typeof linksTo>>) => {
    for (const link of links) {
      await db
        .insert(magicLinkTokens)
        .values({ ...link, consumedAt: null })
        .onConflictDoUpdate({ target: magicLinkTokens.id, set: { consumedAt: null } })
    }
  }
  const inviteToken = async (email: string) => {
    await invite(w, admin.caller, email)
    const { emailOutbox } = await import('@kit-app/db/schema')
    const sent = await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
    return tokenIn(sent.at(-1)?.text ?? '')
  }

  /**
   * `check` over a database where a table of the app's, whose one column is `column`, refers to the
   * person. The tables are temporary and stand beside `users`: a foreign key to `users` itself takes
   * a lock on it that deadlocks with the tests running at the same time. The refusal is Postgres's
   * own, raised where the account would be deleted.
   */
  async function referredTo(
    id: string,
    column: string,
    check: (on: World['deps']['db']) => Promise<void>
  ) {
    type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
    const over = (tx: Tx): Tx =>
      new Proxy(tx, {
        get(target, key, receiver) {
          if (key === 'transaction') {
            return (run: (inner: Tx) => Promise<unknown>) =>
              target.transaction(inner => run(over(inner)))
          }
          if (key === 'delete') {
            return (table: unknown) =>
              table === users
                ? { where: () => target.execute(sql`delete from app_people where id = ${id}`) }
                : target.delete(table as typeof users)
          }
          return Reflect.get(target, key, receiver)
        },
      })
    await db.transaction(async tx => {
      await tx.execute(sql.raw('create temp table app_people (id uuid primary key) on commit drop'))
      await tx.execute(sql.raw(`create temp table app_notes (${column}) on commit drop`))
      for (const table of ['app_people', 'app_notes']) {
        await tx.execute(sql`insert into ${sql.identifier(table)} values (${id})`)
      }
      await check(over(tx) as never)
    })
  }

  describe('the account', () => {
    it('goes with what is the person’s, and the organisation’s records stay with nobody named', async () => {
      const p = await leaver()
      await createTestSession(db, p.id, null as never)
      await db
        .insert(oauthProviders)
        .values({ userId: p.id, provider: 'google', providerUserId: p.id, email: p.email } as never)
      const note = { tenantId: w.tenantId, userId: p.id, type: 'deal.viewed', actorKind: 'person' }
      await db.insert(activityEvents).values(note as never)

      expect(await erase(p.id)).toBe(true)

      expect(await accountOf(p.id)).toBeUndefined()
      expect(await db.select().from(userSessions).where(eq(userSessions.userId, p.id))).toEqual([])
      const links = eq(oauthProviders.providerUserId, p.id)
      expect(await db.select().from(oauthProviders).where(links)).toEqual([])
      const log = await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.tenantId, w.tenantId))
      expect(log.filter(e => e.userId === p.id)).toEqual([])
      expect(log.map(e => e.type).sort()).toEqual([
        'deal.viewed',
        'member.account_deleted',
        'member.joined',
        'member.removed',
      ])
      expect(await erase(p.id)).toBe(false)
    })

    it('leaves a trace that does not say whose it is', async () => {
      const p = await leaver()
      await erase(p.id)
      const [trace] = await erasedIn(w.tenantId)
      expect(trace?.addressHash).toMatch(/^[0-9a-f]{64}$/)
      const [key] = await db
        .select()
        .from(tenantDepartureKeys)
        .where(eq(tenantDepartureKeys.tenantId, w.tenantId))
      expect(key?.keyEnc).toMatch(/^v1\./)
      expect(JSON.stringify([trace, key, w.logs])).not.toContain(p.email.split('@')[0])
      // The same address in another organisation is another hash.
      const [again] = [
        await redeem(
          w,
          await register(w, p.email, { binding: w.other.binding }),
          {},
          w.other.binding
        ),
      ]
      if (!again?.ok) throw new Error('not admitted')
      await end(again.user.id, w.other.tenantId)
      expect(await erase(again.user.id, w.other.tenantId)).toBe(true)
      const [theirs] = await erasedIn(w.other.tenantId)
      expect(theirs?.addressHash).not.toBe(trace?.addressHash)
    })

    it('names who deleted it, unless that was the person', async () => {
      const by = (userId: string) => ({
        actor: personActor('session', {
          userId,
          tenantId: w.tenantId,
          role: 'admin',
          groupIds: [],
        }),
      })
      const [first, second] = [await leaver(), await leaver()]
      expect(await erase(first.id, w.tenantId, by(admin.user.id))).toBe(true)
      expect(await erase(second.id, w.tenantId, by(second.id))).toBe(true)
      const log = await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.type, 'member.account_deleted'))
      const who = (id: string) => log.find(e => e.subjectId === id)
      expect(who(first.id)).toMatchObject({ userId: admin.user.id, actorKind: 'person' })
      expect(who(second.id)).toMatchObject({ userId: null, actorKind: null })
    })

    it('stays while anything needs it', async () => {
      const patch = (id: string, set: object) => db.update(users).set(set).where(eq(users.id, id))
      const cases: [string, (p: { id: string; email: string }) => Promise<unknown>][] = [
        ['member', p => linkUserToTenant(db, p.id, w.other.tenantId, PARTNER)],
        ['member', p => linkUserToTenant(db, p.id, w.tenantId, PARTNER)],
        ['not_external', p => patch(p.id, { externalOnly: false })],
        ['global_admin', p => patch(p.id, { isGlobalAdmin: true })],
        ['blocked', p => patch(p.id, { blockedAt: new Date() })],
        [
          'invited',
          p =>
            createTestInvitation(db, {
              tenantId: w.other.tenantId,
              email: p.email,
              invitedByUserId: admin.user.id,
            }),
        ],
        [
          'has_files',
          p =>
            db.insert(files).values({
              tenantId: w.tenantId,
              ownerUserId: p.id,
              scope: 'documents',
              key: `tenants/${p.id}`,
              filename: 'f',
              contentType: 'text/plain',
              sizeBytes: 1,
            }),
        ],
      ]
      for (const [why, arrange] of cases) {
        const p = await leaver()
        await arrange(p)
        expect(await erase(p.id), why).toBe(false)
        await kept(p.id, why)
      }
      const p = await leaver()
      expect(await erase(p.id, w.other.tenantId)).toBe(false)
      await kept(p.id, 'not_found')
      const config = { ...w.deps.config, OAUTH_ENCRYPTION_KEY: undefined }
      expect(await erase(p.id, w.tenantId, { config })).toBe(false)
      await kept(p.id, 'no_encryption_key')
    })

    // Of the app's own: refused outright, set to nothing where something must be, or a rule broken by it.
    it.each([
      ['23503', 'u uuid references app_people(id)'],
      ['23502', 'u uuid not null references app_people(id) on delete set null'],
      ['23514', 'u uuid references app_people(id) on delete set null check (u is not null)'],
      ['23001', 'u uuid references app_people(id) on delete cascade'],
    ])('stays when a table refuses to lose the person: %s', async (code, column) => {
      const p = await leaver()
      await referredTo(p.id, column, async on => {
        if (code === '23001') {
          await on.execute(
            sql.raw(`create or replace function pg_temp.app_no() returns trigger language plpgsql as
              $$ begin raise exception 'no' using errcode = 'restrict_violation'; end $$;
              create trigger t before delete on app_notes
              for each row execute function pg_temp.app_no()`)
          )
        }
        expect(await erase(p.id, w.tenantId, { db: on })).toBe(false)
        expect(await on.select().from(users).where(eq(users.id, p.id))).toHaveLength(1)
      })
      await kept(p.id, 'referenced')
      expect(w.logs.at(-1)).toContain(code)
    })

    it('stays when the organisation’s key can no longer be opened', async () => {
      expect(await erase((await leaver()).id)).toBe(true)
      const p = await leaver()
      const config = { ...w.deps.config, OAUTH_ENCRYPTION_KEY: 'another-key-notasecret-0123456789' }
      expect(await erase(p.id, w.tenantId, { config })).toBe(false)
      expect(await accountOf(p.id)).toBeDefined()
      expect(await erasedIn(w.tenantId)).toHaveLength(1)
      expect(w.logs.at(-1)).toContain('"reason":"encryption_key_unreadable"')
      expect(await erase(p.id)).toBe(true)
    })

    it('stays while they ask for access, and goes with the request once that is decided', async () => {
      for (const named of [true, false]) {
        const p = await leaver()
        const [asked] = await db
          .insert(accessRequests)
          .values({ email: p.email, userId: named ? p.id : null })
          .returning()
        if (named) {
          // Under an address they have since changed.
          await db
            .update(accessRequests)
            .set({ email: newEmail() })
            .where(eq(accessRequests.id, asked?.id as string))
        }
        expect(await erase(p.id)).toBe(false)
        await kept(p.id, 'access_requested')
        await db
          .update(accessRequests)
          .set({ status: 'rejected', decidedAt: new Date() })
          .where(eq(accessRequests.id, asked?.id as string))
        expect(await erase(p.id)).toBe(true)
        const left = eq(accessRequests.id, asked?.id as string)
        expect(await db.select().from(accessRequests).where(left)).toEqual([])
        await db
          .delete(tenantErasedDepartures)
          .where(eq(tenantErasedDepartures.tenantId, w.tenantId))
      }
    })

    it('goes once a staff invitation is over', async () => {
      for (const over of ['acceptedAt', 'revokedAt', 'expiresAt']) {
        const p = await leaver()
        const { id } = await createTestInvitation(db, {
          tenantId: w.tenantId,
          email: p.email,
          invitedByUserId: admin.user.id,
        })
        await db
          .update(teamInvitations)
          .set({ [over]: new Date(Date.now() - 1000) })
          .where(eq(teamInvitations.id, id))
        expect(await erase(p.id), over).toBe(true)
      }
    })
  })

  describe('of somebody who was staff', () => {
    const patch = (id: string, set: object) => db.update(users).set(set).where(eq(users.id, id))
    const user = async (id: string) => (await accountOf(id)) as NonNullable<User>
    type User = Awaited<ReturnType<typeof accountOf>>
    const host = () => ({ units: w.units, contracts: kit.contracts }) as never
    const globalAdmin = async (userId: string, isGlobalAdmin: boolean) =>
      setGlobalAdmin(db, {
        userId,
        isGlobalAdmin,
        actor: admin.user,
        actingAs: null,
        units: w.units,
      })
    const claim = async (id: string, granted: boolean) =>
      reconcileIdpClaims(
        db,
        await user(id),
        { orgs: [], admit: true, globalAdmin: granted, issuedAt: new Date() },
        w.deps.logger,
        host(),
        w.deps.config
      )
    const seat = (id: string, tenantId: string, role: string, source = 'manual') =>
      db.insert(tenantUsers).values({ tenantId, userId: id, role, source } as never)
    /** `endMembership` as the People page calls it: on the caller's own organisation's handle. */
    const endIn = (id: string, tenantId: string, role: string) =>
      endMembership(
        mode.TENANT_SCOPE_MODE === 'enforce' ? tenantDatabase(scoped.db, tenantId) : db,
        {
          tenantId,
          userId: id,
          role,
          actorUserId: admin.user.id,
          actor: null,
          runsAs: undefined,
          units: w.units,
        }
      )
    const removed = (id: string, tenantId: string) =>
      removeIdpMembership(db, { tenantId, userId: id, units: w.units })

    it.each<[string, (id: string) => Promise<unknown>]>([
      [
        'a global admin, made in the console',
        async id => {
          await globalAdmin(id, true)
          await patch(id, { isGlobalAdmin: false })
        },
      ],
      [
        'a global admin of the app’s own making',
        async id => {
          await patch(id, { isGlobalAdmin: true })
          await globalAdmin(id, false)
        },
      ],
      [
        'a global admin, made by the identity provider',
        async id => {
          await claim(id, true)
          await patch(id, { isGlobalAdmin: false })
        },
      ],
      [
        'a global admin, unmade by it',
        async id => {
          await patch(id, { isGlobalAdmin: true, globalAdminSource: 'idp' })
          await claim(id, false)
        },
      ],
      [
        'support',
        async id => {
          await patch(id, { isGlobalAdmin: true })
          await createTestSession(db, id, null as never)
          const [session] = await db.select().from(userSessions).where(eq(userSessions.userId, id))
          const [tenantId, sessionId] = [w.other.tenantId, session?.id as string]
          const person = await user(id)
          await enterSupport(db, tenantId, person, sessionId, null)
          const { units } = w
          await leaveSupport(db, { tenantId, admin: person, sessionId, actor: null, units })
          await patch(id, { isGlobalAdmin: false })
        },
      ],
      [
        'a member of the app’s own making',
        async id => {
          await seat(id, w.other.tenantId, 'member')
          await endIn(id, w.other.tenantId, 'member')
        },
      ],
      [
        'one whose membership the identity provider ended',
        async id => {
          await seat(id, w.other.tenantId, 'member', 'idp')
          expect(await removed(id, w.other.tenantId)).toBe(true)
        },
      ],
      [
        'one whose role it changed',
        async id => {
          const org = `org-${id}`
          const patchOrg = { externalOrgId: org }
          await db.update(tenants).set(patchOrg).where(eq(tenants.id, w.other.tenantId))
          await seat(id, w.other.tenantId, 'member', 'idp')
          const data = { email: (await user(id)).email, orgId: org, role: 'boss' }
          const occurredAt = new Date().toISOString()
          const event = { id, type: 'membership.role_changed', occurredAt, data }
          const cfg = { ...w.deps.config, OIDC_ROLE_MAP: { boss: 'admin' } }
          const done = await applyIdentityEvent(
            db,
            cfg as never,
            { units: w.units },
            event as never
          )
          expect(done).toBe('applied')
          await db.delete(tenantUsers).where(eq(tenantUsers.userId, id))
        },
      ],
    ])('stays: %s', async (_what, was) => {
      const p = await leaver()
      await was(p.id)
      expect(await erase(p.id)).toBe(false)
      await kept(p.id, 'not_external')
    })

    it('goes when what ended was an outside role, whoever ended it, or one the app dropped', async () => {
      for (const role of [PARTNER, 'droppedRole']) {
        const [p, q] = [await leaver(), await leaver()]
        await seat(p.id, w.other.tenantId, role)
        await endIn(p.id, w.other.tenantId, role)
        expect(await erase(p.id), role).toBe(true)
        await seat(q.id, w.other.tenantId, role, 'idp')
        expect(await removed(q.id, w.other.tenantId)).toBe(true)
        expect(await erase(q.id), role).toBe(true)
      }
    })
  })

  describe('the address', () => {
    it('is in no link afterwards, but for an invitation that still stands', async () => {
      const p = await leaver()
      await db.insert(magicLinkTokens).values({
        email: p.email,
        tokenHash: `plain-${p.id}`,
        expiresAt: new Date(Date.now() + 60_000),
      })
      await register(w, p.email, { binding: w.other.binding })
      const there = await member(db, w.other.tenantId, 'admin')
      const at = { host: w.other.binding.host }
      const { invitationId } = await invite(w, there.caller, p.email, at)
      const over = await invite(
        w,
        (await member(db, w.other.tenantId, 'admin')).caller,
        p.email,
        at
      )
      await db
        .update(magicLinkTokens)
        .set({ expiresAt: new Date(0) })
        .where(eq(magicLinkTokens.id, over.invitationId))
      const { invitationId: revoked } = await invite(w, admin.caller, p.email)
      await db
        .update(magicLinkTokens)
        .set({ consumedAt: new Date() })
        .where(eq(magicLinkTokens.id, revoked))
      const bystander = newEmail()
      await register(w, bystander)
      // The used and expired ones may be gone already: another file's nightly prune takes them.
      const before = (await linksTo(db, p.email)).map(l => l.id)
      expect(before).toContain(invitationId)
      expect(before.length).toBeGreaterThan(1)

      expect(await erase(p.id)).toBe(true)

      expect((await linksTo(db, p.email)).map(l => l.id)).toEqual([invitationId])
      expect(await linksTo(db, bystander)).toHaveLength(1)
    })

    it('is blanked in the log of every organisation they left, and of no other', async () => {
      const p = await leaver()
      const onlyAsked = await createTestTenant(db)
      const upper = p.email.toUpperCase()
      const row = async (
        tenantId: string,
        subjectType: string,
        metadata: Record<string, unknown>,
        type = 'x.y'
      ) => {
        const values = { tenantId, type, subjectType, subjectId: crypto.randomUUID(), metadata }
        const [made] = await db.insert(activityEvents).values(values).returning()
        return async () => {
          const byId = eq(activityEvents.id, made?.id as string)
          return (await db.select().from(activityEvents).where(byId))[0]
        }
      }
      await db.insert(activityEvents).values({
        tenantId: w.other.tenantId,
        type: 'member.removed',
        subjectType: 'TenantMember',
        subjectId: p.id,
      })
      const asked = { email: p.email, role: 'member' }
      const mine = await row(w.tenantId, 'Invitation', asked, 'member.invited')
      const logged = await row(w.other.tenantId, 'Invitation', { ...asked, email: ` ${upper}` })
      const nested = await row(w.tenantId, 'user', { to: [{ login: upper }], n: 1, none: null })
      const others = { email: `x${p.email}`, role: 'member', note: `not ${p.email}` }
      const theirs = await row(w.tenantId, 'Invitation', others)
      const elsewhere = await row(onlyAsked.id, 'Invitation', asked)
      const before = await mine()

      expect(await erase(p.id)).toBe(true)

      expect(await mine()).toEqual({ ...before, metadata: { email: null, role: 'member' } })
      expect((await logged())?.metadata).toEqual({ email: null, role: 'member' })
      expect((await nested())?.metadata).toEqual({ to: [{ login: null }], n: 1, none: null })
      expect((await theirs())?.metadata).toEqual(others)
      expect((await elsewhere())?.metadata).toEqual(asked)
    })

    it('stays in the log when the account does', async () => {
      const p = await leaver()
      const metadata = { email: p.email }
      const line = {
        tenantId: w.tenantId,
        type: 'member.invited',
        subjectType: 'Invitation',
        metadata,
      }
      const [made] = await db.insert(activityEvents).values(line).returning()
      await referredTo(p.id, 'u uuid references app_people(id)', async on => {
        expect(await erase(p.id, w.tenantId, { db: on })).toBe(false)
        const byId = eq(activityEvents.id, made?.id as string)
        expect((await on.select().from(activityEvents).where(byId))[0]?.metadata).toEqual(metadata)
      })
    })

    it('cannot be tried against the count of its invitations, which goes on', async () => {
      const email = newEmail()
      const inviter = async () => (await member(db, w.tenantId, PARTNER)).caller
      for (let i = 0; i < 3; i++) expect((await invite(w, await inviter(), email)).queued).toBe(1)
      const { emailOutbox } = await import('@kit-app/db/schema')
      const [mail] = await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
      const done = await redeem(w, tokenIn(mail?.text ?? ''))
      if (!done.ok) throw new Error(done.reason)
      await end(done.user.id)
      expect(await erase(done.user.id)).toBe(true)

      const tried = await hashToken(`${w.tenantId}:${email}`)
      const scopes = (await db.select().from(invitationSendCounters)).map(c => c.scope)
      expect(scopes.filter(s => s.includes(tried) || s.includes(email))).toEqual([])
      expect((await invite(w, await inviter(), email)).queued).toBe(0)
      expect((await invite(w, await inviter(), newEmail())).queued).toBe(1)
    })
  })

  describe('the departure', () => {
    it('keeps the address from registering again, there and nowhere else', async () => {
      const p = await leaver()
      const links = await linksTo(db, p.email)
      await erase(p.id)
      const upper = p.email.toUpperCase()
      expect(await register(w, upper)).toBeUndefined()
      expect(w.logs.at(-1)).toContain('departed')
      // A link from before, as if nothing had ended it.
      await revive(links)
      const [link] = await linksTo(db, p.email)
      expect(link?.intentKind).toBe('register')
      const elsewhere = await register(w, p.email, { binding: w.other.binding })
      expect(await redeem(w, elsewhere, {}, w.other.binding)).toMatchObject({ ok: true })
      // They have an account again, which has left nowhere: the address still has.
      expect(await register(w, p.email)).toBeUndefined()
      expect(await register(w, newEmail())).toBeDefined()
    })

    it('holds for an account stored in capitals', async () => {
      const p = await leaver()
      await db.update(users).set({ email: p.email.toUpperCase() }).where(eq(users.id, p.id))
      expect(await erase(p.id)).toBe(true)
      expect(await register(w, p.email)).toBeUndefined()
    })

    it('refuses a link from before it, and is over with an invitation from after it', async () => {
      const email = newEmail()
      const early = await register(w, email)
      const first = await redeem(w, early)
      const asked = await inviteToken(email)
      if (!first.ok) throw new Error(first.reason)
      await end(first.user.id)
      const before = await linksTo(db, email)
      expect(await erase(first.user.id)).toBe(true)
      await revive(before)
      expect(await redeem(w, early)).toEqual(refused('departed'))
      expect(await redeem(w, asked)).toEqual(refused('departed'))
      expect(await userBy(db, email)).toBeUndefined()

      await db
        .update(magicLinkTokens)
        .set({ createdAt: new Date(Date.now() - 600_000) })
        .where(eq(magicLinkTokens.email, email))
      const back = await redeem(w, await inviteToken(email))
      expect(back).toMatchObject({ ok: true, joined: true, role: PARTNER })
      expect(back.ok && back.user.id).not.toBe(first.user.id)
      // And away again: the later departure is the one that counts.
      if (!back.ok) return
      await end(back.user.id)
      const again = await linksTo(db, email)
      expect(await erase(back.user.id)).toBe(true)
      await revive(again)
      const links = await linksTo(db, email)
      expect(links.length).toBeGreaterThan(1)
      const [trace] = await erasedIn(w.tenantId)
      expect(trace?.departedAt.getTime()).toBeGreaterThan(links[0]?.createdAt.getTime() ?? 0)
    })

    it('is kept by every organisation they left', async () => {
      const email = newEmail()
      const p = await leaver(email)
      const there = await redeem(
        w,
        await register(w, email, { binding: w.other.binding }),
        {},
        w.other.binding
      )
      expect(there).toMatchObject({ ok: true, user: { id: p.id } })
      await end(p.id, w.other.tenantId)
      expect(await erase(p.id)).toBe(true)
      expect(await erasedIn(w.tenantId, w.other.tenantId)).toHaveLength(2)
      expect(await register(w, email, { binding: w.other.binding })).toBeUndefined()
    })

    it('is kept by an organisation that has only its activity log to say so', async () => {
      const p = await leaver()
      const line = { userId: null, subjectType: 'TenantMember', subjectId: p.id }
      const [first, last] = [new Date(Date.now() - 9_000_000), new Date(Date.now() - 6_000_000)]
      await db.insert(activityEvents).values([
        { ...line, tenantId: w.other.tenantId, type: 'member.removed', createdAt: last },
        { ...line, tenantId: w.other.tenantId, type: 'member.joined', createdAt: first },
        {
          ...line,
          tenantId: w.tenantId,
          type: 'member.joined',
          createdAt: new Date(Date.now() + 9e6),
        },
      ] as never)
      const elsewhere = await createTestTenant(db)
      const theirs = { ...line, subjectId: admin.user.id, type: 'member.joined' }
      await db.insert(activityEvents).values({ ...theirs, tenantId: elsewhere.id } as never)
      // The log alone is no reason to ask.
      expect(await erase(p.id, w.other.tenantId)).toBe(false)
      expect(await erase(p.id)).toBe(true)
      const kept = await erasedIn(w.tenantId, w.other.tenantId)
      const at = (id: string) => kept.find(d => d.tenantId === id)?.departedAt
      expect(at(w.other.tenantId)).toEqual(last)
      expect(await erasedIn(elsewhere.id)).toEqual([])
      // Where there is a departure, that is when they left.
      expect(at(w.tenantId)?.getTime()).toBeLessThanOrEqual(Date.now())
      expect(await register(w, p.email, { binding: w.other.binding })).toBeUndefined()
    })

    it('outlives the encryption key it was sealed under, and fails shut without it', async () => {
      const p = await leaver()
      await erase(p.id)
      const old = w.deps.config.OAUTH_ENCRYPTION_KEY
      const next = 'a-replacement-key-notasecret-0123456789'
      const rotated = { ...w.deps.config, OAUTH_ENCRYPTION_KEY: next }
      const under = (config: object) => ({ config }) as never
      const both = { ...rotated, OAUTH_ENCRYPTION_KEY_PREVIOUS: old }
      expect(await register(w, p.email, {}, under(both))).toBeUndefined()
      expect(await register(w, newEmail(), {}, under(both))).toBeDefined()

      // Replaced outright: nobody can be told apart, and an invitation still lets anybody in.
      const stranger = newEmail()
      expect(await register(w, stranger, {}, under(rotated))).toBeUndefined()
      const asked = await inviteToken(stranger)
      // Judged by this organisation's departures, not by another's later one.
      const later = new Date(Date.now() + 86_400_000)
      await db
        .insert(tenantErasedDepartures)
        .values({ tenantId: w.other.tenantId, addressHash: 'x', departedAt: later })
      expect(await redeem(w, asked, under(rotated))).toMatchObject({ ok: true })
      const none = { ...rotated, OAUTH_ENCRYPTION_KEY: undefined }
      const theirs = { binding: w.other.binding }
      expect(await register(w, newEmail(), theirs, under(none))).toBeDefined()

      expect((await resealDepartureKeys(db, both)).resealed).toBeGreaterThan(0)
      expect(await register(w, newEmail(), {}, under(rotated))).toBeDefined()
      expect(await register(w, p.email, {}, under(rotated))).toBeUndefined()
      // Back as it was, for the other cases that share the database.
      await resealDepartureKeys(db, {
        ...both,
        OAUTH_ENCRYPTION_KEY: old,
        OAUTH_ENCRYPTION_KEY_PREVIOUS: next,
      })
    })
  })

  describe('at the same moment', () => {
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
    /** Run `during` while a transaction that did `first` is open; then commit it, or roll it back. */
    async function whileOpen<T>(
      first: (tx: KitDatabase) => Promise<unknown>,
      during: () => Promise<T>,
      finish: 'commit' | 'rollback' = 'commit',
      on: KitDatabase = db
    ): Promise<T> {
      const rollback = new Error('rollback')
      let out: T | undefined
      await on
        .transaction(async tx => {
          await first(tx)
          out = await during()
          if (finish === 'rollback') throw rollback
        })
        .catch(err => {
          if (err !== rollback) throw err
        })
      return out as T
    }

    it('waits for a membership being written, and then keeps the account', async () => {
      const p = await leaver()
      const pending = await whileOpen(
        tx => linkUserToTenant(tx, p.id, w.other.tenantId, PARTNER),
        async () => {
          const deletion = erase(p.id)
          await blockedOn('for update')
          return { deletion }
        }
      )
      expect(await pending.deletion).toBe(false)
      await kept(p.id, 'member')
    })

    it('makes a link, a sign-in and a membership wait, and none finds the old account', async () => {
      const email = newEmail()
      const early = await register(w, email)
      const first = await redeem(w, early)
      if (!first.ok) throw new Error(first.reason)
      const { id } = first.user
      await end(id)
      const asked = await inviteToken(email)
      await revive(await linksTo(db, email))
      // The deletion stops half way, at the organisation's key, with the account locked.
      const started = await whileOpen(
        tx => tx.insert(tenantDepartureKeys).values({ tenantId: w.tenantId, keyEnc: 'x' }),
        async () => {
          const deletion = erase(id)
          await blockedOn('tenant_departure_keys')
          // Each on a connection of its own: `w.deps.db` has one.
          const registered = redeem(w, early, { db })
          await blockedOn('for no key update')
          const session = createTestSession(db, id, null as never).then(
            () => 'made',
            () => 'refused'
          )
          const joined = linkUserToTenant(db, id, w.tenantId, 'member').then(
            () => 'made',
            () => 'refused'
          )
          await blockedOn('tenant_users')
          return { deletion, registered, session, joined }
        },
        'rollback'
      )
      expect(await started.deletion).toBe(true)
      expect(await started.registered).toEqual(refused('departed'))
      expect(await started.session).toBe('refused')
      expect(await started.joined).toBe('refused')
      const back = await redeem(w, asked)
      expect(back).toMatchObject({ ok: true, joined: true })
      expect(back.ok && back.user.id).not.toBe(id)
    })

    const staffInvitation = (on: KitDatabase, email: string) =>
      createInvitation(on, w.deps.config, w.deps.logger, w.deps.platform.jobs, {
        tenantId: w.tenantId,
        email,
        role: 'member',
        inviter: admin.user,
        actor: { isGlobalAdmin: false, tenantUser: { role: 'admin' } },
      })
    /** The handle an organisation's request has, which sees no account but its members'. */
    const own = () =>
      mode.TENANT_SCOPE_MODE === 'enforce' ? tenantDatabase(scoped.db, w.tenantId) : scoped.db

    it('waits for a staff invitation being sent, or sent again, and then keeps the account', async () => {
      const [p, q] = [await leaver(), await leaver()]
      const old = await createTestInvitation(db, {
        tenantId: w.tenantId,
        email: q.email,
        invitedByUserId: admin.user.id,
      })
      const past = new Date(Date.now() - 86_400_000)
      await db
        .update(teamInvitations)
        .set({ expiresAt: past, lastSentAt: past })
        .where(eq(teamInvitations.id, old.id))
      const cases: [string, (tx: KitDatabase) => Promise<unknown>][] = [
        [p.id, tx => staffInvitation(tx, p.email.toUpperCase())],
        [
          q.id,
          tx =>
            resendInvitation(tx, w.deps.config, w.deps.logger, w.deps.platform.jobs, {
              tenantId: w.tenantId,
              id: old.id,
              inviter: admin.user,
              actor: { isGlobalAdmin: false, tenantUser: { role: 'admin' } },
            }),
        ],
      ]
      for (const [id, send] of cases) {
        const during = async () => {
          const deletion = erase(id, w.tenantId, { db })
          await blockedOn('for update')
          return { deletion }
        }
        const pending = await whileOpen(send, during, 'commit', own())
        expect(await pending.deletion).toBe(false)
        await kept(id, 'invited')
      }
    })

    it('happens once', async () => {
      const p = await leaver()
      const once = () => erase(p.id, w.tenantId, { db })
      const all = await Promise.all([once(), once(), once()])
      expect(all.filter(Boolean)).toHaveLength(1)
    })
  })
})

describe('signing in to an app of one organisation that anybody may join', () => {
  const quiet = { debug() {}, info() {}, warn() {}, error() {} }
  const cfg = loadConfig(createTestEnv({ TENANCY_MODE: 'single', SIGNUP_MODE: 'open' }))
  const signIn = (email: string) =>
    admitUser(db, cfg, { email, verified: true, proof: 'kit' }, quiet, kit)

  it('gives somebody who left before their account was deleted no membership', async () => {
    const only = (await getSingleTenant(db)) ?? (await createTestTenant(db))
    const { recordDeparture } = await import('../../../src/org/departures')
    const email = newEmail()
    const user = await createTestUser(db, { email, externalOnly: true })
    await recordDeparture(db, { tenantId: only.id, userId: user.id, how: 'left' })
    const deps = { db, config: cfg, logger: quiet, actor: undefined }
    expect(await deleteFormerExternal(deps, { tenantId: only.id, userId: user.id })).toBe(true)

    for (const created of [true, false]) {
      const back = await signIn(email)
      expect(back).toMatchObject({ ok: true, created })
      expect(back.ok && (await roleOf(db, only.id, back.user.id))).toBeUndefined()
    }
    const stranger = await signIn(newEmail())
    expect(stranger.ok && (await roleOf(db, only.id, stranger.user.id))).toBe('member')
  })
})

describe('the tables', () => {
  it('show an organisation its own rows alone', async () => {
    const [a, b] = [await createTestTenant(db), await createTestTenant(db)]
    await db.insert(tenantDepartureKeys).values({ tenantId: a.id, keyEnc: 'x' })
    const row = { tenantId: a.id, addressHash: 'h', departedAt: new Date() }
    await db.insert(tenantErasedDepartures).values(row)
    const as = (tenantId: string, fn: (tx: typeof db) => Promise<unknown>) =>
      db.transaction(async tx => {
        await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
        await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`)
        return fn(tx as unknown as typeof db)
      })
    for (const table of [tenantDepartureKeys, tenantErasedDepartures]) {
      expect(
        await as(a.id, tx => tx.select().from(table as typeof tenantDepartureKeys))
      ).toHaveLength(1)
      expect(await as(b.id, tx => tx.select().from(table as typeof tenantDepartureKeys))).toEqual(
        []
      )
    }
    await expect(
      as(b.id, tx => tx.insert(tenantErasedDepartures).values({ ...row, addressHash: 'i' }))
    ).rejects.toThrow()
    // The re-seal reads every organisation's key: leave it none it cannot open.
    await db.delete(tenants).where(eq(tenants.id, a.id))
  })

  it('that lose their rows with a person are ones whose rows are the person’s', async () => {
    const found = rows<{ t: string }>(
      await db.execute(sql`
        select c.conrelid::regclass::text || '.' || a.attname as t
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
        where c.contype = 'f' and c.confrelid = 'users'::regclass and c.confdeltype <> 'n'
        order by 1`)
    ).map(r => r.t)
    // `files` may be the organisation's: a person who has one is kept. A new name here is a decision:
    // rows an organisation would miss need `set null`, or a question in `former-external.ts`.
    expect(found).toEqual([
      'access_requests.user_id',
      'api_keys.created_by_user_id',
      'chat_tool_approvals.requested_by_user_id',
      'conversations.user_id',
      'example_leave_requests.user_id',
      'files.owner_user_id',
      'group_members.user_id',
      'magic_link_tokens.intent_invited_by_user_id',
      'mcp_grants.user_id',
      'notifications.user_id',
      'oauth_providers.user_id',
      'oauth_requests.user_id',
      'team_invitations.invited_by_user_id',
      'tenant_creation_counters.user_id',
      'tenant_departures.user_id',
      'tenant_user_settings.user_id',
      'tenant_users.user_id',
      'user_sessions.user_id',
    ])
  })
})
