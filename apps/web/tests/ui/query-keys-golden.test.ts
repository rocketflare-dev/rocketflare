/**
 * The golden for every query key: the kit's families and the example plugin's and both example
 * domains', byte for byte. Cache invalidation depends on these arrays and nothing else: a root that
 * changes, a segment renamed or an argument moved silently stops a refetch (the realtime nudge, a
 * mutation's invalidation, a prefix like `agentRuns.all` covering `agentRuns.list()`). A change
 * here is deliberate, and changes the server's nudge entity with it when it is a root.
 *
 * The kit's families are `queryKeys` from `@/ui/lib/query-keys`; a unit's are read through the
 * merge the app's UI side builds.
 */
import { describe, expect, it } from 'vitest'
import { exampleHrQueryKeys } from '@/example-hr/ui/query-keys'
import { exampleSalesQueryKeys } from '@/example-sales/ui/query-keys'
import { exampleFeatureQueryKeys } from '@/plugins/example-feature/ui/query-keys'
import { queryKeys } from '@/ui/lib/query-keys'
import { flattenFamilies } from './helpers/query-key-golden'

const merged = queryKeys as unknown as Record<string, unknown>
const isUnitRoot = (root: string) => root.includes(':')
const pick = (node: Record<string, unknown>, keep: (root: string) => boolean) =>
  Object.fromEntries(Object.entries(node).filter(([root]) => keep(root)))

const KIT_GOLDEN = {
  'appInfo.all': ['app-info'],
  'auth.all': ['auth'],
  'auth.session': ['auth', 'session'],
  'auth.methods': ['auth', 'methods'],
  'auth.providers': ['auth', 'providers'],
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
  'mcp.all': ['mcp'],
  'mcp.settings': ['mcp', 'settings'],
  'mcp.tools': ['mcp', 'tools'],
  'mcp.connections': ['mcp', 'connections'],
  'mcp.myConnections': ['mcp', 'my-connections'],
  'ai.all': ['ai'],
  'ai.configs': ['ai', 'configs'],
  'ai.providers': ['ai', 'providers'],
  'ai.readiness': ['ai', 'readiness'],
  'ai.prompts': ['ai', 'prompts'],
  'ai.usage.all': ['ai', 'usage'],
  'ai.usage.summary()': ['ai', 'usage', 'summary', {}],
  'ai.usage.summary(sample)': ['ai', 'usage', 'summary', { days: 30 }],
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
  'knowledgeReviewCount.all': ['knowledge-review-count'],
  'chat.all': ['chat'],
  'chat.conversations.all': ['chat', 'conversations'],
  'chat.conversations.list()': ['chat', 'conversations', 'list', {}],
  'chat.conversations.list(sample)': ['chat', 'conversations', 'list', { page: 1 }],
  'chat.conversations.detail()': ['chat', 'conversations', 'detail', undefined],
  'chat.conversations.detail(sample)': ['chat', 'conversations', 'detail', 'conv-1'],
  'chat.conversations.stats()': ['chat', 'conversations', 'stats', undefined],
  'chat.conversations.stats(sample)': ['chat', 'conversations', 'stats', 'conv-1'],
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
  'admin.users.all': ['admin', 'users'],
  'admin.users.list()': ['admin', 'users', 'list', {}],
  'admin.users.list(sample)': ['admin', 'users', 'list', { q: 'ann' }],
  'admin.users.detail()': ['admin', 'users', 'detail', undefined],
  'admin.users.detail(sample)': ['admin', 'users', 'detail', 'usr-1'],
}

const UNIT_GOLDEN = {
  'example-feature:notes.all': ['example-feature:notes'],
  'example-feature:notes.list()': ['example-feature:notes', 'list', undefined],
  'example-feature:notes.list(sample)': ['example-feature:notes', 'list', 2],
  'example-hr:leave-requests.all': ['example-hr:leave-requests'],
  'example-hr:leave-requests.list()': ['example-hr:leave-requests', 'list', undefined],
  'example-hr:leave-requests.list(sample)': ['example-hr:leave-requests', 'list', 2],
  'example-sales:leads.all': ['example-sales:leads'],
  'example-sales:leads.list()': ['example-sales:leads', 'list', undefined],
  'example-sales:leads.list(sample)': ['example-sales:leads', 'list', 2],
}

describe('the query-key golden', () => {
  it('pins every kit family, byte for byte', () => {
    const kit = flattenFamilies(pick(merged, root => !isUnitRoot(root)))
    expect(kit).toStrictEqual(KIT_GOLDEN)
    expect(JSON.stringify(kit)).toBe(JSON.stringify(KIT_GOLDEN))
  })

  it('pins the example plugin’s and both example domains’ families through the merge', () => {
    const units = flattenFamilies(pick(merged, isUnitRoot))
    expect(units).toStrictEqual(UNIT_GOLDEN)
    expect(JSON.stringify(units)).toBe(JSON.stringify(UNIT_GOLDEN))
  })

  it('merges each unit’s own family object, the one its hooks read', () => {
    for (const own of [exampleFeatureQueryKeys, exampleHrQueryKeys, exampleSalesQueryKeys]) {
      for (const [root, family] of Object.entries(own)) expect(merged[root]).toBe(family)
    }
  })

  it('holds exactly the kit’s roots and the installed units’', () => {
    expect(Object.keys(merged)).toEqual([
      'appInfo',
      'auth',
      'oauthConsent',
      'me',
      'tenant',
      'tenants',
      'members',
      'invitations',
      'pendingInvitations',
      'keys',
      'notifications',
      'activity',
      'home',
      'mcp',
      'ai',
      'agents',
      'agentRuns',
      'agentRunAgui',
      'documents',
      'knowledge',
      'knowledgeReviewCount',
      'chat',
      'groups',
      'features',
      'admin',
      'example-feature:notes',
      'example-hr:leave-requests',
      'example-sales:leads',
    ])
  })
})
