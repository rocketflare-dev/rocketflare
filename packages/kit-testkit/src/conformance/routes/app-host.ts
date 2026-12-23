/**
 * The route host the route conformance kit check (`checks/api/route-conformance.test.ts`) hands
 * every route suite (`./<area>.ts`): the app's routes, through every middleware, held to the
 * contracts the CLI calls. What it supplies: how to send a request, an organisation with an owner
 * and a member (API keys and browser sessions), a person with no organisation, a global admin, the
 * rows a route reads (a trace, a failed document, a group, a fact, an invitation, an access
 * request, an answer to rate, an MCP connection), an exclusive and a batchable agent, an upload
 * target, a configured sign-in provider and an address behind single sign-on (a fixture unit's
 * policy). The fixture agents stand in for the app's; the batchable one is the second fixture with
 * `exclusive` turned off while the check runs. The app is read through the test kit (`testHost`:
 * its units, contracts and config), never imported, and the kit's tables come from the kit
 * packages' schema slices.
 *
 * Every suite is called whatever the app composes: a suite that belongs to a unit (chat,
 * knowledge, …) says so where it is defined and runs only when the app composes that unit. The
 * seeds that write a unit's tables follow the same list (`composes`).
 *
 * `waive` is the app's `routeWaivers` (`apps/web/src/kit-checks.ts`): a case the app changed on
 * purpose, by its key (`ROUTE-CASES.md`), with why.
 */

import type { AnyAgentDefinition } from '@rocketflare/kit-agents/definition'
import { agentRuns } from '@rocketflare/kit-agents/schema'
import { agentDirectoryOf } from '@rocketflare/kit-agents/unit'
import type { EntityTypeRegistration } from '@rocketflare/kit-ai/knowledge/facts/types'
import { approvalInputDigest } from '@rocketflare/kit-ai/chat/internal/approvals'
import {
  chatToolApprovals,
  conversations,
  documentGroups,
  documents,
  messages,
} from '@rocketflare/kit-ai/schema'
import { accessRequests, groups, groupTypes } from '@rocketflare/kit-core/schema'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll } from 'vitest'
import { z } from 'zod'
import { parkOnAsk, startRun } from '../../fixtures/agent-runs'
import { scriptPlatformChat, seedChatTrace } from '../../fixtures/ai'
import {
  bearerHeader,
  createTestApiKey,
  createTestGlobalAdmin,
  createTestInvitation,
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
  setTestFeature,
} from '../../fixtures/auth'
import { createTestEnv } from '../../fixtures/bindings'
import { composes } from '../../fixtures/composition'
import { setupTestDatabase } from '../../fixtures/db'
import { testHost } from '../../fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '../../fixtures/fixture-agents'
import {
  seedDocument,
  seedEntity,
  seedFact,
  useKnowledgeEntityTypes,
} from '../../fixtures/knowledge-facts'
import { connectMcp } from '../../fixtures/mcp'
import { request } from '../../fixtures/request'
import { withKitDefaultRoles } from '../../fixtures/roles'
import { withServerPlugins } from '../../fixtures/server-plugins'
import type { Waivers } from '../waivers'
import type { RouteHost, RouteOrganisation } from './host'
import { conformanceIntegrationsPlugin } from './integrations'
import { routeFeaturesEnabled } from './route-features'

/**
 * The app's route host, its fixtures registered as hooks of the calling file: call it at a test
 * file's top level, in the `api-fixtures` project (`// @vitest-fixture-agents`). `features` are the
 * app's own `environmentGated` flags its deployment ships (`routeFeatures`, `./route-features.ts`).
 */
export function appRouteHost(waive: Waivers, features: readonly string[] = []): RouteHost {
  // Under the kit's default cells, on purpose: the route suites act as an owner and a member and
  // expect the kit's answers for them (a member's 403 on the admin routes), so they prove the app's
  // routes enforce the matrix in force, with the kit's put in force for this file. What the app's own
  // matrix grants is the roles check's (`checks/api/roles-conformance.test.ts`), under the app's cells.
  withKitDefaultRoles()

  const db = setupTestDatabase()
  // The deployment ships the MCP server and integrations (nothing in `FEATURES_DISABLED`), so their
  // routes answer, and the app's own gated flags, so a kit route it mounts behind one answers;
  // `without: 'mcp'` or `'integrations'` is a deployment that disables one.
  const enabled = routeFeaturesEnabled(features)
  const shipped = { FEATURES_ENABLED: enabled, FEATURES_DISABLED: '' }
  const env = createTestEnv(shipped)
  const noEmbeddings = createTestEnv({ AI: undefined, ...shipped })
  const noRuns = createTestEnv({ AGENT_RUN_WORKFLOW: undefined, ...shipped })
  const noMcp = createTestEnv({ ...shipped, FEATURES_DISABLED: 'mcp' })
  const noIntegrations = createTestEnv({ ...shipped, FEATURES_DISABLED: 'integrations' })
  const envWithout = {
    embeddings: noEmbeddings,
    models: noEmbeddings,
    runs: noRuns,
    mcp: noMcp,
    integrations: noIntegrations,
  } as const
  /** The app's chat history window, read from its config once the app is loaded. */
  const chatHistoryChars = () =>
    Number(
      (testHost.config(env) as { readonly CHAT_HISTORY_MAX_CHARS?: number }).CHAT_HISTORY_MAX_CHARS
    )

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
    // An integration of the check's own, so the installation and connection routes have one to act on.
    conformanceIntegrationsPlugin,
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
  beforeAll(() => useKnowledgeEntityTypes([promotableTeam]))
  afterAll(() => useKnowledgeEntityTypes(null))

  // The second fixture agent, batchable while the file runs: its definition is the one the app's
  // directory answers (the fixture unit's own object), so its `meta` is swapped in place.
  let batchable: { meta: AnyAgentDefinition['meta'] } | undefined
  let originalMeta: AnyAgentDefinition['meta'] | undefined
  beforeAll(() => {
    const definition = agentDirectoryOf(testHost.units).get(FIXTURE_AGENT_B)
    if (!definition) throw new Error(`${FIXTURE_AGENT_B} is not installed: run in api-fixtures`)
    batchable = definition as { meta: AnyAgentDefinition['meta'] }
    originalMeta = batchable.meta
    batchable.meta = { ...originalMeta, exclusive: false }
  })
  afterAll(() => {
    if (batchable && originalMeta) batchable.meta = originalMeta
  })

  /** Each organisation's people, for the seeds that write as one of them. */
  const owners = new Map<string, string>()
  const members = new Map<string, string>()

  const host: RouteHost = {
    name: 'this app',
    get contracts() {
      return testHost.contracts
    },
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
        return seedChatTrace(db, env, { tenantId: org.id, userId: owners.get(org.id) })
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
        await setTestFeature(db, 'knowledge-facts', org.id, on, ownerId)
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
        const { id, token } = await createTestInvitation(db, {
          tenantId: org.id,
          email: invitee.email,
          invitedByUserId: owners.get(org.id) ?? '',
        })
        return { id, token, invitee: await sessionFor(invitee.id) }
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
        await setTestFeature(db, 'knowledge-context', org.id, on, ownerId)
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
          await seedFact(db, {
            tenantId: org.id,
            entityId: entity.id,
            documentId: doc.id,
            value: 1,
          })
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
        const { ref } = await startRun(env, db, {
          agents: agentDirectoryOf(testHost.units),
          tenantId: org.id,
          agentKey: FIXTURE_AGENT_B,
          input: { topic: 'conformance' },
          userId,
          claim: false,
        })
        const ask = await parkOnAsk(db, {
          ...ref,
          key: 'go-ahead',
          spec: { kind: 'approval', message: 'Go ahead?' },
        })
        return { runId: ref.runId, interruptId: ask.id }
      },
      async pastTheWindow(org, conversationId) {
        const long = 'x'.repeat(chatHistoryChars())
        await db.insert(messages).values(
          (['user', 'assistant'] as const).map(role => ({
            conversationId,
            tenantId: org.id,
            role,
            content: long,
          }))
        )
      },
      async chatAsk(org, conversationId) {
        const userId = owners.get(org.id)
        if (!userId) throw new Error('not an organisation of this host')
        const toolCallId = `call_${crypto.randomUUID()}`
        const input = { note: 'conformance' }
        const [ask] = await db
          .insert(chatToolApprovals)
          .values({
            tenantId: org.id,
            conversationId,
            requestedByUserId: userId,
            toolCallId,
            toolName: 'conformance_tool',
            unit: 'core',
            reason: 'tool_call',
            message: 'Run the conformance tool',
            input,
            inputDigest: await approvalInputDigest(input),
            expiresAt: new Date(Date.now() + 10 * 60_000),
          })
          .returning({ id: chatToolApprovals.id })
        if (!ask) throw new Error('no chat ask')
        return ask.id
      },
      chatReply(text) {
        // The bindings the test env carries are the app's (its registry), which the kit's own typecheck lacks.
        scriptPlatformChat(env as { AI?: unknown }, [{ text }])
      },
    },
    agents: {
      exclusive: { key: FIXTURE_AGENT, input: { text: 'hello' } },
      batchable: { key: FIXTURE_AGENT_B, input: { topic: 'conformance' } },
    },
    upload: { target: 'uploads', name: 'notes.txt', contentType: 'text/plain', text: 'Hello.' },
    // A case this app changed on purpose, by its key (`packages/kit-testkit/ROUTE-CASES.md`), with
    // why: skipped with its reason, every other case still runs. Authentication and tenant-isolation
    // cases are never waived; a permission case needs `{ reason, replacedBy }`, the app's own test.
    waive,
  }
  return host
}
