/**
 * The rules of the usage summary, traces, the eval export and feedback, tested at the SERVICE
 * layer (`services/ai/usage.ts`, `services/traces.ts`, `services/evals.ts`,
 * `services/feedback.ts`), independently of the routes an app may rewrite:
 *
 * - every entry point asserts its own CASL action FIRST: a refused caller gets the route's 403
 *   before the database is touched (the handle here throws on any use);
 * - who passes: usage (`manage AiConfig`), traces (`read Trace`), the export and the feedback queue
 *   (`read Feedback`) are admin-level, never a member's; a vote is every member's;
 * - the usage range is checked after the ability, before the query;
 * - the tenant is the auth context's: another tenant's trace, answer and vote are invisible;
 * - the rater is derived from `auth`: a member cannot rate another member's run, an admin can.
 */

import { exportEvalCaseAs } from '@rocketflare/kit-agents/evals/evals'
import {
  listFeedbackAs,
  myFeedbackAs,
  recordFeedbackAs,
  withdrawFeedbackAs,
} from '@rocketflare/kit-agents/evals/feedback'
import { getTraceAs, listTracesAs } from '@rocketflare/kit-agents/evals/traces'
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
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '@/config'
import { agentRuns, aiFeedback } from '@/db/schema'
import { kit } from '@/kit'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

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
let otherMemberA: Actor
let adminB: Actor
let answerA: string
let runA: string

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
  otherMemberA = await person(tenantA, 'member')
  adminB = await person(tenantB, 'admin')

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

  const [run] = await db
    .insert(agentRuns)
    .values({
      tenantId: tenantA,
      // An opaque key: the run is a feedback target, never executed.
      agentKey: 'rules-probe' as never,
      status: 'succeeded',
      input: {},
      requestedByUserId: otherMemberA.user.id,
    })
    .returning()
  runA = run?.id ?? ''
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

describe('who passes', () => {
  it('refuses a member the admin-level reads, before reading', async () => {
    const deps = { db: untouchable, cfg, tenantId: tenantA, auth: memberA }
    for (const call of [
      () => usageSummaryAs(deps, {}),
      () => listTracesAs(deps, { page: 1, pageSize: 20 }),
      () => getTraceAs(deps, 'x'),
      () => exportEvalCaseAs(deps, { messageId: answerA }),
      () => listFeedbackAs(deps, { page: 1, pageSize: 20 }),
    ]) {
      await expect(call()).rejects.toMatchObject({ statusCode: 403 })
    }
  })

  it('checks the usage range after the ability, before any query', async () => {
    const range = { from: new Date('2026-02-01'), to: new Date('2026-01-01') }
    await expect(
      usageSummaryAs({ db: untouchable, tenantId: tenantA, auth: adminA }, range)
    ).rejects.toMatchObject({ statusCode: 400, code: 'invalid_range' })
    await expect(
      usageSummaryAs({ db: untouchable, tenantId: tenantA, auth: memberA }, range)
    ).rejects.toMatchObject({ statusCode: 403 })
  })
})

describe('the tenant is the auth context', () => {
  it("answers another tenant's message, run and vote as absent", async () => {
    const inB = { db, cfg, tenantId: tenantB, auth: adminB }
    await expect(exportEvalCaseAs(inB, { messageId: answerA })).rejects.toMatchObject({
      statusCode: 404,
    })
    await expect(exportEvalCaseAs(inB, { runId: runA })).rejects.toMatchObject({ statusCode: 404 })
    await expect(getTraceAs(inB, runA)).rejects.toMatchObject({ code: 'trace_not_found' })

    const vote = await recordFeedbackAs(
      { db, tenantId: tenantA, auth: memberA, tracer: noopTracer },
      { target: 'message', targetId: answerA, rating: 1 }
    )
    expect(vote.userId).toBe(memberA.user.id)
    const queueB = await listFeedbackAs(inB, { page: 1, pageSize: 100 })
    expect(queueB.items.map(f => f.id)).not.toContain(vote.id)
    const queueA = await listFeedbackAs(
      { db, tenantId: tenantA, auth: adminA },
      { page: 1, pageSize: 100 }
    )
    expect(queueA.items.map(f => f.id)).toContain(vote.id)
    // Withdrawing in B, or as someone else in A, leaves A's vote alone.
    await withdrawFeedbackAs({ db, tenantId: tenantB, auth: adminB }, 'message', answerA)
    await withdrawFeedbackAs({ db, tenantId: tenantA, auth: adminA }, 'message', answerA)
    expect(
      await myFeedbackAs({ db, tenantId: tenantA, auth: memberA }, 'message', [answerA])
    ).toHaveLength(1)
    await withdrawFeedbackAs({ db, tenantId: tenantA, auth: memberA }, 'message', answerA)
    expect(
      await myFeedbackAs({ db, tenantId: tenantA, auth: memberA }, 'message', [answerA])
    ).toHaveLength(0)
    expect(await db.select().from(aiFeedback).where(eq(aiFeedback.id, vote.id))).toHaveLength(0)
  })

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

  it('lets a member rate only what they can read; an admin any run in the tenant', async () => {
    const rate = (who: Actor) =>
      recordFeedbackAs(
        { db, tenantId: tenantA, auth: who, tracer: noopTracer },
        { target: 'agent_run', targetId: runA, rating: -1 }
      )
    await expect(rate(memberA)).rejects.toMatchObject({
      statusCode: 404,
      code: 'agent_run_not_found',
    })
    // The member's own thread is theirs; another member's answer is a 404 for an admin too.
    await expect(
      recordFeedbackAs(
        { db, tenantId: tenantA, auth: otherMemberA, tracer: noopTracer },
        { target: 'message', targetId: answerA, rating: 1 }
      )
    ).rejects.toMatchObject({ statusCode: 404 })
    expect((await rate(otherMemberA)).userId).toBe(otherMemberA.user.id)
    expect((await rate(adminA)).userId).toBe(adminA.user.id)
  })
})
