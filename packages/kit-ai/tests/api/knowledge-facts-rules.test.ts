/**
 * The knowledge-facts gates, tested at the SERVICE layer (`services/knowledge/facts-admin.ts`),
 * independently of `routes/knowledge.ts` and of the mount's `requireFeature`, which an app may
 * rewrite or drop:
 *
 * - the tenant's `knowledge-facts` flag comes FIRST: off → 404 `feature_disabled` for every
 *   caller, a powerless one and one holding `manage all` alike, before the ability or the database;
 * - then the CASL action: `read KnowledgeFact` to read, `update KnowledgeFact` to act (403), before
 *   the database (the handle here throws on any use) and before the path id;
 * - then the raw path id: malformed → 404 `Not found: id`, still before the database;
 * - acting is the reviewer's or a manager's, and the reader is derived from `auth`.
 * The visibility and tenant rules beneath are pinned by the knowledge-* api tests.
 */

import type { Database } from '@rocketflare/kit-core/db/client'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import {
  seedDocument,
  seedEntity,
  seedFact,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { activityEvents } from '@/db/schema'
import { kit } from '@/kit'
import {
  documentFactsAs,
  entityCardAs,
  keepEntitySeparateAs,
  listKnowledgeEntitiesAs,
  listReviewItemsAs,
  mentionedFactsAs,
  mergeEntityAs,
  promoteCandidatesAs,
  promoteEntityAs,
  reviewFactAs,
  reviewReaderOf,
} from '../../src/knowledge/facts/facts-admin'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()

const TENANT = '00000000-0000-4000-8000-0000000000aa'
const ABSENT = '00000000-0000-4000-8000-000000000001'
const BAD = 'not-a-uuid'

const untouchable = new Proxy({} as Database, {
  get(_, prop) {
    throw new Error(`database touched before the gates (${String(prop)})`)
  },
})
const hub = { defer: () => {}, hub: null }

function authFor(role: MembershipRole, features: string[], isGlobalAdmin = false): AuthContext {
  return {
    user: { id: '00000000-0000-4000-8000-0000000000bb' } as AuthContext['user'],
    tenantId: TENANT,
    tenantUser: { role },
    tenant: { id: TENANT, name: 'T', slug: 't' } as AuthContext['tenant'],
    session: { id: 'test-session' },
    accessRequestStatus: null,
    ability: buildAbility({ role, isGlobalAdmin, features, domainRoles: {} }, kit.units),
    isGlobalAdmin,
    features,
    groups: [],
    domainRoles: {},
    domains: [],
    grantedDomains: [],
  } as AuthContext
}

/** Read but never act: the narrowest ability that still reads facts. */
function readOnly(auth: AuthContext): AuthContext {
  const ability = {
    can: (action: string, subject: string) => action === 'read' && subject === 'KnowledgeFact',
  } as unknown as AuthContext['ability']
  return { ...auth, ability }
}

const ON = ['knowledge-facts']

const calls = (auth: AuthContext, id: string = ABSENT) => {
  const read = { db: untouchable, units: testHost.units, tenantId: TENANT, auth }
  const act = { ...read, defer: () => {}, realtime: hub }
  return {
    reads: [
      ['listReviewItemsAs', () => listReviewItemsAs(read, { page: 1, pageSize: 20 })],
      ['mentionedFactsAs', () => mentionedFactsAs(read, 'probe')],
      ['documentFactsAs', () => documentFactsAs(read, id)],
      ['listKnowledgeEntitiesAs', () => listKnowledgeEntitiesAs(read, { page: 1, pageSize: 20 })],
      ['entityCardAs', () => entityCardAs(read, 'person', id)],
    ] as const,
    acts: [
      ['promoteCandidatesAs', () => promoteCandidatesAs(read, id, undefined)],
      ['reviewFactAs', () => reviewFactAs(act, id, 'confirm')],
      ['mergeEntityAs', () => mergeEntityAs(act, id, { kind: 'staging', id: ABSENT })],
      ['promoteEntityAs', () => promoteEntityAs(act, id, 'x')],
      ['keepEntitySeparateAs', () => keepEntitySeparateAs(act, id)],
    ] as const,
  }
}

describe('the flag comes first', () => {
  for (const [who, auth] of [
    ['a powerless caller', () => ({ ...authFor('owner', []), ability: emptyAbility() })],
    ['a global admin', () => authFor('owner', [], true)],
    ['an owner', () => authFor('owner', [])],
  ] as const) {
    it(`is the dark 404 for ${who}`, async () => {
      const { reads, acts } = calls(auth(), BAD)
      for (const [, call] of [...reads, ...acts]) {
        await expect(call()).rejects.toMatchObject({ statusCode: 404, code: 'feature_disabled' })
      }
    })
  }
})

describe('then the action, before the database and the id', () => {
  it('refuses a powerless caller everything with the 403', async () => {
    const { reads, acts } = calls({ ...authFor('owner', ON), ability: emptyAbility() }, BAD)
    for (const [, call] of [...reads, ...acts]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 403, code: 'forbidden' })
    }
  })

  it('refuses a read-only caller every action, before the id', async () => {
    const { acts } = calls(readOnly(authFor('member', ON)), BAD)
    for (const [, call] of acts) {
      await expect(call()).rejects.toMatchObject({ statusCode: 403 })
    }
  })

  it('answers a malformed id with the 404 once the action passes, before the database', async () => {
    const member = authFor('member', ON)
    const { acts } = calls(member, BAD)
    for (const [, call] of acts) {
      await expect(call()).rejects.toMatchObject({ statusCode: 404, message: 'Not found: id' })
    }
    await expect(
      documentFactsAs(
        { units: testHost.units, db: untouchable, tenantId: TENANT, auth: member },
        BAD
      )
    ).rejects.toMatchObject({ statusCode: 404, message: 'Not found: id' })
  })
})

describe('the reader is the auth context', () => {
  it('manages only with manage KnowledgeFact', () => {
    expect(reviewReaderOf(authFor('member', ON)).canManage).toBe(false)
    expect(reviewReaderOf(authFor('admin', ON)).canManage).toBe(true)
    const reader = reviewReaderOf(authFor('member', ON))
    expect(reader.scope).toMatchObject({ tenantId: TENANT, bypass: false })
    expect(reader.userId).toBe('00000000-0000-4000-8000-0000000000bb')
  })
})

describe('an action', () => {
  it("records its activity through the caller's defer, never inline", async () => {
    const tenant = await createTestTenant(db)
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenant.id, 'admin')
    const auth = {
      ...authFor('admin', ON),
      user,
      tenantId: tenant.id,
      tenant,
    } as AuthContext
    const doc = await seedDocument(db, { tenantId: tenant.id, title: 'Rules doc' })
    const entity = await seedEntity(db, { tenantId: tenant.id, name: 'Rules Ltd' })
    const fact = await seedFact(db, {
      tenantId: tenant.id,
      entityId: entity.id,
      documentId: doc.id,
      value: 1,
    })
    const work: Array<() => Promise<unknown>> = []
    const result = await reviewFactAs(
      {
        units: testHost.units,
        db,
        tenantId: tenant.id,
        auth,
        defer: fn => void work.push(fn),
        realtime: hub,
      },
      fact.id,
      'confirm'
    )
    expect(result.fact.id).toBe(fact.id)
    const rows = () =>
      db
        .select()
        .from(activityEvents)
        .where(
          and(
            eq(activityEvents.tenantId, tenant.id),
            eq(activityEvents.type, 'knowledge.fact.reviewed')
          )
        )
    expect(await rows()).toHaveLength(0)
    expect(work).toHaveLength(1)
    for (const fn of work) await fn()
    expect(await rows()).toHaveLength(1)
  })
})
