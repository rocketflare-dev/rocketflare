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
 */

import { contracts } from '@rocketflare/shared/contracts'
import { describeAccessRoutes } from '@testkit/conformance/routes/access'
import { describeActivityRoutes } from '@testkit/conformance/routes/activity'
import { describeAdminRoutes } from '@testkit/conformance/routes/admin'
import { describeAgentsRoutes } from '@testkit/conformance/routes/agents'
import { describeAuthRoutes } from '@testkit/conformance/routes/auth'
import { describeBudgetsRoutes } from '@testkit/conformance/routes/budgets'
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
import { databaseSpanStore } from '@/api/observability/span-store'
import { tracerFor, withAgentTrace } from '@/api/observability/tracing'
import { AGENTS } from '@/api/services/agents/registry'
import { setTenantOverride } from '@/api/services/features'
import { hashToken } from '@/api/utils/core/hash'
import { randomToken } from '@/api/utils/core/ids'
import { loadConfig } from '@/config'
import {
  accessRequests,
  conversations,
  documentGroups,
  documents,
  groups,
  groupTypes,
  messages,
  teamInvitations,
} from '@/db/schema'
import {
  bearerHeader,
  createTestApiKey,
  createTestGlobalAdmin,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '../helpers/auth'
import { setupTestDatabase } from '../helpers/db'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '../helpers/fixture-agents'
import { seedDocument, seedEntity, seedFact } from '../helpers/knowledge-facts'
import { connectMcp } from '../helpers/mcp'
import { request } from '../helpers/request'
import { withServerPlugins } from '../helpers/server-plugins'
import { createTestEnv } from '../mocks/bindings'

const db = setupTestDatabase()
// The deployment ships the MCP server, so its settings routes answer; `without: 'mcp'` is one
// that does not.
const env = createTestEnv({ FEATURES_ENABLED: 'mcp' })
const noEmbeddings = createTestEnv({ AI: undefined, FEATURES_ENABLED: 'mcp' })
const noMcp = createTestEnv()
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
      {
        env:
          options?.without === 'embeddings'
            ? noEmbeddings
            : options?.without === 'mcp'
              ? noMcp
              : env,
        json: req.json,
      }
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
      const [conversation] = await db
        .insert(conversations)
        .values({
          tenantId: org.id,
          userId: members.get(org.id) ?? '',
          provider: 'anthropic',
          model: 'm',
        })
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
describeAuthRoutes(host)
describeBudgetsRoutes(host)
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
