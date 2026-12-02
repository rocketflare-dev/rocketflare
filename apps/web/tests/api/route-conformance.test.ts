// @vitest-fixture-agents
/**
 * The route conformance suites (`@testkit/conformance/routes/<area>`) over this app: its routes,
 * through every middleware, held to the contracts the CLI calls (`@rocketflare/shared/routes/*`).
 * The host below is what an app supplies: how to send a request, an organisation with an owner and
 * a member, the rows a route reads (a trace, a failed document, a group, a fact), an exclusive and a
 * batchable agent, and an upload target. The fixture agents stand in for the app's (an app passes
 * its own); the batchable one is the second fixture with `exclusive` turned off for this file.
 */

import { contracts } from '@rocketflare/shared/contracts'
import { describeActivityRoutes } from '@testkit/conformance/routes/activity'
import { describeAgentsRoutes } from '@testkit/conformance/routes/agents'
import { describeAiRoutes } from '@testkit/conformance/routes/ai'
import { describeAuthRoutes } from '@testkit/conformance/routes/auth'
import { describeChatRoutes } from '@testkit/conformance/routes/chat'
import { describeDocumentsRoutes } from '@testkit/conformance/routes/documents'
import { describeDomainGrantsRoutes } from '@testkit/conformance/routes/domain-grants'
import { describeEvalsRoutes } from '@testkit/conformance/routes/evals'
import { describeFeaturesRoutes } from '@testkit/conformance/routes/features'
import { describeFeedbackRoutes } from '@testkit/conformance/routes/feedback'
import { describeGroupsRoutes } from '@testkit/conformance/routes/groups'
import { describeHealthRoutes } from '@testkit/conformance/routes/health'
import type { RouteHost, RouteOrganisation } from '@testkit/conformance/routes/host'
import { describeKeysRoutes } from '@testkit/conformance/routes/keys'
import { describeKnowledgeRoutes } from '@testkit/conformance/routes/knowledge'
import { describeMeRoutes } from '@testkit/conformance/routes/me'
import { describeMembersRoutes } from '@testkit/conformance/routes/members'
import { describeTenantRoutes } from '@testkit/conformance/routes/tenant'
import { describeTracesRoutes } from '@testkit/conformance/routes/traces'
import { describeUploadsRoutes } from '@testkit/conformance/routes/uploads'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll } from 'vitest'
import { z } from 'zod'
import { databaseSpanStore } from '@/api/observability/span-store'
import { tracerFor, withAgentTrace } from '@/api/observability/tracing'
import { requestInterrupt } from '@/api/services/agents/interrupts'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { enqueueRun, parkRun } from '@/api/services/agents/runs'
import { setTenantOverride } from '@/api/services/features'
import { overrideKnowledgeEntityTypesForTests } from '@/api/services/knowledge/registry'
import type { EntityTypeRegistration } from '@/api/services/knowledge/types'
import { loadConfig } from '@/config'
import { agentRuns, documents, groups, groupTypes, messages } from '@/db/schema'
import {
  bearerHeader,
  createTestApiKey,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
} from '../helpers/auth'
import { setupTestDatabase } from '../helpers/db'
import { testHost } from '../helpers/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '../helpers/fixture-agents'
import { seedDocument, seedEntity, seedFact } from '../helpers/knowledge-facts'
import { request } from '../helpers/request'
import { createTestEnv, scriptPlatformChat, testRuns } from '../mocks/bindings'

const db = setupTestDatabase()
const env = createTestEnv()
const noEmbeddings = createTestEnv({ AI: undefined })
const noRuns = createTestEnv({ AGENT_RUN_WORKFLOW: undefined })
const envWithout = { embeddings: noEmbeddings, models: noEmbeddings, runs: noRuns } as const
const cfg = loadConfig(env)

/** A registered entity type with a table (the kit's own `groups`), so a staging entity promotes. */
const promotableTeam: EntityTypeRegistration = {
  type: 'conformance.team',
  label: 'Team',
  table: groups,
  labelColumn: groups.name,
  facts: z.object({ size: z.number() }),
}
beforeAll(() => overrideKnowledgeEntityTypesForTests(() => [promotableTeam]))
afterAll(() => overrideKnowledgeEntityTypesForTests(null))

const original = AGENTS[FIXTURE_AGENT_B]
beforeAll(() => {
  AGENTS[FIXTURE_AGENT_B] = { ...original, meta: { ...original.meta, exclusive: false } }
})
afterAll(() => {
  AGENTS[FIXTURE_AGENT_B] = original
})

/** Each organisation's people, for the seeds that write as one of them. */
const owners = new Map<string, string>()

const host: RouteHost = {
  name: 'this app',
  contracts,
  send: (req, options) =>
    request(
      req.path,
      { method: req.method, headers: req.headers, body: req.raw },
      { env: options?.without ? envWithout[options.without] : env, json: req.json }
    ),
  async organisation(): Promise<RouteOrganisation> {
    const { user, tenant } = await createTestTenantWithUser(db, 'owner')
    const member = await createTestUser(db)
    await linkUserToTenant(db, member.id, tenant.id, 'member')
    owners.set(tenant.id, user.id)
    const ownerKey = await createTestApiKey(db, tenant.id, user.id)
    const memberKey = await createTestApiKey(db, tenant.id, member.id)
    return {
      id: tenant.id,
      owner: bearerHeader(ownerKey.key),
      member: bearerHeader(memberKey.key),
    }
  },
  seed: {
    async trace(org) {
      const tracer = tracerFor(cfg, { store: databaseSpanStore(db) })
      let traceId = ''
      await withAgentTrace(
        'chat',
        { tracer, tenantId: org.id, userId: owners.get(org.id), input: 'hi' },
        async trace => {
          traceId = trace.traceId
        }
      )
      await tracer.flush()
      return traceId
    },
    async failedDocument(org) {
      const doc = await seedDocument(db, {
        tenantId: org.id,
        title: 'Failed to index',
        ownerUserId: owners.get(org.id) ?? null,
      })
      await db.update(documents).set({ status: 'failed' }).where(eq(documents.id, doc.id))
      return doc.id
    },
    async group(org) {
      const [type] = await db
        .insert(groupTypes)
        .values({ tenantId: org.id, name: 'Department' })
        .onConflictDoNothing()
        .returning()
      const [group] = await db
        .insert(groups)
        .values({ tenantId: org.id, groupTypeId: type?.id ?? '', name: 'Finance' })
        .returning()
      if (!group) throw new Error('no group')
      return group.id
    },
    async knowledgeFacts(org, on) {
      const ownerId = owners.get(org.id)
      if (!ownerId) throw new Error('not an organisation of this host')
      await setTenantOverride(db, contracts, 'knowledge-facts', org.id, on, ownerId)
    },
    async fact(org) {
      const ownerId = owners.get(org.id) ?? null
      const entity = await seedEntity(db, { tenantId: org.id, name: 'Conformance Co' })
      const doc = await seedDocument(db, {
        tenantId: org.id,
        title: 'Conformance source',
        ownerUserId: ownerId,
      })
      const fact = await seedFact(db, {
        tenantId: org.id,
        entityId: entity.id,
        documentId: doc.id,
        value: 5,
        state: 'unconfirmed',
        reviewerUserId: ownerId,
      })
      return fact.id
    },
    async documentWithoutText(org, failed) {
      const doc = await seedDocument(db, {
        tenantId: org.id,
        title: failed ? 'Could not convert' : 'Converting',
        ownerUserId: owners.get(org.id) ?? null,
      })
      await db
        .update(documents)
        .set({ content: null, status: failed ? 'failed' : 'pending' })
        .where(eq(documents.id, doc.id))
      return doc.id
    },
    async knowledgeContext(org, on) {
      const ownerId = owners.get(org.id)
      if (!ownerId) throw new Error('not an organisation of this host')
      await setTenantOverride(db, contracts, 'knowledge-context', org.id, on, ownerId)
    },
    async entities(org) {
      const ownerId = owners.get(org.id) ?? null
      const doc = await seedDocument(db, { tenantId: org.id, title: 'Entity source' })
      const target = await seedEntity(db, { tenantId: org.id, name: 'Northwind Trading' })
      const source = await seedEntity(db, {
        tenantId: org.id,
        name: 'Northwind Trading Ltd',
        reviewerUserId: ownerId,
        possibleMatches: [{ kind: 'staging', id: target.id, label: target.name, score: 0.5 }],
      })
      for (const entity of [source, target]) {
        await seedFact(db, { tenantId: org.id, entityId: entity.id, documentId: doc.id, value: 1 })
      }
      return {
        source: { id: source.id, type: source.type },
        target: { id: target.id, type: target.type },
        documentId: doc.id,
      }
    },
    async promotable(org) {
      const [type] = await db
        .insert(groupTypes)
        .values({ tenantId: org.id, name: 'Teams' })
        .onConflictDoNothing()
        .returning()
      const typeId =
        type?.id ??
        (await db.query.groupTypes.findFirst({ where: eq(groupTypes.tenantId, org.id) }))?.id
      const [row] = await db
        .insert(groups)
        .values({ tenantId: org.id, groupTypeId: typeId ?? '', name: 'Platform team' })
        .returning()
      const doc = await seedDocument(db, { tenantId: org.id, title: 'Team source' })
      const entity = await seedEntity(db, {
        tenantId: org.id,
        type: promotableTeam.type,
        name: 'Platform',
        reviewerUserId: owners.get(org.id) ?? null,
      })
      await seedFact(db, {
        tenantId: org.id,
        entityId: entity.id,
        entityType: promotableTeam.type,
        documentId: doc.id,
        key: 'size',
        value: 4,
      })
      if (!row) throw new Error('no row')
      return { entity: { id: entity.id, type: entity.type }, rowId: row.id }
    },
    async pendingAsk(org) {
      const userId = owners.get(org.id)
      if (!userId) throw new Error('not an organisation of this host')
      const { run } = await enqueueRun(db, cfg, testRuns(env), {
        units: testHost.units,
        agents: agentDirectory,
        tenantId: org.id,
        agentKey: FIXTURE_AGENT_B,
        input: { topic: 'conformance' },
        userId,
      })
      await db.update(agentRuns).set({ status: 'running' }).where(eq(agentRuns.id, run.id))
      const ask = await requestInterrupt(db, {
        tenantId: org.id,
        runId: run.id,
        key: 'go-ahead',
        spec: { kind: 'approval', message: 'Go ahead?' },
      })
      if (!(await parkRun(db, org.id, run.id))) throw new Error('the run did not park')
      return { runId: run.id, interruptId: ask.id }
    },
    async pastTheWindow(org, conversationId) {
      const long = 'x'.repeat(cfg.CHAT_HISTORY_MAX_CHARS)
      await db.insert(messages).values(
        (['user', 'assistant'] as const).map(role => ({
          conversationId,
          tenantId: org.id,
          role,
          content: long,
        }))
      )
    },
    chatReply(text) {
      scriptPlatformChat(env, [{ text }])
    },
  },
  agents: {
    exclusive: { key: FIXTURE_AGENT, input: { text: 'hello' } },
    batchable: { key: FIXTURE_AGENT_B, input: { topic: 'conformance' } },
  },
  upload: { target: 'uploads', name: 'notes.txt', contentType: 'text/plain', text: 'Hello.' },
}

describeActivityRoutes(host)
describeAgentsRoutes(host)
describeAiRoutes(host)
describeAuthRoutes(host)
describeChatRoutes(host)
describeDocumentsRoutes(host)
describeDomainGrantsRoutes(host)
describeEvalsRoutes(host)
describeFeaturesRoutes(host)
describeFeedbackRoutes(host)
describeGroupsRoutes(host)
describeHealthRoutes(host)
describeKeysRoutes(host)
describeKnowledgeRoutes(host)
describeMeRoutes(host)
describeMembersRoutes(host)
describeTenantRoutes(host)
describeTracesRoutes(host)
describeUploadsRoutes(host)
