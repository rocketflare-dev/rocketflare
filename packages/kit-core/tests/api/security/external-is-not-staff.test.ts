/**
 * Somebody let in only through a public site, and gone since: having had an account is not having
 * been let in. `SIGNUP_MODE` gates their first staff sign-in and the workspace they would found, as
 * it does a stranger's, until something makes them staff. Somebody who was staff is as before.
 */
import { accessRequests, tenantUsers, type users } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import {
  createTestInvitation,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { decideAccessRequest } from '../../../src/admin/internal/admin'
import { type DatabaseHandle, tenantDatabase } from '../../../src/db/client'
import { admitUser } from '../../../src/identity/admission'
import { upsertIdpMembership } from '../../../src/identity/idp/internal/idp-tenancy'
import { createSession, resolveSession } from '../../../src/identity/sessions/internal/sessions'
import { endSiteMembership } from '../../../src/identity/sign-in/internal/site-access'
import { createTenantForUser } from '../../../src/org/internal/tenant-creation'
import { acceptInvitation } from '../../../src/org/invitations'
import { changeMemberRole, removeMember } from '../../../src/org/members'
import { createTenantAs } from '../../../src/org/tenant-admin'
import { tenantCreationRefusal } from '../../../src/org/tenants'
import { buildAbility, roleMatrixOf } from '../../../src/permissions/internal'
import {
  createWorld,
  MODES,
  member,
  newEmail,
  openScoped,
  PORTAL,
  redeem,
  register,
  userBy,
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

  const world = async (SIGNUP_MODE: string) => {
    w = await createWorld(db, scoped.db, mode, { SIGNUP_MODE })
  }
  const host = () => ({ ...kit, units: w.units }) as never
  const signInToApp = (email: string, extra: object = {}) =>
    admitUser(
      db,
      w.deps.config,
      { email, verified: true, proof: 'kit', ...extra },
      w.deps.logger,
      host()
    )
  /** Registered on the site, as `redeemSiteLink` leaves them. */
  const registered = async () => {
    const email = newEmail()
    expect(await redeem(w, await register(w, email))).toMatchObject({ ok: true })
    return (await userBy(db, email)) as typeof users.$inferSelect
  }
  const leave = async (userId: string) => {
    const { caller } = await member(db, w.tenantId, 'admin')
    await endSiteMembership(
      { ...w.deps, platform: w.deps.platform as never },
      { caller, pluginId: PORTAL, userId }
    )
  }
  const departed = async () => {
    const user = await registered()
    await leave(user.id)
    return user
  }
  /** What the person's own session says, as the middleware reads it. */
  const session = async (userId: string) => {
    const { token } = await createSession(db, { userId } as never)
    const resolved = await resolveSession(db, token)
    if (!resolved) throw new Error('no session')
    const { user, membership, accessRequestStatus } = resolved
    return {
      user,
      session: { id: resolved.session.id },
      isGlobalAdmin: user.isGlobalAdmin,
      tenantId: membership?.tenantId ?? null,
      accessRequestStatus,
      actor: null,
    } as never as Parameters<typeof createTenantAs>[0]['auth']
  }
  const mayFound = async (userId: string) =>
    tenantCreationRefusal(w.deps.config, (await session(userId)) as never) === null

  it('is not let in to the app under invite_only once they have left', async () => {
    await world('invite_only')
    const user = await departed()
    expect(await signInToApp(user.email)).toEqual({ ok: false, reason: 'not_invited' })
    expect(await mayFound(user.id)).toBe(false)
  })

  it('may not found an organisation while they are a member of the site either', async () => {
    await world('invite_only')
    const user = await registered()
    expect(await mayFound(user.id)).toBe(false)
    if (mode.TENANCY_MODE === 'single') return
    const found = createTenantAs(
      {
        db,
        cfg: w.deps.config,
        auth: await session(user.id),
        locks: null,
        units: w.units,
        contracts: kit.contracts,
      },
      { name: 'Mine now' }
    )
    await expect(found).rejects.toMatchObject({ statusCode: 403, code: 'pending_approval' })
  })

  it('asks for access under approval, once, and waits for the answer', async () => {
    await world('approval')
    const user = await departed()
    const requests = () =>
      db.select().from(accessRequests).where(eq(accessRequests.email, user.email))
    expect(await signInToApp(user.email)).toMatchObject({ ok: true, created: false })
    expect(await requests()).toEqual([
      expect.objectContaining({ status: 'pending', userId: user.id }),
    ])
    expect(await mayFound(user.id)).toBe(false)
    await db
      .update(accessRequests)
      .set({ status: 'rejected' })
      .where(eq(accessRequests.email, user.email))
    // Signing in again is not asking again.
    await signInToApp(user.email)
    expect(await requests()).toHaveLength(1)
    expect(await mayFound(user.id)).toBe(false)
  })

  it('is anybody under open sign-up', async () => {
    await world('open')
    const user = await departed()
    expect(await signInToApp(user.email)).toMatchObject({ ok: true })
    expect(await mayFound(user.id)).toBe(true)
  })

  it('an account from before they registered stays let in', async () => {
    await world('invite_only')
    const user = await createTestUser(db, { email: newEmail() })
    await redeem(w, await register(w, user.email))
    await leave(user.id)
    expect(await signInToApp(user.email)).toMatchObject({ ok: true })
    expect(await mayFound(user.id)).toBe(true)
  })

  describe('counts as let in from the moment something makes them staff, and after it', () => {
    const elsewhere = async () => (await createTestTenant(db)).id
    const handle = (tenantId: string) =>
      mode.TENANT_SCOPE_MODE === 'enforce' ? tenantDatabase(scoped.db, tenantId) : scoped.db
    const asOwner = async (tenantId: string) => {
      const { user } = await member(db, tenantId, 'owner')
      const ability = buildAbility({ role: 'owner', isGlobalAdmin: false, features: [] }, w.units)
      return { user, tenantUser: { role: 'owner' }, groups: [], ability } as never
    }
    const ways: Record<string, (user: typeof users.$inferSelect) => Promise<unknown>> = {
      'a staff invitation they accept': async user => {
        const tenantId = await elsewhere()
        const inviter = await member(db, tenantId, 'owner')
        const { token } = await createTestInvitation(db, {
          tenantId,
          invitedByUserId: inviter.user.id,
          email: user.email,
          role: 'member',
        } as never)
        expect(await signInToApp(user.email)).toMatchObject({ ok: true })
        const roles = roleMatrixOf(w.units)
        const emailDomains = w.deps.config
        await acceptInvitation(db, {
          token,
          user,
          sessionId: null,
          actor: null,
          roles,
          emailDomains,
        })
      },
      'an admin who gives them a staff role': async user => {
        const again = await createTestInvitationBack(user)
        await changeMemberRole(handle(again), {
          tenantId: again,
          targetUserId: user.id,
          role: 'member',
          actor: await asOwner(again),
        })
      },
      'an identity provider': async user =>
        upsertIdpMembership(db, {
          tenantId: await elsewhere(),
          userId: user.id,
          role: 'member',
          units: w.units,
          logger: w.deps.logger,
        }),
      'an organisation founded for them': async user =>
        createTenantForUser(db, {
          actor: null,
          name: 'Theirs',
          userId: user.id,
          config: w.deps.config,
          units: w.units,
          contracts: kit.contracts,
        }),
      'an approved access request': async user => {
        const [request] = await db
          .insert(accessRequests)
          .values({ email: user.email, userId: user.id })
          .returning()
        const { user: approver } = await member(db, await elsewhere(), 'owner')
        await decideAccessRequest(
          db,
          w.deps.config,
          w.deps.logger as never,
          w.deps.platform.jobs as never,
          {
            id: request?.id as string,
            decision: {
              decision: 'approve',
              approve: { mode: 'join', tenantId: await elsewhere(), role: 'member' },
            } as never,
            admin: approver as never,
            actor: null,
            units: w.units,
            contracts: kit.contracts,
          }
        )
      },
    }
    /** A second organisation where they hold the external role again. */
    const createTestInvitationBack = async (user: { id: string }) => {
      const tenantId = await elsewhere()
      await linkUserToTenant(db, user.id, tenantId, 'fixturePartner' as never)
      return tenantId
    }

    it.each(Object.keys(ways))('%s', async way => {
      await world('invite_only')
      const user = await departed()
      expect(await mayFound(user.id)).toBe(false)
      await ways[way]?.(user)
      expect(await mayFound(user.id)).toBe(true)
      // And gone again, they are somebody who was staff.
      await db.delete(tenantUsers).where(eq(tenantUsers.userId, user.id))
      expect(await signInToApp(user.email)).toMatchObject({ ok: true })
      expect(await mayFound(user.id)).toBe(true)
    })

    it('an insert the kit did not make, from their next sign-in', async () => {
      await world('invite_only')
      const user = await departed()
      const tenantId = await elsewhere()
      await linkUserToTenant(db, user.id, tenantId, 'member')
      expect(await signInToApp(user.email)).toMatchObject({ ok: true })
      await removeMember(handle(tenantId), {
        tenantId,
        targetUserId: user.id,
        actor: await asOwner(tenantId),
        units: w.units,
      })
      expect(await signInToApp(user.email)).toMatchObject({ ok: true })
    })
  })
})
