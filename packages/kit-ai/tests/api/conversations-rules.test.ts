/**
 * The chat conversation rules, tested at the SERVICE layer (`services/ai/conversations.ts`),
 * independently of `routes/chat.ts`, which an app may rewrite:
 *
 * - every entry point asserts its own CASL action FIRST — before the raw id and before the
 *   database (the handle here throws on any use) or the model resolver;
 * - and the action it names, which no built-in role can show: each of them manages its threads.
 *
 * Ownership, the tenant, the stats panel and compaction are asked over HTTP: `chat.test.ts`,
 * `chat-stats.test.ts`, `ai-routes-guards.test.ts`.
 */

import { createMongoAbility } from '@casl/ability'
import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import type { AppAbility } from '@kit-app/shared/permissions'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  compactConversationAs,
  conversationForTurnAs,
  conversationStatsAs,
  createConversationAs,
  deleteConversationAs,
  getConversationAs,
  listConversationsAs,
} from '../../src/chat/conversations'
import { conversations } from '../../src/schema'

const db = setupTestDatabase()
const env = createTestEnv()
const cfg = loadConfig(env)
const platform = testPlatform(env)
const BAD = 'not-a-uuid'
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
let memberA: Actor
let mineA: string

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantA, 'member')
  memberA = actor(user.id, 'member')
  const [row] = await db
    .insert(conversations)
    .values({
      tenantId: tenantA,
      userId: user.id,
      title: 'rules',
      provider: 'workers_ai',
      model: 'm',
    })
    .returning()
  mineA = row?.id ?? ''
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
