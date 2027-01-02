/**
 * The rules of the usage summary, traces, the eval export and feedback, tested at the SERVICE
 * layer (`services/ai/usage.ts`, `services/traces.ts`, `services/evals.ts`,
 * `services/feedback.ts`), independently of the routes an app may rewrite:
 *
 * - every entry point asserts its own CASL action FIRST: a refused caller gets the route's 403
 *   before the database is touched (the handle here throws on any use);
 * - a vote is withdrawn in the auth context's tenant alone, for a person who belongs to two.
 *
 * Who passes, the usage range and another tenant's rows are asked over HTTP: kit-ai's
 * `ai-routes-guards.test.ts`, `feedback.test.ts` and `traces.test.ts`.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { conversations, messages } from '@rocketflare/kit-ai/schema'
import { usageSummaryAs } from '@rocketflare/kit-ai/spend/usage'
import type { Database } from '@rocketflare/kit-core/db/client'
import { noopTracer } from '@rocketflare/kit-core/observability/internal/tracer'
import type { MembershipRole } from '@rocketflare/kit-core/org/internal/tables/tenant-users'
import { buildAbility, emptyAbility } from '@rocketflare/kit-core/permissions/internal/abilities'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestTenant,
  createTestUser,
  linkUserToTenant,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { beforeAll, describe, expect, it } from 'vitest'
import { exportEvalCaseAs } from '../../src/evals/evals'
import {
  listFeedbackAs,
  myFeedbackAs,
  recordFeedbackAs,
  withdrawFeedbackAs,
} from '../../src/evals/feedback'
import { getTraceAs, listTracesAs } from '../../src/evals/traces'

const db = setupTestDatabase()
const cfg = loadConfig(createTestEnv())

/** A handle that fails the test the moment a service reads before it has asserted. */
const untouchable = new Proxy({} as Database, {
  get(_, prop) {
    throw new Error(`database touched before the ability was asserted (${String(prop)})`)
  },
})

function actor(userId: string, role: MembershipRole) {
  return {
    user: { id: userId },
    isGlobalAdmin: false,
    tenantUser: { role },
    domainRoles: {},
    ability: buildAbility({ role, isGlobalAdmin: false, features: [], domainRoles: {} }, kit.units),
  }
}
type Actor = ReturnType<typeof actor>
const powerless = (who: Actor): Actor => ({ ...who, ability: emptyAbility() })

let tenantA: string
let tenantB: string
let adminA: Actor
let memberA: Actor
let answerA: string

async function person(tenantId: string, role: MembershipRole): Promise<Actor> {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, role)
  return actor(user.id, role)
}

beforeAll(async () => {
  tenantA = (await createTestTenant(db)).id
  tenantB = (await createTestTenant(db)).id
  adminA = await person(tenantA, 'admin')
  memberA = await person(tenantA, 'member')

  const [conversation] = await db
    .insert(conversations)
    .values({
      tenantId: tenantA,
      userId: memberA.user.id,
      title: 'Rules',
      provider: 'openai',
      model: 'm',
      domain: 'core',
      visibility: 'tenant',
    })
    .returning()
  if (!conversation) throw new Error('no conversation')
  await db
    .insert(messages)
    .values({ conversationId: conversation.id, tenantId: tenantA, role: 'user', content: 'q?' })
  const [answer] = await db
    .insert(messages)
    .values({
      conversationId: conversation.id,
      tenantId: tenantA,
      role: 'assistant',
      content: 'a.',
    })
    .returning()
  answerA = answer?.id ?? ''
})

describe('every entry point asserts its action before it reads', () => {
  const scope = (who: Actor) => ({ db: untouchable, cfg, tenantId: tenantA, auth: powerless(who) })

  it.each([
    ['usageSummaryAs', () => usageSummaryAs(scope(adminA), {})],
    ['listTracesAs', () => listTracesAs(scope(adminA), { page: 1, pageSize: 20 })],
    ['getTraceAs', () => getTraceAs(scope(adminA), 'whatever')],
    ['exportEvalCaseAs', () => exportEvalCaseAs(scope(adminA), { messageId: answerA })],
    ['listFeedbackAs', () => listFeedbackAs(scope(adminA), { page: 1, pageSize: 20 })],
    [
      'recordFeedbackAs',
      () =>
        recordFeedbackAs(
          { ...scope(memberA), tracer: noopTracer },
          { target: 'message', targetId: answerA, rating: 1 }
        ),
    ],
    ['withdrawFeedbackAs', () => withdrawFeedbackAs(scope(memberA), 'message', answerA)],
    ['myFeedbackAs', () => myFeedbackAs(scope(memberA), 'message', [answerA])],
  ])('%s → 403', async (_, call) => {
    await expect(call()).rejects.toMatchObject({ statusCode: 403, code: 'forbidden' })
  })
})

describe('the tenant is the auth context', () => {
  it('withdraws only in the auth context tenant, for a person who belongs to two', async () => {
    // The member of A joins B too: the same user id, so only the tenant tells the votes apart.
    await linkUserToTenant(db, memberA.user.id, tenantB, 'member')
    const inA = { db, tenantId: tenantA, auth: memberA }
    await recordFeedbackAs(
      { ...inA, tracer: noopTracer },
      {
        target: 'message',
        targetId: answerA,
        rating: -1,
      }
    )
    await withdrawFeedbackAs({ db, tenantId: tenantB, auth: memberA }, 'message', answerA)
    expect(await myFeedbackAs(inA, 'message', [answerA])).toHaveLength(1)
    expect(
      await myFeedbackAs({ db, tenantId: tenantB, auth: memberA }, 'message', [answerA])
    ).toHaveLength(0)
    await withdrawFeedbackAs(inA, 'message', answerA)
  })
})
