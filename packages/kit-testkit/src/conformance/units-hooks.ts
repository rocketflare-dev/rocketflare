/**
 * The `units:hooks` contract: when the kit calls a unit's hooks, with what, and what a throw does.
 * Run against the REAL dispatchers — the services an organisation's life goes through
 * (`createTenantForUser`, `setTenantSuspended`, `removeMember`, the purge's and the switch's
 * dispatchers) — over the app's units with recording fixture units appended, the way an installed
 * plugin or a domain is listed after the kit's own.
 *
 * The rules, each heading its test:
 *
 * - U0 PROMISED: every kit unit is listed before any plugin or domain, so a kit unit's hook runs
 *   before any other unit's, whatever the app installs.
 * - U1 PROMISED `onTenantCreated(db, tenant, userId, features, { units })`: once per unit, in
 *   list order, AFTER the tenant committed (the hook reads the tenant and the founder's membership
 *   through the handle it is given), handed the units it runs over; a throw is swallowed — the
 *   tenant stands and the next unit still runs.
 * - U2 PROMISED `onTenantSuspended(db, tenantId, { platform, realtime, logger, units })`: part of
 *   the suspension, after the status write, before every `onTenantStatusChanged`; in list order;
 *   a throw fails the suspension (the status stays written) and no later unit runs. Not called on
 *   reactivation.
 * - U3 PROMISED `onTenantStatusChanged(db, tenantId, status, env, after)`: after the change, in list
 *   order, on suspension and reactivation; a throw is logged and swallowed — the change stands.
 *   `after` (`AfterCommitContext`) is the config the caller gave and a platform whose jobs carry
 *   the unit's own system actor.
 * - U4 PROMISED `onMembershipEnded(tx, { userId, tenantId, reason, actorUserId })`: INSIDE the
 *   transaction that removed the membership (the handle sees it gone); in list order; a throw rolls
 *   the removal back and fails it. The same for every way a global admin's `support` row ends
 *   (`member_removed`): leaving support, global admin revoked (both naming who acted), and the
 *   issuer's global-admin claim gone (no `actorUserId`).
 * - U7 PROMISED `afterMembershipEnded(db, endings, after)`: AFTER the transaction that ended the
 *   memberships has committed (the handle sees them gone; a removal an `onMembershipEnded` throw
 *   rolled back calls none), once per act with every ending it made (a provider's sync ending two
 *   memberships is one call), in list order; a throw is logged and swallowed — the removal or the
 *   block stands and the next unit runs. An admin's block is one `blocked` ending. `after` as U3.
 *   Never for a `support` row ending.
 * - U5 PROMISED `onTenantDeleted(db, tenantId, env)`: in list order; a throw is logged with the
 *   unit's id and swallowed, and the next unit still runs (the purge acks).
 * - U6 PROMISED `onUnitToggled(db, tenantId, enabled, env)`: only the toggled governed unit's, never
 *   a kit unit's or another's; a throw is logged and swallowed.
 * - NOT COVERED HERE (rules stated, checked elsewhere or left): `onJobDropped(db, job)` — the
 *   dropped job's own unit only, when its tenant is not active or its enqueuer lost access, before
 *   the ack (`packages/kit-core/tests/api/jobs-consumer.test.ts` and its siblings);
 *   `onTenantDeleting(db, tenant, env)` — before the cascade, in list order, a refusal or a failure
 *   stopping the delete (`packages/kit-core/tests/api/tenant-deleting-hook.test.ts`);
 *   `onExternalMemberAdmitted(tx, event)` — in the transaction that admits an external person, the
 *   unit that asked for them alone, limited to that organisation, a throw rolling it back
 *   (`packages/kit-core/tests/api/security/external-registration.test.ts`); the seed hooks (`seed`, `seedDemo`) — every
 *   `pnpm seed`, in unit order, re-runnable (`packages/kit-tools/src/seed/seed.ts`). No hook is handed an actor:
 *   a hook acts as its unit, and `onMembershipEnded` names who acted (`actorUserId`).
 *
 * The suite imports the kit's dispatchers and the harness; it reads the app only through the
 * implementation it is handed.
 */

import type { JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import {
  leaveSupport,
  setGlobalAdmin,
  setTenantSuspended,
  setUserBlocked,
} from '@rocketflare/kit-core/admin/internal/admin'
import type { CoreConfig } from '@rocketflare/kit-core/config'
import type { KitDatabase } from '@rocketflare/kit-core/db/client'
import {
  blockDeprovisioned,
  reconcileIdpClaims,
  removeIdpMembership,
} from '@rocketflare/kit-core/identity/idp/internal/idp-tenancy'
import { platformActingAs } from '@rocketflare/kit-core/jobs/internal/job-actor'
import { runUnitToggledHooks } from '@rocketflare/kit-core/org/internal/domain-settings'
import {
  createTenantForUser,
  runTenantDeletedHooks,
} from '@rocketflare/kit-core/org/internal/tenant-creation'
import { removeMember } from '@rocketflare/kit-core/org/members'
import { buildAbility, personActor } from '@rocketflare/kit-core/permissions/internal'
import type { Platform } from '@rocketflare/kit-core/platform/types'
import { type Tenant, tenants, tenantUsers, type User, users } from '@rocketflare/kit-core/schema'
import type {
  AfterCommitContext,
  CoreUnit,
  MembershipEnded,
  TenantSuspendedContext,
} from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import { beforeAll, expect, it } from 'vitest'
import { conformance } from './index'

/** What an app hands the suite. Read inside tests and hooks: the app loads before them. */
export interface UnitHooksImplementation {
  readonly name: string
  /** The app's units, in the order the app lists them. */
  units(): readonly CoreUnit[]
  /** From `setupTestDatabase()`. */
  readonly db: KitDatabase
  /** The bindings and the platform the dispatchers are handed. */
  env(): never
  platform(): Platform
  /**
   * The deployment's config, handed to the hooks run after a commit (`AfterCommitContext`).
   * Omitted, the suite hands them a stand-in it only compares by identity.
   */
  config?(): CoreConfig
  /** A fresh person (their id): a founder, an admin, a member. */
  person(): Promise<string>
}

interface Call {
  readonly unit: string
  readonly hook: string
  readonly args: readonly unknown[]
}

/** A recording fixture unit: each hook logs its call, then `throws` makes it fail. */
function fixture(
  id: string,
  log: Call[],
  throws: ReadonlySet<string>,
  probe?: (hook: string, db: KitDatabase, args: readonly unknown[]) => Promise<void>
): CoreUnit {
  const record =
    (hook: string) =>
    async (db: KitDatabase, ...args: unknown[]): Promise<void> => {
      if (probe) await probe(hook, db, args)
      log.push({ unit: id, hook, args })
      if (throws.has(hook)) throw new Error(`${id}.${hook} fails on purpose`)
    }
  return {
    id,
    kind: 'plugin',
    hooks: {
      onTenantCreated: record('onTenantCreated'),
      onTenantDeleted: record('onTenantDeleted'),
      onTenantStatusChanged: record('onTenantStatusChanged'),
      onTenantSuspended: record('onTenantSuspended') as never,
      onMembershipEnded: record('onMembershipEnded') as never,
      onUnitToggled: record('onUnitToggled'),
      afterMembershipEnded: record('afterMembershipEnded') as never,
    },
  }
}

/** A logger that keeps what it was told. */
function recordingLogger() {
  const warned: { obj: Record<string, unknown>; msg: string }[] = []
  const logger = {
    warn: (obj: Record<string, unknown>, msg: string) => warned.push({ obj, msg }),
    info: () => {},
    debug: () => {},
    error: () => {},
  }
  return { warned, logger: logger as never }
}

export const describeUnitHooks = conformance(
  'units:hooks',
  (impl: UnitHooksImplementation) => `units:hooks: ${impl.name}`,
  impl => {
    const db = impl.db
    let appUnits: readonly CoreUnit[]
    let config: CoreConfig
    beforeAll(() => {
      appUnits = impl.units()
      config = impl.config?.() ?? ({ stand: 'in' } as never)
    })

    /**
     * The context a dispatcher is handed after a commit, as a request builds it: `logger` the
     * caller's, and a platform whose jobs already stamp a person (the request's), recording what
     * reaches the producer underneath.
     */
    const afterWith = (logger: never) => {
      const sent: JobEnvelope[] = []
      const base = impl.platform()
      const recorder = {
        contracts: base.jobs?.contracts,
        send: async (body: JobEnvelope) => void sent.push(body),
        sendBatch: async () => {},
      } as never
      const person = personActor('session', {
        userId: crypto.randomUUID(),
        tenantId: crypto.randomUUID(),
        role: 'owner',
        groupIds: [],
      })
      const platform = platformActingAs({ ...base, jobs: recorder }, person)
      const after: AfterCommitContext = { platform, config, logger }
      return { after, sent }
    }

    /**
     * `after` as `unit`'s hook received it: the caller's config, and a platform whose jobs stamp
     * the unit's system actor in place of the request's person.
     */
    const expectActingAs = async (
      unit: string,
      handed: unknown,
      sent: JobEnvelope[]
    ): Promise<void> => {
      const after = handed as AfterCommitContext | undefined
      expect(after?.config, 'the config the caller gave').toBe(config)
      sent.length = 0
      await after?.platform.jobs?.send({ type: 'probe', payload: {} } as never)
      expect(sent.map(body => body.actor)).toEqual([{ kind: 'system', unit }])
    }

    /** The app's units, then fixtures A, B and C; `throwing` lists B's failing hooks. */
    const withFixtures = (
      throwing: string[] = [],
      probe?: (hook: string, db: KitDatabase, args: readonly unknown[]) => Promise<void>
    ) => {
      const log: Call[] = []
      const fails = new Set(throwing)
      const units = [
        ...appUnits,
        fixture('hookfix-a', log, new Set(), probe),
        fixture('hookfix-b', log, fails, probe),
        fixture('hookfix-c', log, new Set(), probe),
      ]
      const of = (hook: string) => log.filter(c => c.hook === hook)
      return { log, units, of }
    }
    const ORDER = ['hookfix-a', 'hookfix-b', 'hookfix-c']

    /** A tenant with an owner, through the real creation path (no fixture hooks). */
    const organisation = async (units = appUnits) => {
      const owner = await impl.person()
      const tenant = await createTenantForUser(db as never, {
        name: `Hooks ${crypto.randomUUID().slice(0, 8)}`,
        userId: owner,
        actor: null,
        config: null,
        units,
        contracts: { units: [], features: { FEATURE_FLAGS: {}, FEATURE_KEYS: [] } } as never,
      })
      return { tenant, owner }
    }
    const statusOf = async (id: string) =>
      (await db.select({ status: tenants.status }).from(tenants).where(eq(tenants.id, id)))[0]
        ?.status

    it('U0 every kit unit is listed before any plugin or domain', () => {
      const firstOther = appUnits.findIndex(u => u.kind !== 'kit')
      const lastKit = appUnits.map(u => u.kind).lastIndexOf('kit')
      expect(lastKit, 'the app lists at least one kit unit').toBeGreaterThanOrEqual(0)
      if (firstOther >= 0) expect(lastKit).toBeLessThan(firstOther)
    })

    it('U1 onTenantCreated: after the commit, in order, with the tenant and founder; a throw is swallowed', async () => {
      const seen: Record<string, unknown> = {}
      const { units, of } = withFixtures(['onTenantCreated'], async (hook, handle, args) => {
        if (hook !== 'onTenantCreated') return
        const [tenant, userId] = args as [Tenant, string]
        const [row] = await handle
          .select({ role: tenantUsers.role })
          .from(tenantUsers)
          .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, userId)))
        seen.membership = row?.role
      })
      const { tenant, owner } = await organisation(units)
      const calls = of('onTenantCreated')
      expect(calls.map(c => c.unit)).toEqual(ORDER)
      for (const call of calls) {
        const [handed, userId, features, host] = call.args as [
          Tenant,
          string,
          unknown,
          { units: readonly CoreUnit[] },
        ]
        expect(handed.id).toBe(tenant.id)
        expect(userId).toBe(owner)
        expect(Array.isArray(features)).toBe(true)
        expect(host.units, 'the hook is handed the units it runs over').toBe(units)
      }
      expect(seen.membership, 'the hook reads the committed founder').toBe('owner')
      expect(await statusOf(tenant.id)).toBe('active')
    })

    const suspend = async (
      units: readonly CoreUnit[],
      tenantId: string,
      suspended: boolean,
      logger: never
    ) => {
      const { after, sent } = afterWith(logger)
      await setTenantSuspended(db as never, {
        tenantId,
        suspended,
        admin: { id: await impl.person() } as never,
        actor: null,
        env: impl.env(),
        platform: after.platform,
        config: after.config,
        units,
        logger,
      })
      return { sent }
    }

    it('U2 onTenantSuspended: after the status write, before the status hooks, in order; a throw fails it', async () => {
      const { tenant } = await organisation()
      const statusAtHook: unknown[] = []
      const ok = withFixtures([], async (hook, handle, args) => {
        if (hook !== 'onTenantSuspended') return
        const [, ctx] = args as [string, TenantSuspendedContext]
        expect(ctx.units).toBe(ok.units)
        const [row] = await handle
          .select({ status: tenants.status })
          .from(tenants)
          .where(eq(tenants.id, tenant.id))
        statusAtHook.push(row?.status)
      })
      await suspend(ok.units, tenant.id, true, recordingLogger().logger)
      expect(ok.of('onTenantSuspended').map(c => c.unit)).toEqual(ORDER)
      expect(statusAtHook).toEqual(['suspended', 'suspended', 'suspended'])
      const order = ok.log.map(c => c.hook)
      expect(order.lastIndexOf('onTenantSuspended')).toBeLessThan(
        order.indexOf('onTenantStatusChanged')
      )
      // Reactivation runs no suspension hook.
      const back = withFixtures()
      await suspend(back.units, tenant.id, false, recordingLogger().logger)
      expect(back.of('onTenantSuspended')).toEqual([])

      const failing = withFixtures(['onTenantSuspended'])
      const other = await organisation()
      await expect(
        suspend(failing.units, other.tenant.id, true, recordingLogger().logger)
      ).rejects.toThrow(/hookfix-b.onTenantSuspended/)
      expect(failing.of('onTenantSuspended').map(c => c.unit)).toEqual(['hookfix-a', 'hookfix-b'])
      expect(failing.of('onTenantStatusChanged')).toEqual([])
      expect(await statusOf(other.tenant.id), 'the status stays written').toBe('suspended')
    })

    it('U3 onTenantStatusChanged: on suspension and reactivation, in order; a throw is logged and swallowed', async () => {
      const { tenant } = await organisation()
      for (const suspended of [true, false]) {
        const f = withFixtures(['onTenantStatusChanged'])
        const { warned, logger } = recordingLogger()
        const { sent } = await suspend(f.units, tenant.id, suspended, logger)
        const calls = f.of('onTenantStatusChanged')
        expect(calls.map(c => c.unit)).toEqual(ORDER)
        const status = suspended ? 'suspended' : 'active'
        for (const c of calls) {
          expect(c.args.slice(0, 2)).toEqual([tenant.id, status])
          await expectActingAs(c.unit, c.args[3], sent)
        }
        expect(warned.map(w => w.obj.plugin)).toEqual(['hookfix-b'])
        expect(await statusOf(tenant.id)).toBe(status)
      }
    })

    /** The owner removing `member` from `tenantId` over `units`. */
    const remove = async (
      units: readonly CoreUnit[],
      tenantId: string,
      owner: string,
      member: string,
      after?: AfterCommitContext
    ) => {
      const actor = {
        kind: 'person',
        via: 'session',
        userId: owner,
        tenantId,
        role: 'owner',
        groupIds: [],
      }
      const ability = buildAbility(
        { role: 'owner', isGlobalAdmin: false, features: [], actor: actor as never },
        units
      )
      return removeMember(db as never, {
        tenantId,
        targetUserId: member,
        units,
        ...(after && { after }),
        actor: {
          ability,
          user: { id: owner },
          tenantUser: { role: 'owner' },
          isGlobalAdmin: false,
          tenantId,
          actor,
        } as never,
      })
    }
    const membership = async (tenantId: string, userId: string) =>
      (
        await db
          .select({ role: tenantUsers.role })
          .from(tenantUsers)
          .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
      )[0]?.role ?? null
    const joined = async (tenantId: string) => {
      const member = await impl.person()
      await db.insert(tenantUsers).values({ tenantId, userId: member, role: 'owner' })
      return member
    }

    it('U4 onMembershipEnded: inside the removal, in order; a throw rolls the removal back', async () => {
      const { tenant, owner } = await organisation()
      const member = await joined(tenant.id)
      const gone: unknown[] = []
      const ok = withFixtures([], async (hook, handle, args) => {
        if (hook !== 'onMembershipEnded') return
        const [event] = args as [MembershipEnded]
        const [row] = await handle
          .select({ role: tenantUsers.role })
          .from(tenantUsers)
          .where(and(eq(tenantUsers.tenantId, tenant.id), eq(tenantUsers.userId, event.userId)))
        gone.push(row?.role ?? null)
      })
      await remove(ok.units, tenant.id, owner, member)
      const calls = ok.of('onMembershipEnded')
      expect(calls.map(c => c.unit)).toEqual(ORDER)
      expect(calls[0]?.args[0]).toEqual({
        userId: member,
        tenantId: tenant.id,
        reason: 'member_removed',
        actorUserId: owner,
      })
      expect(gone, 'the hook runs in the transaction that removed it').toEqual([null, null, null])
      expect(await membership(tenant.id, member)).toBeNull()

      const kept = await joined(tenant.id)
      const failing = withFixtures(['onMembershipEnded'])
      await expect(remove(failing.units, tenant.id, owner, kept)).rejects.toThrow(
        /hookfix-b.onMembershipEnded/
      )
      expect(failing.of('onMembershipEnded').map(c => c.unit)).toEqual(['hookfix-a', 'hookfix-b'])
      expect(await membership(tenant.id, kept), 'rolled back').toBe('owner')
    })

    /** A global admin (granted by `source`) holding a `support` row in a fresh organisation. */
    const supporting = async (source: 'manual' | 'idp') => {
      const { tenant } = await organisation()
      const adminId = await impl.person()
      await db
        .update(users)
        .set({ isGlobalAdmin: true, globalAdminSource: source })
        .where(eq(users.id, adminId))
      await db.insert(tenantUsers).values({ tenantId: tenant.id, userId: adminId, role: 'support' })
      const [admin] = await db.select().from(users).where(eq(users.id, adminId))
      if (!admin) throw new Error('the fixture admin was not created')
      return { tenantId: tenant.id, admin }
    }

    type Supporting = { tenantId: string; admin: User }

    /** U4 for one way a `support` row ends; answers a second admin the failing run left in place. */
    const endsSupport = async (
      source: 'manual' | 'idp',
      end: (units: readonly CoreUnit[], s: Supporting) => Promise<unknown>,
      event: (s: Supporting) => MembershipEnded
    ) => {
      const ended = await supporting(source)
      const gone: unknown[] = []
      const ok = withFixtures([], async (hook, handle, args) => {
        if (hook !== 'onMembershipEnded') return
        const [e] = args as [MembershipEnded]
        const [row] = await handle
          .select({ role: tenantUsers.role })
          .from(tenantUsers)
          .where(and(eq(tenantUsers.tenantId, ended.tenantId), eq(tenantUsers.userId, e.userId)))
        gone.push(row?.role ?? null)
      })
      await end(ok.units, ended)
      const calls = ok.of('onMembershipEnded')
      expect(calls.map(c => c.unit)).toEqual(ORDER)
      expect(calls[0]?.args[0]).toEqual(event(ended))
      expect(gone, 'the hook runs in the transaction that ended it').toEqual([null, null, null])
      expect(await membership(ended.tenantId, ended.admin.id)).toBeNull()

      const kept = await supporting(source)
      const failing = withFixtures(['onMembershipEnded'])
      await expect(end(failing.units, kept)).rejects.toThrow(/hookfix-b.onMembershipEnded/)
      expect(failing.of('onMembershipEnded').map(c => c.unit)).toEqual(['hookfix-a', 'hookfix-b'])
      expect(await membership(kept.tenantId, kept.admin.id), 'rolled back').toBe('support')
      return kept
    }

    const isGlobalAdmin = async (userId: string) =>
      (await db.select().from(users).where(eq(users.id, userId)))[0]?.isGlobalAdmin

    it('U4 onMembershipEnded: an admin leaving support, inside the leave', async () => {
      await endsSupport(
        'manual',
        (units, { tenantId, admin }) =>
          leaveSupport(db as never, {
            tenantId,
            admin,
            sessionId: crypto.randomUUID(),
            actor: null,
            units,
          }),
        ({ tenantId, admin }) => ({
          userId: admin.id,
          tenantId,
          reason: 'member_removed',
          actorUserId: admin.id,
        })
      )
    })

    it('U4 onMembershipEnded: global admin revoked, inside the revocation', async () => {
      const revoker = await impl.person()
      await db.update(users).set({ isGlobalAdmin: true }).where(eq(users.id, revoker))
      const [actor] = await db.select().from(users).where(eq(users.id, revoker))
      if (!actor) throw new Error('the fixture revoker was not created')
      const kept = await endsSupport(
        'manual',
        (units, { admin }) =>
          setGlobalAdmin(db as never, {
            userId: admin.id,
            isGlobalAdmin: false,
            actor,
            actingAs: null,
            units,
          }),
        ({ tenantId, admin }) => ({
          userId: admin.id,
          tenantId,
          reason: 'member_removed',
          actorUserId: revoker,
        })
      )
      expect(await isGlobalAdmin(kept.admin.id), 'the revocation rolled back').toBe(true)
    })

    it("U4 onMembershipEnded: the issuer's global-admin claim gone, with no actor", async () => {
      const { logger } = recordingLogger()
      const kept = await endsSupport(
        'idp',
        (units, { admin }) =>
          reconcileIdpClaims(
            db as never,
            admin,
            { orgs: [], admit: true, globalAdmin: false, issuedAt: new Date() },
            logger,
            { units } as never,
            null as never
          ),
        ({ tenantId, admin }) => ({ userId: admin.id, tenantId, reason: 'member_removed' })
      )
      expect(await isGlobalAdmin(kept.admin.id), 'the demotion rolled back').toBe(true)
    })

    it('U7 afterMembershipEnded: after the removal committed, once, in order; a throw is logged and the removal stands', async () => {
      const { tenant, owner } = await organisation()
      const member = await joined(tenant.id)
      const seen: unknown[] = []
      const f = withFixtures(['afterMembershipEnded'], async (hook, handle, args) => {
        if (hook !== 'afterMembershipEnded') return
        const [endings] = args as [readonly MembershipEnded[]]
        const [row] = await handle
          .select({ role: tenantUsers.role })
          .from(tenantUsers)
          .where(
            and(
              eq(tenantUsers.tenantId, tenant.id),
              eq(tenantUsers.userId, endings[0]?.userId ?? '')
            )
          )
        seen.push(row?.role ?? null)
      })
      const { warned, logger } = recordingLogger()
      const { after, sent } = afterWith(logger)
      await remove(f.units, tenant.id, owner, member, after)
      const calls = f.of('afterMembershipEnded')
      expect(calls.map(c => c.unit)).toEqual(ORDER)
      for (const c of calls) {
        expect(c.args[0]).toEqual([
          { userId: member, tenantId: tenant.id, reason: 'member_removed', actorUserId: owner },
        ])
        await expectActingAs(c.unit, c.args[1], sent)
      }
      expect(seen, 'the hook runs after the removal committed').toEqual([null, null, null])
      const order = f.log.map(c => c.hook)
      expect(order.lastIndexOf('onMembershipEnded')).toBeLessThan(
        order.indexOf('afterMembershipEnded')
      )
      expect(warned.map(w => w.obj.plugin)).toEqual(['hookfix-b'])
      expect(await membership(tenant.id, member), 'the removal stands').toBeNull()

      // A removal an in-operation hook rolled back calls none.
      const kept = await joined(tenant.id)
      const failing = withFixtures(['onMembershipEnded'])
      await expect(
        remove(failing.units, tenant.id, owner, kept, afterWith(logger).after)
      ).rejects.toThrow(/hookfix-b.onMembershipEnded/)
      expect(failing.of('afterMembershipEnded')).toEqual([])
    })

    it('U7 afterMembershipEnded: an admin’s or a provider’s block, one blocked ending', async () => {
      const person = await impl.person()
      const f = withFixtures()
      const { after, sent } = afterWith(recordingLogger().logger)
      await setUserBlocked(db as never, { userId: person, blocked: true, units: f.units, after })
      const calls = f.of('afterMembershipEnded')
      expect(calls.map(c => c.unit)).toEqual(ORDER)
      expect(calls[0]?.args[0]).toEqual([{ userId: person, reason: 'blocked' }])
      await expectActingAs('hookfix-a', calls[0]?.args[1], sent)
      // Unblocking ends nothing.
      const back = withFixtures()
      await setUserBlocked(db as never, {
        userId: person,
        blocked: false,
        units: back.units,
        after,
      })
      expect(back.of('afterMembershipEnded')).toEqual([])

      // A provider's block: the same one ending.
      const leaver = await impl.person()
      const provider = withFixtures()
      const units = provider.units
      await blockDeprovisioned(db as never, { userId: leaver, source: 'plugin:x', units, after })
      expect(provider.of('afterMembershipEnded').map(c => c.unit)).toEqual(ORDER)
      expect(provider.of('afterMembershipEnded')[0]?.args[0]).toEqual([
        { userId: leaver, reason: 'blocked' },
      ])
    })

    it('U7 afterMembershipEnded: a provider’s sync ending two memberships is one call with both', async () => {
      const person = await impl.person()
      const [first, second] = [(await organisation()).tenant, (await organisation()).tenant]
      if (!first || !second) throw new Error('the fixture organisations were not created')
      for (const tenantId of [first.id, second.id]) {
        await db
          .insert(tenantUsers)
          .values({ tenantId, userId: person, role: 'member', source: 'idp' })
      }
      const [user] = await db.select().from(users).where(eq(users.id, person))
      const f = withFixtures()
      const { after } = afterWith(recordingLogger().logger)
      await reconcileIdpClaims(
        db as never,
        user as never,
        { orgs: [], admit: true, globalAdmin: false, issuedAt: new Date() },
        after.logger as never,
        { units: f.units } as never,
        config,
        undefined,
        after
      )
      const calls = f.of('afterMembershipEnded')
      expect(calls.map(c => c.unit)).toEqual(ORDER)
      const endings = calls[0]?.args[0] as readonly MembershipEnded[]
      expect(
        [...endings].sort((a, b) => (a.tenantId ?? '').localeCompare(b.tenantId ?? ''))
      ).toEqual(
        [first.id, second.id]
          .sort()
          .map(tenantId => ({ userId: person, tenantId, reason: 'member_removed' }))
      )
      // Nothing left to end: no call.
      const again = withFixtures()
      await removeIdpMembership(db as never, {
        tenantId: first.id,
        userId: person,
        units: again.units,
        after,
      })
      expect(again.of('afterMembershipEnded')).toEqual([])
    })

    it('U7 afterMembershipEnded: never for a support row ending', async () => {
      const { tenantId, admin } = await supporting('manual')
      const f = withFixtures()
      await leaveSupport(db as never, {
        tenantId,
        admin,
        sessionId: crypto.randomUUID(),
        actor: null,
        units: f.units,
      })
      expect(f.of('onMembershipEnded').map(c => c.unit)).toEqual(ORDER)
      expect(f.of('afterMembershipEnded')).toEqual([])
    })

    it('U5 onTenantDeleted: in order, with the tenant and env; a throw is logged and the next unit runs', async () => {
      const tenantId = crypto.randomUUID()
      const f = withFixtures(['onTenantDeleted'])
      const { warned, logger } = recordingLogger()
      const env = impl.env()
      await runTenantDeletedHooks(db as never, tenantId, f.units, env, logger)
      const calls = f.of('onTenantDeleted')
      expect(calls.map(c => c.unit)).toEqual(ORDER)
      for (const c of calls) expect(c.args).toEqual([tenantId, env])
      expect(warned.map(w => w.obj.plugin)).toEqual(['hookfix-b'])
    })

    it("U6 onUnitToggled: only the toggled unit's; a throw is logged and swallowed", async () => {
      const tenantId = crypto.randomUUID()
      for (const [unitId, enabled] of [
        ['hookfix-b', false],
        ['hookfix-c', true],
      ] as const) {
        const f = withFixtures(['onUnitToggled'])
        const { warned, logger } = recordingLogger()
        await runUnitToggledHooks(
          db as never,
          { tenantId, unitId, enabled },
          f.units,
          impl.platform(),
          impl.env(),
          logger
        )
        expect(f.log.map(c => [c.unit, c.hook, ...c.args.slice(0, 2)])).toEqual([
          [unitId, 'onUnitToggled', tenantId, enabled],
        ])
        expect(warned.length).toBe(unitId === 'hookfix-b' ? 1 : 0)
      }
      // A kit unit is never switched: no hook runs.
      const kitUnit = appUnits.find(u => u.kind === 'kit')
      const f = withFixtures()
      if (kitUnit) {
        await runUnitToggledHooks(
          db as never,
          { tenantId, unitId: kitUnit.id, enabled: false },
          f.units,
          impl.platform(),
          impl.env()
        )
        expect(f.log).toEqual([])
      }
    })
  }
)
