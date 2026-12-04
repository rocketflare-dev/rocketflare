// @vitest-fixture-agents
/**
 * The route conformance suites (`@testkit/conformance/routes/<area>`) over this app: its routes,
 * through every middleware, held to the contracts the CLI calls (`@rocketflare/shared/routes/*`).
 * The host below is what an app supplies: how to send a request, an organisation with an owner and
 * a member (API keys and browser sessions), a person with no organisation, a global admin, the rows
 * a route reads (a trace, a failed document, a group, a fact, an invitation, an access request, an
 * answer to rate, an MCP connection), an exclusive and a batchable agent, an upload target, a
 * configured sign-in provider and an address behind single sign-on (a fixture plugin's policy). The fixture agents stand in for the app's (an app passes
 * its own); the batchable one is the second fixture with `exclusive` turned off for this file.
 *
 * Every suite is called below whatever the app composes: a suite that belongs to a unit (chat,
 * knowledge, …) says so where it is defined and runs only when the app composes that unit. The
 * seeds that write a unit's tables follow the same list (`composes`).
 */

import { requestInterrupt } from '@rocketflare/kit-agents/interrupts/internal/interrupts'
import { enqueueRun, parkRun } from '@rocketflare/kit-agents/runs/internal/runs'
import { overrideKnowledgeEntityTypesForTests } from '@rocketflare/kit-ai/knowledge/facts/internal/registry'
import type { EntityTypeRegistration } from '@rocketflare/kit-ai/knowledge/facts/types'
import { conversations, documentGroups, documents, messages } from '@rocketflare/kit-ai/schema'
import { hashToken } from '@rocketflare/kit-core/crypto/internal/hash'
import { randomToken } from '@rocketflare/kit-core/crypto/internal/ids'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { databaseSpanStore } from '@rocketflare/kit-core/observability/internal/span-store'
import { tracerFor, withAgentTrace } from '@rocketflare/kit-core/observability/internal/tracing'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { scriptPlatformChat } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  bearerHeader,
  createTestApiKey,
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { createTestEnv, testRuns } from '@rocketflare/kit-testkit/fixtures/bindings'
import { composes } from '@rocketflare/kit-testkit/fixtures/composition'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import {
  seedDocument,
  seedEntity,
  seedFact,
} from '@rocketflare/kit-testkit/fixtures/knowledge-facts'
import { connectMcp } from '@rocketflare/kit-testkit/fixtures/mcp'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { contracts } from '@rocketflare/shared/contracts'
import { describeAccessRoutes } from '@testkit/conformance/routes/access'
import { describeActivityRoutes } from '@testkit/conformance/routes/activity'
import { describeAdminRoutes } from '@testkit/conformance/routes/admin'
import { describeAgentsRoutes } from '@testkit/conformance/routes/agents'
import { describeAiRoutes } from '@testkit/conformance/routes/ai'
import { describeAuthRoutes } from '@testkit/conformance/routes/auth'
import { describeBudgetsRoutes } from '@testkit/conformance/routes/budgets'
import { describeChatRoutes } from '@testkit/conformance/routes/chat'
import { describeDocumentsRoutes } from '@testkit/conformance/routes/documents'
import { describeDomainGrantsRoutes } from '@testkit/conformance/routes/domain-grants'
import { describeEvalsRoutes } from '@testkit/conformance/routes/evals'
import { describeFeaturesRoutes } from '@testkit/conformance/routes/features'
import { describeFeedbackRoutes } from '@testkit/conformance/routes/feedback'
import { describeGroupsRoutes } from '@testkit/conformance/routes/groups'
import { describeHealthRoutes } from '@testkit/conformance/routes/health'
import { describeHomeRoutes } from '@testkit/conformance/routes/home'
import type { RouteHost, RouteOrganisation } from '@testkit/conformance/routes/host'
import { describeInvitationsRoutes } from '@testkit/conformance/routes/invitations'
import { describeKeysRoutes } from '@testkit/conformance/routes/keys'
import { describeKnowledgeRoutes } from '@testkit/conformance/routes/knowledge'
import { describeMcpRoutes } from '@testkit/conformance/routes/mcp'
import { describeMeRoutes } from '@testkit/conformance/routes/me'
import { describeMembersRoutes } from '@testkit/conformance/routes/members'
import { describeNotificationsRoutes } from '@testkit/conformance/routes/notifications'
import { describeTenantRoutes } from '@testkit/conformance/routes/tenant'
import { describeTracesRoutes } from '@testkit/conformance/routes/traces'
import { describeUploadsRoutes } from '@testkit/conformance/routes/uploads'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll } from 'vitest'
import { z } from 'zod'
import { AGENTS, agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import { accessRequests, agentRuns, groups, groupTypes, teamInvitations } from '@/db/schema'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
// The deployment ships the MCP server, so its settings routes answer; `without: 'mcp'` is one
// that does not.
const env = createTestEnv({ FEATURES_ENABLED: 'mcp' })
const noEmbeddings = createTestEnv({ AI: undefined, FEATURES_ENABLED: 'mcp' })
const noRuns = createTestEnv({ AGENT_RUN_WORKFLOW: undefined, FEATURES_ENABLED: 'mcp' })
const noMcp = createTestEnv()
const envWithout = {
  embeddings: noEmbeddings,
  models: noEmbeddings,
  runs: noRuns,
  mcp: noMcp,
} as const
const cfg = loadConfig(env)

/** An address a fixture unit puts behind single sign-on: the `sso_required` refusal's subject. */
const SSO_DOMAIN = 'conformance-sso.test'
withServerPlugins([
  {
    shared: { id: 'conformance-sso' },
    loginMethods: () => [
      { id: 'sso', label: 'Conformance SSO', startPath: '/api/hooks/conformance-sso/sso' },
    ],
    ssoPolicy: async (_db: unknown, email: string) =>
      email.endsWith(`@${SSO_DOMAIN}`)
        ? { required: true as const, methodId: 'sso', label: 'Conformance SSO' }
        : null,
  },
])

/** A browser session for `userId`, acting in `tenantId`. */
const sessionFor = async (userId: string, tenantId?: string) =>
  sessionCookieHeader(await createTestSession(db, userId, tenantId))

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
const members = new Map<string, string>()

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
    members.set(tenant.id, member.id)
    const ownerKey = await createTestApiKey(db, tenant.id, user.id)
    const memberKey = await createTestApiKey(db, tenant.id, member.id)
    return {
      id: tenant.id,
      owner: bearerHeader(ownerKey.key),
      member: bearerHeader(memberKey.key),
      ownerId: user.id,
      memberId: member.id,
      sessions: {
        owner: await sessionFor(user.id, tenant.id),
        member: await sessionFor(member.id, tenant.id),
      },
    }
  },
  async person() {
    const user = await createTestUser(db)
    return { id: user.id, email: user.email, session: await sessionFor(user.id) }
  },
  async globalAdmin() {
    return sessionFor((await createTestGlobalAdmin(db)).id)
  },
  oauthProvider: 'google',
  ssoRequiredEmail: `someone@${SSO_DOMAIN}`,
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
      await db
        .insert(groupTypes)
        .values({ tenantId: org.id, name: 'Department' })
        .onConflictDoNothing()
      const type = await db.query.groupTypes.findFirst({
        where: and(eq(groupTypes.tenantId, org.id), eq(groupTypes.name, 'Department')),
      })
      const [group] = await db
        .insert(groups)
        .values({
          tenantId: org.id,
          groupTypeId: type?.id ?? '',
          name: `Finance ${crypto.randomUUID().slice(0, 8)}`,
        })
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
    async invitation(org) {
      const invitee = await createTestUser(db)
      const token = randomToken(32)
      const [row] = await db
        .insert(teamInvitations)
        .values({
          tenantId: org.id,
          email: invitee.email.toLowerCase(),
          role: 'member',
          tokenHash: await hashToken(token),
          invitedByUserId: owners.get(org.id) ?? '',
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          // Sent an hour ago: out of the resend cool-down.
          lastSentAt: new Date(Date.now() - 60 * 60 * 1000),
        })
        .returning()
      if (!row) throw new Error('no invitation')
      return { id: row.id, token, invitee: await sessionFor(invitee.id) }
    },
    async accessRequest() {
      const user = await createTestUser(db)
      const [row] = await db
        .insert(accessRequests)
        .values({ email: user.email.toLowerCase(), userId: user.id })
        .returning()
      if (!row) throw new Error('no access request')
      return row.id
    },
    async answer(org) {
      const memberId = members.get(org.id) ?? ''
      // A chat answer when the app composes chat; an agent run of the member's otherwise.
      if (!(await composes(KIT_UNIT_IDS.chat))) {
        const [run] = await db
          .insert(agentRuns)
          .values({
            tenantId: org.id,
            agentKey: FIXTURE_AGENT,
            status: 'succeeded',
            input: {},
            requestedByUserId: memberId,
          })
          .returning()
        if (!run) throw new Error('no run')
        return { target: 'agent_run' as const, targetId: run.id }
      }
      const [conversation] = await db
        .insert(conversations)
        .values({ tenantId: org.id, userId: memberId, provider: 'anthropic', model: 'm' })
        .returning()
      if (!conversation) throw new Error('no conversation')
      const [message] = await db
        .insert(messages)
        .values({
          tenantId: org.id,
          conversationId: conversation.id,
          role: 'assistant',
          content: 'An answer.',
        })
        .returning()
      if (!message) throw new Error('no message')
      return { target: 'message' as const, targetId: message.id }
    },
    async restrictTo(org, groupId) {
      // Documents are what a group controls access to here: none without knowledge.
      if (!(await composes(KIT_UNIT_IDS.knowledge))) return false
      const doc = await seedDocument(db, {
        tenantId: org.id,
        title: 'Restricted',
        ownerUserId: owners.get(org.id) ?? null,
      })
      await db.update(documents).set({ visibility: 'groups' }).where(eq(documents.id, doc.id))
      await db.insert(documentGroups).values({ tenantId: org.id, documentId: doc.id, groupId })
    },
    async mcpConnection(org) {
      const connection = await connectMcp(db, env, {
        tenantId: org.id,
        userId: owners.get(org.id) ?? '',
      })
      return connection.grant.id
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

describeAccessRoutes(host)
describeActivityRoutes(host)
describeAdminRoutes(host)
describeAgentsRoutes(host)
describeAiRoutes(host)
describeAuthRoutes(host)
describeBudgetsRoutes(host)
describeChatRoutes(host)
describeDocumentsRoutes(host)
describeDomainGrantsRoutes(host)
describeEvalsRoutes(host)
describeFeaturesRoutes(host)
describeFeedbackRoutes(host)
describeGroupsRoutes(host)
describeHealthRoutes(host)
describeHomeRoutes(host)
describeInvitationsRoutes(host)
describeKeysRoutes(host)
describeKnowledgeRoutes(host)
describeMcpRoutes(host)
describeMeRoutes(host)
describeMembersRoutes(host)
describeNotificationsRoutes(host)
describeTenantRoutes(host)
describeTracesRoutes(host)
describeUploadsRoutes(host)
