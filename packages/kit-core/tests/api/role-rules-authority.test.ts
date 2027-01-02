/**
 * Pins (`packages/kit-testkit/src/internal/pins.ts`): authority over roles, as every role is answered TODAY — who may
 * change whose role to what, who may remove whom (the last owner, an owner, a support row, their
 * own row), who may invite at which role, whether an invitation still holds when its issuer's role
 * changed, what a demotion revokes, that accepting never demotes, and who is told a person joined.
 * Each case builds its own organisation, so no case sees another's writes. Recorded on the base
 * before any rule moved; every case is its own test. An owner stepping down revokes what the new role
 * could not issue in `security/invitation-authority.test.ts`.
 */

import path from 'node:path'
import { notifications, teamInvitations, tenantUsers } from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { pinFile } from '@rocketflare/kit-testkit/internal/pins'
import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, describe, it } from 'vitest'
import { hashToken } from '../../src/crypto/internal/hash'
import { randomToken } from '../../src/crypto/internal/ids'
import type { MembershipRole } from '../../src/org/internal/tables/tenant-users'

const db = setupTestDatabase()
const env = createTestEnv()
const pins = pinFile(path.join(import.meta.dirname, '__pins__'), 'role-rules-authority')
afterAll(() => pins.save())

type ActorKind = 'owner' | 'admin' | 'member' | 'support' | 'gaMember'
const ACTORS: ActorKind[] = ['owner', 'admin', 'member', 'support', 'gaMember']
const roleOf = (a: ActorKind): MembershipRole => (a === 'gaMember' ? 'member' : a)

async function person(tenantId: string, role: MembershipRole | null, ga = false) {
  const user = await createTestUser(db, { isGlobalAdmin: ga })
  if (role) await linkUserToTenant(db, user.id, tenantId, role)
  const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  return { ...user, cookie }
}

const actorIn = (tenantId: string, a: ActorKind) =>
  person(tenantId, roleOf(a), a === 'support' || a === 'gaMember')

const call = (cookie: Record<string, string>, method: string, path: string, body?: unknown) =>
  request(path, { method, headers: cookie }, { env, ...(body !== undefined ? { json: body } : {}) })
/** Accept has a rate-limit bucket of its own; a fresh store per case keeps every case under it. */
const accept = (cookie: Record<string, string>, token: string) =>
  request(
    `/api/invite/${token}/accept`,
    { method: 'POST', headers: cookie },
    { env: createTestEnv() }
  )

async function outcome(res: Response) {
  if (res.status >= 400) {
    const body = (await res.json()) as { code?: string }
    return [res.status, body.code ?? null]
  }
  return res.status
}

async function roleNow(tenantId: string, userId: string) {
  const [row] = await db
    .select({ role: tenantUsers.role })
    .from(tenantUsers)
    .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, userId)))
  return row?.role ?? 'gone'
}

// ---- Role changes and removals ----------------------------------------------------------------

type Target = 'coOwner' | 'soleOwner' | 'admin' | 'member' | 'support' | 'self'
const TARGETS: Target[] = ['coOwner', 'soleOwner', 'admin', 'member', 'support', 'self']
const OPS = ['→owner', '→admin', '→member', 'remove'] as const

/**
 * One row for each way the rules decide, not one for each pair: a member stops at the ability
 * whoever they name, a support row is locked whoever asks, and an admin is refused an owner, or
 * making one, before the owners are counted. `members.test.ts` and `role-rules-backstops.test.ts`
 * hold the same refusals.
 */
function decidesItsOwnWay(actor: ActorKind, target: Target, op: (typeof OPS)[number]) {
  // The acting owner is an owner too, so nobody else is the sole one.
  if (actor === 'owner' && target === 'soleOwner') return false
  if (actor === 'member') return target === 'self' && (op === '→admin' || op === 'remove')
  if (target === 'support') return op === 'remove' && (actor === 'admin' || actor === 'gaMember')
  if (actor === 'support' && target === 'self') return op === '→admin' || op === 'remove'
  if (actor === 'admin' && target === 'coOwner') return false
  if (actor === 'admin' && target === 'soleOwner') return op === '→member'
  if (actor === 'admin' && op === '→owner') return target === 'self'
  return true
}

describe('role change and removal', () => {
  for (const actor of ACTORS) {
    for (const target of TARGETS) {
      for (const op of OPS) {
        if (!decidesItsOwnWay(actor, target, op)) continue
        const name = `${actor} ${op} ${target}`
        it(name, async () => {
          const tenantId = (await createTestTenant(db)).id
          if (target !== 'soleOwner') await person(tenantId, 'owner')
          const me = await actorIn(tenantId, actor)
          const them =
            target === 'self'
              ? me
              : await person(
                  tenantId,
                  target === 'coOwner' || target === 'soleOwner' ? 'owner' : target,
                  target === 'support'
                )
          const path = `/api/members/${them.id}`
          const res =
            op === 'remove'
              ? await call(me.cookie, 'DELETE', path)
              : await call(me.cookie, 'PATCH', path, { role: op.slice(1) })
          pins.check(name, { outcome: await outcome(res), after: await roleNow(tenantId, them.id) })
        })
      }
    }
  }
})

// ---- Invitations -----------------------------------------------------------------------------

describe('invite at a role', () => {
  for (const actor of ACTORS) {
    for (const role of ['owner', 'admin', 'member'] as const) {
      const name = `${actor} invites ${role}`
      it(name, async () => {
        const tenantId = (await createTestTenant(db)).id
        await person(tenantId, 'owner')
        const me = await actorIn(tenantId, actor)
        const email = `invitee_${randomToken(6).toLowerCase()}@example.test`
        const res = await call(me.cookie, 'POST', '/api/invitations', { email, role })
        pins.check(name, await outcome(res))
      })
    }
  }
})

/** A pending invitation issued by `issuerId`, with a token the test knows. */
async function invitation(tenantId: string, issuerId: string, email: string, role: string) {
  const token = randomToken(32)
  const [row] = await db
    .insert(teamInvitations)
    .values({
      tenantId,
      email,
      role: role as never,
      tokenHash: await hashToken(token),
      invitedByUserId: issuerId,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    .returning()
  return { token, id: row?.id ?? '' }
}

describe('accept: the issuer must still be able to issue it', () => {
  const cases: [issuer: ActorKind, role: string, issuerBecomes: MembershipRole | null][] = [
    ['owner', 'owner', null],
    ['owner', 'owner', 'admin'],
    ['owner', 'admin', 'member'],
    ['owner', 'member', 'admin'],
    ['admin', 'admin', null],
    ['admin', 'member', null],
    ['admin', 'owner', null],
    ['admin', 'admin', 'member'],
    ['admin', 'member', 'member'],
    ['admin', 'member', 'owner'],
    ['member', 'member', null],
    ['support', 'admin', null],
    ['support', 'owner', null],
    ['gaMember', 'owner', null],
  ]
  for (const [issuer, role, becomes] of cases) {
    const name = `${issuer} issued ${role}, issuer now ${becomes ?? 'unchanged'}`
    it(name, async () => {
      const tenantId = (await createTestTenant(db)).id
      const owner = await person(tenantId, 'owner')
      const admin = await person(tenantId, 'admin')
      // A bystander member, told nothing: who is told is the organisation's admins alone.
      await person(tenantId, 'member')
      const by = await actorIn(tenantId, issuer)
      const invitee = await person(tenantId, null)
      const { token } = await invitation(tenantId, by.id, invitee.email, role)
      if (becomes) {
        await db
          .update(tenantUsers)
          .set({ role: becomes })
          .where(and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.userId, by.id)))
      }
      const res = await accept(invitee.cookie, token)
      const told = await db
        .select({ userId: notifications.userId, type: notifications.type })
        .from(notifications)
        .where(eq(notifications.tenantId, tenantId))
      const who = (id: string) =>
        id === owner.id ? 'owner' : id === admin.id ? 'admin' : id === by.id ? 'issuer' : 'other'
      pins.check(name, {
        outcome: await outcome(res),
        role: await roleNow(tenantId, invitee.id),
        told: told.map(n => `${n.type} ${who(n.userId)}`).sort(),
      })
    })
  }
})

describe('accept never demotes', () => {
  for (const [existing, invited] of [
    ['admin', 'member'],
    ['member', 'admin'],
    ['owner', 'admin'],
    ['member', 'owner'],
    ['support', 'member'],
    ['support', 'admin'],
  ] as const) {
    const name = `${existing} accepts ${invited}`
    it(name, async () => {
      const tenantId = (await createTestTenant(db)).id
      const owner = await person(tenantId, 'owner')
      const me = await person(tenantId, existing, existing === 'support')
      const { token } = await invitation(tenantId, owner.id, me.email, invited)
      const res = await accept(me.cookie, token)
      pins.check(name, { outcome: await outcome(res), role: await roleNow(tenantId, me.id) })
    })
  }
})

describe('a role change revokes the invitations the new role could not issue', () => {
  for (const [from, to] of [
    ['admin', 'member'],
    ['admin', 'owner'],
    ['member', 'admin'],
  ] as const) {
    const name = `${from} → ${to}`
    it(name, async () => {
      const tenantId = (await createTestTenant(db)).id
      const owner = await person(tenantId, 'owner')
      const them = await person(tenantId, from)
      for (const role of ['owner', 'admin', 'member']) {
        await invitation(
          tenantId,
          them.id,
          `${role}_${randomToken(6).toLowerCase()}@example.test`,
          role
        )
      }
      const res = await call(owner.cookie, 'PATCH', `/api/members/${them.id}`, { role: to })
      const pending = await db
        .select({ role: teamInvitations.role })
        .from(teamInvitations)
        .where(
          and(
            eq(teamInvitations.tenantId, tenantId),
            eq(teamInvitations.invitedByUserId, them.id),
            isNull(teamInvitations.revokedAt)
          )
        )
      pins.check(name, { outcome: await outcome(res), pending: pending.map(p => p.role).sort() })
    })
  }
})
