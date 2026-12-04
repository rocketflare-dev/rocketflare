/**
 * The chat conversation rules, tested at the SERVICE layer (`services/ai/conversations.ts`),
 * independently of `routes/chat.ts`, which an app may rewrite:
 *
 * - every entry point asserts its own CASL action FIRST — before the raw id and before the
 *   database (the handle here throws on any use) or the model resolver;
 * - the stats panel and a manual compaction also need `manage AiConfig`: a member is refused;
 * - ownership is the predicate: another member's thread is a 404 for an admin too, and another
 *   tenant's is a 404 for everyone; a list holds only the caller's own;
 * - a create resolves the client before any row (a 503 leaves nothing behind), and records its
 *   activity through the caller's `defer`;
 * - a compaction with nothing outside the window is a 409, otherwise it ENQUEUES.
 */

import { createMongoAbility } from '@casl/ability'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import type { AppAbility } from '@rocketflare/shared/permissions'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { activityEvents } from '@/db/schema'
import { kit } from '@/kit'
import {
  compactConversationAs,
  conversationForTurnAs,
  conversationStatsAs,
  createConversationAs,
  deleteConversationAs,
  getConversationAs,
  listConversationsAs,
} from '../../src/chat/conversations'
import { conversations, messages } from '../../src/schema'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const env = createTestEnv({ CHAT_HISTORY_MAX_CHARS: '1000' })
const cfg = loadConfig(env)
const platform = testPlatform(env)
const BAD = 'not-a-uuid'
const ABSENT = '00000000-0000-4000-8000-000000000001'
const noDefer = () => {}
const logger = { info: () => {} }

/** A handle that fails the test the moment a service reads before it has asserted. */
const untouchable = new Proxy({} as Database, {
  get(_, prop) {
    throw new Error(`database touched before the ability was asserted (${String(prop)})`)
  },
})
/** A platform whose model runtime fails the test if the resolver reaches it. */
const unreachable = {
  get ai(): never {
    throw new Error('the resolver ran before the ability was asserted')
  },
}

function actor(userId: string, role: MembershipRole) {
  return {
    user: { id: userId, name: `${role} person` },
    tenant: { name: 'Rules Co' },
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}
type Actor = ReturnType<typeof actor>
const powerless = (who: Actor): Actor => ({ ...who, ability: emptyAbility() })

let tenantA: string
let tenantB: string
let adminA: Actor
let memberA: Actor
let memberB: Actor
let mineA: string
let adminsA: string
let theirsB: string

async function person(tenantId: string, role: MembershipRole): Promise<Actor> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  return actor(user.id, role)
}

async function thread(tenantId: string, userId: string, turns = 0): Promise<string> {
  const [row] = await db
    .insert(conversations)
    .values({ tenantId, userId, title: 'rules', provider: 'workers_ai', model: 'm' })
    .returning()
  const id = row?.id ?? ''
  for (let i = 0; i < turns; i++) {
    await db.insert(messages).values({
      tenantId,
      conversationId: id,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `${'x'.repeat(400)} turn ${i}`,
      createdAt: new Date(Date.now() - (turns - i) * 1000),
    })
  }
  return id
}

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  tenantB = (await createTestTenant(db)).id
  adminA = await person(tenantA, 'admin')
  memberA = await person(tenantA, 'member')
  memberB = await person(tenantB, 'member')
  mineA = await thread(tenantA, memberA.user.id, 2)
  adminsA = await thread(tenantA, adminA.user.id, 8)
  theirsB = await thread(tenantB, memberB.user.id, 2)
})

/** Every entry point, as `who` in tenant A over `db`, on `id`. */
function calls(who: Actor, database: Database, id: string) {
  const deps = { db: database, units: testHost.units, tenantId: tenantA, auth: who }
  return {
    list: () => listConversationsAs(deps, { page: 1, pageSize: 20 }),
    create: () =>
      createConversationAs(
        { ...deps, cfg, platform: unreachable as never, defer: noDefer },
        { title: 'x' }
      ),
    get: () => getConversationAs(deps, id),
    stats: () =>
      conversationStatsAs(
        {
          ...deps,
          cfg,
          invocation: {
            env,
            platform: unreachable as never,
            units: testHost.units,
            contracts: testHost.contracts,
          },
        },
        id
      ),
    compact: () => compactConversationAs({ ...deps, cfg, logger, jobs: platform.jobs }, id),
    delete: () => deleteConversationAs(deps, id),
    turn: () => conversationForTurnAs(deps, id),
  }
}

describe('the ability comes first', () => {
  it('refuses a powerless caller at every entry point, before the id, the database or a model', async () => {
    for (const [name, call] of Object.entries(calls(powerless(memberA), untouchable, BAD))) {
      await expect(call(), name).rejects.toMatchObject({ statusCode: 403 })
    }
  })

  it('refuses a member the stats panel and a manual compaction, before the id', async () => {
    const member = calls(memberA, untouchable, BAD)
    await expect(member.stats()).rejects.toMatchObject({ statusCode: 403 })
    await expect(member.compact()).rejects.toMatchObject({ statusCode: 403 })
  })

  it('answers a malformed id with the 404 once the action passes, before the database', async () => {
    const admin = calls(adminA, untouchable, BAD)
    for (const call of [admin.get, admin.stats, admin.compact, admin.delete, admin.turn]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 404, message: 'Not found: id' })
    }
  })
  it('asks for the action each entry point names: reading a thread is not taking a turn in it', async () => {
    // Every built-in role manages its conversations, so only a narrower ability tells the actions
    // apart: one that may read but not update.
    const reader = {
      ...memberA,
      ability: createMongoAbility<AppAbility>([{ action: 'read', subject: 'Conversation' }]),
    }
    await expect(calls(reader, untouchable, BAD).turn()).rejects.toMatchObject({ statusCode: 403 })
    await expect(calls(reader, untouchable, BAD).delete()).rejects.toMatchObject({
      statusCode: 403,
    })
    await expect(calls(reader, untouchable, BAD).create()).rejects.toMatchObject({
      statusCode: 403,
    })
    expect((await calls(reader, db, mineA).get()).id).toBe(mineA)
  })
})

describe('ownership is the predicate', () => {
  it("answers another member's thread with the 404, an admin's view included", async () => {
    const admin = calls(adminA, db, mineA)
    for (const call of [admin.get, admin.stats, admin.compact, admin.delete, admin.turn]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 404 })
    }
    const own = await calls(memberA, db, mineA).get()
    expect(own.id).toBe(mineA)
    expect(own.messages).toHaveLength(2)
  })

  it("answers another tenant's thread with the 404, even to its own person in the wrong tenant", async () => {
    // memberB's own id, asked from tenant A: the tenant predicate alone refuses it.
    const crossed = calls(memberB, db, theirsB)
    for (const call of [crossed.get, crossed.delete, crossed.turn]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 404 })
    }
    expect(await db.select().from(conversations).where(eq(conversations.id, theirsB))).toHaveLength(
      1
    )
  })

  it("lists only the caller's own threads in the auth context's tenant", async () => {
    const { items, total } = await calls(memberA, db, ABSENT).list()
    expect(items.map(c => c.id)).toEqual([mineA])
    expect(total).toBe(1)
    const crossed = await calls(memberB, db, ABSENT).list()
    expect(crossed.items).toHaveLength(0)
  })

  it('deletes only the caller’s own thread', async () => {
    const doomed = await thread(tenantA, memberA.user.id)
    await calls(memberA, db, doomed).delete()
    expect(await db.select().from(conversations).where(eq(conversations.id, doomed))).toHaveLength(
      0
    )
    expect(await db.select().from(conversations).where(eq(conversations.id, mineA))).toHaveLength(1)
  })
})

describe('create, stats and compaction', () => {
  it('resolves the client before any row: no provider is a 503 and nothing is written', async () => {
    const before = await db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, memberA.user.id))
    const dark = testPlatform(createTestEnv({ AI: undefined }))
    await expect(
      createConversationAs(
        { db, tenantId: tenantA, auth: memberA, cfg, platform: dark, defer: noDefer },
        {}
      )
    ).rejects.toMatchObject({ statusCode: 503, code: 'ai_not_configured' })
    expect(
      await db.select().from(conversations).where(eq(conversations.userId, memberA.user.id))
    ).toHaveLength(before.length)
  })

  it("creates the caller's own thread and records its activity through the caller's defer", async () => {
    const work: Array<() => Promise<unknown>> = []
    const created = await createConversationAs(
      {
        db,
        tenantId: tenantB,
        auth: memberB,
        cfg,
        platform,
        defer: (fn: () => Promise<unknown>) => void work.push(fn),
      },
      { title: 'mine' }
    )
    expect(created).toMatchObject({ tenantId: tenantB, userId: memberB.user.id, title: 'mine' })
    const rows = () =>
      db
        .select()
        .from(activityEvents)
        .where(and(eq(activityEvents.tenantId, tenantB), eq(activityEvents.subjectId, created.id)))
    expect(await rows()).toHaveLength(0)
    for (const fn of work.splice(0)) await fn()
    expect(await rows()).toHaveLength(1)
  })

  it("builds the stats of an admin's own thread", async () => {
    const stats = await conversationStatsAs(
      {
        db,
        tenantId: tenantA,
        auth: adminA,
        cfg,
        invocation: { env, platform, units: testHost.units, contracts: testHost.contracts },
      },
      adminsA
    )
    expect(stats).toBeTruthy()
  })

  it('refuses a compaction with nothing outside the window, and enqueues one otherwise', async () => {
    const short = await thread(tenantA, adminA.user.id, 1)
    const deps = {
      db,
      units: testHost.units,
      tenantId: tenantA,
      auth: adminA,
      cfg,
      logger,
      jobs: platform.jobs,
    }
    await expect(compactConversationAs(deps, short)).rejects.toMatchObject({
      statusCode: 409,
      code: 'nothing_to_compact',
    })
    const sent = stubs(env).queue.messages.length
    const answer = await compactConversationAs(deps, adminsA)
    expect(answer.conversationId).toBe(adminsA)
    expect(answer.pendingMessages).toBeGreaterThan(0)
    const queued = stubs(env).queue.messages.slice(sent)
    expect(queued.map(m => (m.body as { type: string }).type)).toEqual(['chat.compact'])
    expect(queued[0]?.body).toMatchObject({ type: 'chat.compact' })
    expect((queued[0]?.body as { payload?: unknown } | undefined)?.payload).toMatchObject({
      tenantId: tenantA,
      conversationId: adminsA,
      force: true,
    })
  })
})
