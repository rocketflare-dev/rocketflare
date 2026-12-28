/**
 * Every key a query-key object produces, flattened to `path → key array` for a golden comparison.
 * A function is called twice: with no arguments (its defaults) and with the sample arguments listed
 * here for its path, so a key that moves an argument, drops one or renames a segment shows up.
 */

/** The sample arguments for every key function, by its path. A new function needs a line. */
export const SAMPLE_ARGS: Readonly<Record<string, readonly unknown[]>> = {
  'auth.nativeRequest': ['acme://auth'],
  'oauthConsent.detail': ['req-1'],
  'integrations.mcpTools': ['srv-1'],
  'integrations.mcpMyTools': ['conn-1'],
  'integrations.mcpConnections': ['mine'],
  'integrations.deliveries': ['calendar', 20],
  'integrations.delivery': ['del-1'],
  'integrations.outbound': ['shop'],
  'integrations.outboundDeliveries': ['shop', 20],
  'integrations.endpoints': ['calendar'],
  'members.list': [{ page: 2, q: 'ann' }],
  'invitations.list': [{ page: 2 }],
  'invitations.details': ['tok-1'],
  'notifications.list': [{ unread: true }],
  'activity.list': [{ page: 3 }],
  'ai.usage.summary': [{ days: 30 }],
  'ai.feedback.mine': ['message', ['m2', 'm1']],
  'agentRuns.list': [{ status: 'running' }],
  'agentRuns.detail': ['run-1'],
  'agentRuns.row': ['run-1'],
  'agentRuns.stats': [7],
  'agentRuns.timeline': ['run-1'],
  'agentRunAgui.detail': ['run-1'],
  'documents.list': [{ page: 1 }],
  'documents.detail': ['doc-1'],
  'documents.content': ['doc-1', 20000],
  'documents.passages': ['doc-1', { q: 'x' }],
  'documents.card': ['doc-1'],
  'search.names': [{ q: 'acme' }],
  'search.documents': [{ query: 'acme' }],
  'knowledge.review': [{ mine: true }],
  'knowledge.entity': ['example.customer', 'ent-1'],
  'knowledge.mentioned': ['acme'],
  'knowledge.documentFacts': ['doc-1'],
  'knowledge.promoteCandidates': ['ent-1', 'acm'],
  'knowledge.entities': [{ type: 'x' }],
  'knowledge.connections': ['example.customer', 'ent-1'],
  'knowledge.map': [{ q: 'x' }],
  'chat.context': [{ kind: 'sales.lead', ref: {} }],
  'chat.conversations.list': [{ page: 1 }],
  'chat.conversations.detail': ['conv-1'],
  'chat.conversations.stats': ['conv-1'],
  'chat.conversations.approval': ['conv-1', 'ap-1'],
  'groups.list': [{ type: 'team' }],
  'groups.detail': ['grp-1'],
  'admin.accessRequests.list': [{ status: 'pending' }],
  'admin.tenants.list': [{ q: 'acme' }],
  'admin.tenants.detail': ['ten-1'],
  'admin.featureFlags.overrides': ['flag-1'],
  'admin.users.list': [{ q: 'ann' }],
  'admin.users.detail': ['usr-1'],
}

/**
 * `path → key` for every array and every function (`path()` and `path(sample)`) under `node`. A
 * unit's own golden passes the sample arguments for its functions as `samples`.
 */
export function flattenFamilies(
  node: unknown,
  samples: Readonly<Record<string, readonly unknown[]>> = SAMPLE_ARGS
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const walk = (value: unknown, path: string) => {
    if (Array.isArray(value)) {
      out[path] = value
    } else if (typeof value === 'function') {
      const fn = value as (...args: unknown[]) => unknown
      const sample = samples[path]
      if (!sample) throw new Error(`no SAMPLE_ARGS entry for the key function ${path}`)
      out[`${path}()`] = fn()
      out[`${path}(sample)`] = fn(...sample)
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k)
    }
  }
  walk(node, '')
  return out
}
