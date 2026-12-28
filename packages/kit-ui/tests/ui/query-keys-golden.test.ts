/**
 * The golden for every key in the kit's query families, byte for byte. Cache invalidation depends
 * on these arrays and nothing else: a root that changes, a segment renamed or an argument moved
 * silently stops a refetch (the realtime nudge, a mutation's invalidation, a prefix like
 * `agentRuns.all` covering `agentRuns.list()`). A change here is deliberate, and changes the
 * server's nudge entity with it when it is a root.
 *
 * The kit's families are `queryKeys` from `@/ui/lib/query-keys`, and nothing else; the app's
 * merge (`kitUi.queryKeys`, built by `createKitUi`) holds them and every installed unit's, each
 * the unit's own object. A unit's own golden lives with the unit (its own `query-keys` test), so
 * removing a unit never fails this file.
 */

import { kitUi } from '@kit-app/ui/kit'
import { describe, expect, it } from 'vitest'
import { queryKeys } from '../../src/api/query-keys'
import { flattenFamilies } from './helpers/query-key-golden'

const merged = kitUi.queryKeys as unknown as Record<string, unknown>
const kitRoots = Object.keys(queryKeys)
const isKitRoot = (root: string) => kitRoots.includes(root)
const pick = (node: Record<string, unknown>, keep: (root: string) => boolean) =>
  Object.fromEntries(Object.entries(node).filter(([root]) => keep(root)))
/** Every installed unit's families, as the unit itself declared them, in unit order. */
const unitFamilies = kitUi.units.flatMap(unit =>
  Object.entries((unit.queryKeys ?? {}) as Record<string, unknown>)
)

const KIT_GOLDEN = {
  'appInfo.all': ['app-info'],
  'auth.all': ['auth'],
  'auth.session': ['auth', 'session'],
  'auth.methods': ['auth', 'methods'],
  'auth.providers': ['auth', 'providers'],
  'auth.nativeRequest()': ['auth', 'native-request', undefined],
  'auth.nativeRequest(sample)': ['auth', 'native-request', 'acme://auth'],
  'oauthConsent.all': ['oauth-consent'],
  'oauthConsent.detail()': ['oauth-consent', undefined],
  'oauthConsent.detail(sample)': ['oauth-consent', 'req-1'],
  'me.all': ['me'],
  'me.profile': ['me', 'profile'],
  'me.preferences': ['me', 'preferences'],
  'tenant.all': ['tenant'],
  'tenant.current': ['tenant', 'current'],
  'tenant.settings': ['tenant', 'settings'],
  'tenants.all': ['tenants'],
  'members.all': ['members'],
  'members.list()': ['members', 'list', {}],
  'members.list(sample)': ['members', 'list', { page: 2, q: 'ann' }],
  'invitations.all': ['invitations'],
  'invitations.list()': ['invitations', 'list', {}],
  'invitations.list(sample)': ['invitations', 'list', { page: 2 }],
  'invitations.details()': ['invitations', 'details', undefined],
  'invitations.details(sample)': ['invitations', 'details', 'tok-1'],
  'pendingInvitations.all': ['pending-invitations'],
  'keys.all': ['keys'],
  'notifications.all': ['notifications'],
  'notifications.list()': ['notifications', 'list', {}],
  'notifications.list(sample)': ['notifications', 'list', { unread: true }],
  'notifications.unreadCount': ['notifications', 'unread-count'],
  'activity.all': ['activity'],
  'activity.list()': ['activity', 'list', {}],
  'activity.list(sample)': ['activity', 'list', { page: 3 }],
  'home.all': ['home'],
  'home.summary': ['home', 'summary'],
  'integrations.all': ['integrations'],
  'integrations.overview': ['integrations', 'overview'],
  'integrations.mcpServers': ['integrations', 'mcp', 'servers'],
  'integrations.mcpPolicy': ['integrations', 'mcp', 'policy'],
  'integrations.mcpTools()': ['integrations', 'mcp', 'tools', undefined],
  'integrations.mcpTools(sample)': ['integrations', 'mcp', 'tools', 'srv-1'],
  'integrations.mcpMyTools()': ['integrations', 'mcp', 'my-tools', undefined],
  'integrations.mcpMyTools(sample)': ['integrations', 'mcp', 'my-tools', 'conn-1'],
  'integrations.deliveries()': ['integrations', 'webhooks', 'deliveries', undefined, undefined],
  'integrations.deliveries(sample)': ['integrations', 'webhooks', 'deliveries', 'calendar', 20],
  'integrations.delivery()': ['integrations', 'webhooks', 'delivery', undefined],
  'integrations.delivery(sample)': ['integrations', 'webhooks', 'delivery', 'del-1'],
  'integrations.endpoints()': ['integrations', 'webhooks', 'endpoints', undefined],
  'integrations.endpoints(sample)': ['integrations', 'webhooks', 'endpoints', 'calendar'],
  'integrations.outbound()': ['integrations', 'outbound', 'list', undefined],
  'integrations.outbound(sample)': ['integrations', 'outbound', 'list', 'shop'],
  'integrations.outboundDeliveries()': [
    'integrations',
    'outbound',
    'deliveries',
    undefined,
    undefined,
  ],
  'integrations.outboundDeliveries(sample)': ['integrations', 'outbound', 'deliveries', 'shop', 20],
  'integrations.mcpConnections()': ['integrations', 'mcp', 'connections', undefined],
  'integrations.mcpConnections(sample)': ['integrations', 'mcp', 'connections', 'mine'],
  'mcp.all': ['mcp'],
  'mcp.settings': ['mcp', 'settings'],
  'mcp.tools': ['mcp', 'tools'],
  'mcp.connections': ['mcp', 'connections'],
  'mcp.myConnections': ['mcp', 'my-connections'],
  'ai.all': ['ai'],
  'ai.configs': ['ai', 'configs'],
  'ai.providers': ['ai', 'providers'],
  'ai.readiness': ['ai', 'readiness'],
  'ai.chatReadiness': ['ai', 'readiness', 'chat'],
  'ai.prompts': ['ai', 'prompts'],
  'ai.usage.all': ['ai', 'usage'],
  'ai.usage.summary()': ['ai', 'usage', 'summary', {}],
  'ai.usage.summary(sample)': ['ai', 'usage', 'summary', { days: 30 }],
  'ai.knowledge': ['ai', 'knowledge'],
  'ai.budgets': ['ai', 'budgets'],
  'ai.agentModels': ['ai', 'agent-models'],
  'ai.feedback.all': ['ai', 'feedback'],
  'ai.feedback.mine()': ['ai', 'feedback', 'mine', '', ''],
  'ai.feedback.mine(sample)': ['ai', 'feedback', 'mine', 'message', 'm1,m2'],
  'agents.all': ['agents'],
  'agents.list': ['agents', 'list'],
  'agents.inventory': ['agents', 'inventory'],
  'agentRuns.all': ['agent-run'],
  'agentRuns.list()': ['agent-run', 'list', {}],
  'agentRuns.list(sample)': ['agent-run', 'list', { status: 'running' }],
  'agentRuns.detail()': ['agent-run', 'detail', undefined],
  'agentRuns.detail(sample)': ['agent-run', 'detail', 'run-1'],
  'agentRuns.row()': ['agent-run', 'row', undefined],
  'agentRuns.row(sample)': ['agent-run', 'row', 'run-1'],
  'agentRuns.stats()': ['agent-run', 'stats', undefined],
  'agentRuns.stats(sample)': ['agent-run', 'stats', 7],
  'agentRuns.timeline()': ['agent-run', 'timeline', undefined],
  'agentRuns.timeline(sample)': ['agent-run', 'timeline', 'run-1'],
  'agentRuns.awaiting': ['agent-run', 'awaiting'],
  'agentRunAgui.all': ['agent-run-agui'],
  'agentRunAgui.detail()': ['agent-run-agui', undefined],
  'agentRunAgui.detail(sample)': ['agent-run-agui', 'run-1'],
  'documents.all': ['documents'],
  'documents.list()': ['documents', 'list', {}],
  'documents.list(sample)': ['documents', 'list', { page: 1 }],
  'documents.detail()': ['documents', 'detail', undefined],
  'documents.detail(sample)': ['documents', 'detail', 'doc-1'],
  'documents.content()': ['documents', 'content', undefined, undefined],
  'documents.content(sample)': ['documents', 'content', 'doc-1', 20000],
  'documents.passages()': ['documents', 'passages', undefined, {}],
  'documents.passages(sample)': ['documents', 'passages', 'doc-1', { q: 'x' }],
  'documents.card()': ['documents', 'card', undefined],
  'documents.card(sample)': ['documents', 'card', 'doc-1'],
  'documents.facets': ['documents', 'facets'],
  'search.all': ['search'],
  'search.names()': ['search', 'names', {}],
  'search.names(sample)': ['search', 'names', { q: 'acme' }],
  'search.documents()': ['search', 'documents', {}],
  'search.documents(sample)': ['search', 'documents', { query: 'acme' }],
  'knowledge.all': ['knowledge'],
  'knowledge.review()': ['knowledge', 'review', {}],
  'knowledge.review(sample)': ['knowledge', 'review', { mine: true }],
  'knowledge.entity()': ['knowledge', 'entity', undefined, undefined],
  'knowledge.entity(sample)': ['knowledge', 'entity', 'example.customer', 'ent-1'],
  'knowledge.mentioned()': ['knowledge', 'mentioned', undefined],
  'knowledge.mentioned(sample)': ['knowledge', 'mentioned', 'acme'],
  'knowledge.documentFacts()': ['knowledge', 'document-facts', undefined],
  'knowledge.documentFacts(sample)': ['knowledge', 'document-facts', 'doc-1'],
  'knowledge.promoteCandidates()': ['knowledge', 'promote-candidates', undefined, undefined],
  'knowledge.promoteCandidates(sample)': ['knowledge', 'promote-candidates', 'ent-1', 'acm'],
  'knowledge.entities()': ['knowledge', 'entities', {}],
  'knowledge.entities(sample)': ['knowledge', 'entities', { type: 'x' }],
  'knowledge.connections()': ['knowledge', 'connections', undefined, undefined],
  'knowledge.connections(sample)': ['knowledge', 'connections', 'example.customer', 'ent-1'],
  'knowledge.map()': ['knowledge', 'map', {}],
  'knowledge.map(sample)': ['knowledge', 'map', { q: 'x' }],
  'knowledgeReviewCount.all': ['knowledge-review-count'],
  'chat.all': ['chat'],
  'chat.context()': ['chat', 'context', undefined],
  'chat.context(sample)': ['chat', 'context', { kind: 'sales.lead', ref: {} }],
  'chat.conversations.all': ['chat', 'conversations'],
  'chat.conversations.list()': ['chat', 'conversations', 'list', {}],
  'chat.conversations.list(sample)': ['chat', 'conversations', 'list', { page: 1 }],
  'chat.conversations.detail()': ['chat', 'conversations', 'detail', undefined],
  'chat.conversations.detail(sample)': ['chat', 'conversations', 'detail', 'conv-1'],
  'chat.conversations.stats()': ['chat', 'conversations', 'stats', undefined],
  'chat.conversations.stats(sample)': ['chat', 'conversations', 'stats', 'conv-1'],
  'chat.conversations.approval()': ['chat', 'conversations', 'approval', undefined, undefined],
  'chat.conversations.approval(sample)': ['chat', 'conversations', 'approval', 'conv-1', 'ap-1'],
  'groups.all': ['groups'],
  'groups.types': ['groups', 'types'],
  'groups.list()': ['groups', 'list', {}],
  'groups.list(sample)': ['groups', 'list', { type: 'team' }],
  'groups.detail()': ['groups', 'detail', undefined],
  'groups.detail(sample)': ['groups', 'detail', 'grp-1'],
  'groups.mine': ['groups', 'mine'],
  'groups.domainGrants': ['groups', 'domain-grants'],
  'features.all': ['features'],
  'admin.all': ['admin'],
  'admin.accessRequests.all': ['admin', 'access-requests'],
  'admin.accessRequests.list()': ['admin', 'access-requests', 'list', {}],
  'admin.accessRequests.list(sample)': ['admin', 'access-requests', 'list', { status: 'pending' }],
  'admin.tenants.all': ['admin', 'tenants'],
  'admin.tenants.list()': ['admin', 'tenants', 'list', {}],
  'admin.tenants.list(sample)': ['admin', 'tenants', 'list', { q: 'acme' }],
  'admin.tenants.detail()': ['admin', 'tenants', 'detail', undefined],
  'admin.tenants.detail(sample)': ['admin', 'tenants', 'detail', 'ten-1'],
  'admin.featureFlags.all': ['admin', 'feature-flags'],
  'admin.featureFlags.overrides()': ['admin', 'feature-flags', 'overrides', undefined],
  'admin.featureFlags.overrides(sample)': ['admin', 'feature-flags', 'overrides', 'flag-1'],
  'admin.integrations': ['admin', 'integrations'],
  'admin.users.all': ['admin', 'users'],
  'admin.users.list()': ['admin', 'users', 'list', {}],
  'admin.users.list(sample)': ['admin', 'users', 'list', { q: 'ann' }],
  'admin.users.detail()': ['admin', 'users', 'detail', undefined],
  'admin.users.detail(sample)': ['admin', 'users', 'detail', 'usr-1'],
}

describe('the query-key golden', () => {
  it('pins every kit family, byte for byte', () => {
    const kit = flattenFamilies(queryKeys)
    expect(kit).toStrictEqual(KIT_GOLDEN)
    expect(JSON.stringify(kit)).toBe(JSON.stringify(KIT_GOLDEN))
  })

  it('merges the kit’s families unchanged, the same objects', () => {
    expect(flattenFamilies(pick(merged, isKitRoot))).toStrictEqual(KIT_GOLDEN)
    for (const [root, family] of Object.entries(queryKeys)) expect(merged[root]).toBe(family)
  })

  it('merges each installed unit’s families as the unit’s own objects', () => {
    for (const [root, family] of unitFamilies) expect(merged[root]).toBe(family)
  })

  it('holds exactly the kit’s roots, then each unit’s, in unit order', () => {
    expect(Object.keys(merged)).toEqual([...kitRoots, ...unitFamilies.map(([root]) => root)])
  })
})
