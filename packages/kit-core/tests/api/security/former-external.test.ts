/**
 * The account of an external person who has left is deleted (`deleteFormerExternal`): only when
 * nothing in the deployment needs it, never against something happening at the same moment, and
 * without letting the address walk back in. As one deployment of many organisations with row-level
 * security enforced, and as one of a single organisation without it.
 */
import { loadConfig } from '@kit-app/config'
import {
  activityEvents,
  files,
  magicLinkTokens,
  oauthProviders,
  teamInvitations,
  tenantDepartureKeys,
  tenantErasedDepartures,
  tenants,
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
import { type DatabaseHandle, type KitDatabase, rows } from '../../../src/db/client'
import { APP_ROLE } from '../../../src/db/internal/rls'
import { admitUser } from '../../../src/identity/admission'
import { resealDepartureKeys } from '../../../src/identity/erased-departures'
import { deleteFormerExternal } from '../../../src/identity/internal/former-external'
import { endSiteMembership } from '../../../src/identity/sign-in/internal/site-access'
import { getSingleTenant } from '../../../src/org/internal/tenant-creation'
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
  /** As if a link had not ended with the membership: what a race with the ending leaves. */
  const revive = (email: string) =>
    db.update(magicLinkTokens).set({ consumedAt: null }).where(eq(magicLinkTokens.email, email))
  const inviteToken = async (email: string) => {
    await invite(w, admin.caller, email)
    const { emailOutbox } = await import('@kit-app/db/schema')
    const sent = await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email))
    return tokenIn(sent.at(-1)?.text ?? '')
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

    it('stays when a table refuses to lose the person', async () => {
      const p = await leaver()
      const rollback = new Error('rollback')
      await db
        .transaction(async tx => {
          await tx.execute(
            sql.raw('create table former_external_ref (u uuid references users(id))')
          )
          await tx.execute(sql`insert into former_external_ref values (${p.id})`)
          expect(await erase(p.id, w.tenantId, { db: tx })).toBe(false)
          expect(await tx.select().from(users).where(eq(users.id, p.id))).toHaveLength(1)
          throw rollback
        })
        .catch(err => {
          if (err !== rollback) throw err
        })
      await kept(p.id, 'referenced')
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

  describe('the departure', () => {
    it('keeps the address from registering again, there and nowhere else', async () => {
      const p = await leaver()
      await erase(p.id)
      const upper = p.email.toUpperCase()
      expect(await register(w, upper)).toBeUndefined()
      expect(w.logs.at(-1)).toContain('departed')
      // A link from before, as if nothing had ended it.
      await revive(p.email)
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
      expect(await erase(first.user.id)).toBe(true)
      await revive(email)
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
      expect(await erase(back.user.id)).toBe(true)
      await revive(email)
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
      finish: 'commit' | 'rollback' = 'commit'
    ): Promise<T> {
      const rollback = new Error('rollback')
      let out: T | undefined
      await db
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
      await revive(email)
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
