/**
 * The kit's query-key factory. Every `useQuery`/`invalidateQueries` uses a key from here — never
 * an inline array — so one invalidation reliably covers a family (`all` is the prefix of everything
 * beneath it). Filters are spread into the key as a plain object (TanStack hashes them stably).
 *
 * Families are deliberately independent (`members` is NOT under `tenant`) so a tenant rename does
 * not refetch the member list; switching tenant clears the whole client instead (useAuth).
 *
 * The kit's families only, imported from nothing of the app's. Each unit's families (`<id>:` roots)
 * and the app's own are merged with these by the app's UI assembly (`createKitUi`, read as
 * `kitUi.queryKeys`), which refuses a root two sources declare; a unit's hooks read its own keys.
 */

/** Cleaned filters as they appear in a key. Callers pass any plain object (interfaces welcome). */
export type Filters = Record<string, string | number | boolean>

const CORE_QUERY_KEYS = {
  /** `/api/health` — version + environment; effectively immutable for the tab's lifetime */
  appInfo: {
    all: ['app-info'] as const,
  },
  /** `/auth/*` — the session is the UI's bootstrap; methods drive the login page */
  auth: {
    all: ['auth'] as const,
    session: ['auth', 'session'] as const,
    methods: ['auth', 'methods'] as const,
    providers: ['auth', 'providers'] as const,
    /** `/auth/native/request` — what the page that signs a person in to a native app shows */
    nativeRequest: (redirectUri: string) => ['auth', 'native-request', redirectUri] as const,
  },
  /** `/oauth/consent/:request` — an AI client's pending consent, read once by the consent page */
  oauthConsent: {
    all: ['oauth-consent'] as const,
    detail: (requestId: string) => ['oauth-consent', requestId] as const,
  },
  /** `/api/me*` — the signed-in person and their per-tenant preferences */
  me: {
    all: ['me'] as const,
    profile: ['me', 'profile'] as const,
    preferences: ['me', 'preferences'] as const,
  },
  /** `/api/tenant*` — the active organisation and its settings */
  tenant: {
    all: ['tenant'] as const,
    current: ['tenant', 'current'] as const,
    settings: ['tenant', 'settings'] as const,
  },
  /** `/api/tenants` — every organisation the user belongs to */
  tenants: {
    all: ['tenants'] as const,
  },
  members: {
    all: ['members'] as const,
    list: (filters: object = {}) => ['members', 'list', filters] as const,
  },
  invitations: {
    all: ['invitations'] as const,
    list: (filters: object = {}) => ['invitations', 'list', filters] as const,
    /** Public `/api/invite/:token` details — keyed by token, never by tenant */
    details: (token: string) => ['invitations', 'details', token] as const,
  },
  /** `/api/invitations/pending` — MY invitations across tenants (banner) */
  pendingInvitations: {
    all: ['pending-invitations'] as const,
  },
  keys: {
    all: ['keys'] as const,
  },
  notifications: {
    all: ['notifications'] as const,
    list: (filters: object = {}) => ['notifications', 'list', filters] as const,
    unreadCount: ['notifications', 'unread-count'] as const,
  },
  activity: {
    all: ['activity'] as const,
    list: (filters: object = {}) => ['activity', 'list', filters] as const,
  },
  /**
   * `/api/home/summary` — Home's work areas in one request. Its own root, invalidated by the
   * events behind each part (`REALTIME_INVALIDATIONS` and `HOME_ENTITY_ROOTS` in
   * `@rocketflare/shared/realtime`).
   */
  home: {
    all: ['home'] as const,
    summary: ['home', 'summary'] as const,
  },
  /** `/api/integrations/*` — the overview (cards, installations, connections) */
  integrations: {
    all: ['integrations'] as const,
    overview: ['integrations', 'overview'] as const,
    /** The remote MCP servers the reader may use (all of them for an admin) */
    mcpServers: ['integrations', 'mcp', 'servers'] as const,
    /** The organisation's rule for remote MCP servers */
    mcpPolicy: ['integrations', 'mcp', 'policy'] as const,
    /** A server's tools with the admin's decisions */
    mcpTools: (serverId: string) => ['integrations', 'mcp', 'tools', serverId] as const,
    /** The tools of the reader's own connection: the admin's choice, their own and what applies */
    mcpMyTools: (connectionId: string) =>
      ['integrations', 'mcp', 'my-tools', connectionId] as const,
    /** The connections to remote MCP servers: `all` for an admin, `mine` for a member */
    /** What one integration received from its vendor, newest first, `size` of them */
    deliveries: (integrationId: string, size: number) =>
      ['integrations', 'webhooks', 'deliveries', integrationId, size] as const,
    /** One delivery's thread: the runs it started */
    delivery: (id: string) => ['integrations', 'webhooks', 'delivery', id] as const,
    /** The addresses one integration's vendor sends to */
    endpoints: (integrationId: string) =>
      ['integrations', 'webhooks', 'endpoints', integrationId] as const,
    /** The outbound webhooks one integration declares, with this organisation's switches */
    outbound: (integrationId: string) =>
      ['integrations', 'outbound', 'list', integrationId] as const,
    /** The send log of one integration, newest first, `size` of them */
    outboundDeliveries: (integrationId: string, size: number) =>
      ['integrations', 'outbound', 'deliveries', integrationId, size] as const,
    mcpConnections: (owner: 'all' | 'mine') =>
      ['integrations', 'mcp', 'connections', owner] as const,
  },
  /** `/api/mcp/*` — the organisation's MCP server settings, its tool list and call log */
  mcp: {
    all: ['mcp'] as const,
    settings: ['mcp', 'settings'] as const,
    tools: ['mcp', 'tools'] as const,
    /** This organisation's connections (admins) */
    connections: ['mcp', 'connections'] as const,
    /** The reader's own connections, across every organisation */
    myConnections: ['mcp', 'my-connections'] as const,
  },
  /** `/api/ai/*` — providers, readiness, prompt registry and usage */
  ai: {
    all: ['ai'] as const,
    configs: ['ai', 'configs'] as const,
    providers: ['ai', 'providers'] as const,
    readiness: ['ai', 'readiness'] as const,
    /** Under `readiness`: invalidating it invalidates this too. */
    chatReadiness: ['ai', 'readiness', 'chat'] as const,
    prompts: ['ai', 'prompts'] as const,
    usage: {
      all: ['ai', 'usage'] as const,
      summary: (filters: object = {}) => ['ai', 'usage', 'summary', filters] as const,
    },
    /** `/api/ai/knowledge`: whether facts are on, what about, and their cost */
    knowledge: ['ai', 'knowledge'] as const,
    /** `/api/budget-overrides` — each unit's and agent's caps, overrides and spend today */
    budgets: ['ai', 'budgets'] as const,
    /** `/api/ai/agent-models` — every prompt key with its assignment + effective model */
    agentModels: ['ai', 'agent-models'] as const,
    /** `/api/feedback/mine` — the caller's own thumbs on a set of answers */
    feedback: {
      all: ['ai', 'feedback'] as const,
      mine: (target = '', ids: readonly string[] = []) =>
        ['ai', 'feedback', 'mine', target, [...ids].sort().join(',')] as const,
    },
  },
  /** `/api/agents` — the registered agent roster (code: changes with a deploy) */
  agents: {
    all: ['agents'] as const,
    list: ['agents', 'list'] as const,
    /** `GET /api/agents/inventory` — every unit's agents and tools, tiers and the trifecta. */
    inventory: ['agents', 'inventory'] as const,
  },
  /**
   * `/api/agents/runs`. The root is `agent-run` ON PURPOSE: the server's progress nudge is
   * `entity.changed { entity: 'agent-run', id }` and `invalidationsFor()` resolves that payload's
   * `entity` to a query-key root, so `WebSocketProvider` refreshes the runs list and the open run
   * with zero hook-side socket code. Its own family (not under `agents`) so a run event never
   * refetches the registry.
   */
  agentRuns: {
    all: ['agent-run'] as const,
    list: (filters: object = {}) => ['agent-run', 'list', filters] as const,
    detail: (id: string) => ['agent-run', 'detail', id] as const,
    /** `GET /runs/:id?events=0` — the bare row, one indexed read, refreshed by the nudge. */
    row: (id: string) => ['agent-run', 'row', id] as const,
    /** `GET /api/agents/stats?days=` — per-agent metrics; a run nudge refreshes them too. */
    stats: (days: number) => ['agent-run', 'stats', days] as const,
    /** `GET /runs/:id/timeline` — the inspector; under `agent-run` so a run nudge refreshes it. */
    timeline: (id: string) => ['agent-run', 'timeline', id] as const,
    /**
     * `GET /interrupts?status=pending&mine=true&pageSize=1` — the "n waiting" SideNav badge.
     * Under `['agent-run']` so BOTH server nudges already cover it: a park writes an `interrupt`
     * event row (`entity: 'agent-run'`) and an answer additionally nudges `agent-interrupt`.
     * **Never polled** — a badge that polls is a request every few seconds on every page.
     */
    awaiting: ['agent-run', 'awaiting'] as const,
  },
  /**
   * The run's AG-UI timeline — **its own root on purpose, and it must stay out of
   * `REALTIME_INVALIDATIONS`.** The convention is that an `entity.changed` entity string IS
   * a query-key root, and the runtime nudges `entity: 'agent-run'` on EVERY durable row it writes.
   * Park this list under `['agent-run']` and each of those nudges throws away the list the stream
   * just built and re-fetches the whole run — turning the stream into a more expensive poll.
   */
  agentRunAgui: {
    all: ['agent-run-agui'] as const,
    detail: (id: string) => ['agent-run-agui', id] as const,
  },
  /** `/api/ai/documents` — the tenant knowledge base and its search */
  documents: {
    all: ['documents'] as const,
    list: (filters: object = {}) => ['documents', 'list', filters] as const,
    detail: (id: string) => ['documents', 'detail', id] as const,
    /** One window of the text — keyed by offset so paging keeps each window cached. */
    content: (id: string, offset: number) => ['documents', 'content', id, offset] as const,
    passages: (id: string, filters: object = {}) => ['documents', 'passages', id, filters] as const,
    card: (id: string) => ['documents', 'card', id] as const,
    /** The Search page's filter values — what the reader can see, so the family invalidates it. */
    facets: ['documents', 'facets'] as const,
  },
  /**
   * The search box and page: `GET /api/search`, and `POST /api/ai/documents/search` as a read. Its own
   * root: under `documents`, every document indexed would search again.
   */
  search: {
    all: ['search'] as const,
    names: (query: object = {}) => ['search', 'names', query] as const,
    documents: (request: object = {}) => ['search', 'documents', request] as const,
  },
  /**
   * `/api/knowledge/*` — knowledge facts: the review list, entity pages and the browse
   * views (the nav badge's count is `knowledgeReviewCount`, below). ONE root on purpose: every review action and every
   * extraction run nudges `entity.changed { entity: 'knowledge' }`, and `access.changed` names it
   * too (a fact is read through its document), so all of it refreshes with no socket code here.
   */
  knowledge: {
    all: ['knowledge'] as const,
    review: (filters: object = {}) => ['knowledge', 'review', filters] as const,
    entity: (type: string, id: string) => ['knowledge', 'entity', type, id] as const,
    /** The facts about the entities a search query names (`GET /mentioned?q=`). */
    mentioned: (q: string) => ['knowledge', 'mentioned', q] as const,
    /** The facts read from one document (`GET /documents/:id/facts`). */
    documentFacts: (documentId: string) => ['knowledge', 'document-facts', documentId] as const,
    /** The Promote picker's rows for one staging entity (`GET /entities/:id/promote-candidates`). */
    promoteCandidates: (entityId: string, q: string) =>
      ['knowledge', 'promote-candidates', entityId, q] as const,
    /** The Facts view's entity list (`GET /entities`). */
    entities: (filters: object = {}) => ['knowledge', 'entities', filters] as const,
    /** What an entity names and is named by (`GET /entities/:type/:id/connections`). */
    connections: (type: string, id: string) => ['knowledge', 'connections', type, id] as const,
    /** The Facts view's kinds and what links them (`GET /map`). */
    map: (filters: object = {}) => ['knowledge', 'map', filters] as const,
  },
  /**
   * The "for me" count on the Knowledge nav item (`GET /api/knowledge/review?mine=true&pageSize=1`
   * → `pagination.total`). Its OWN root on purpose: every member has the badge mounted, so under
   * `['knowledge']` the tenant-wide nudge would refetch it for every member on every settle. The
   * server nudges `entity.changed { entity: 'knowledge-review-count' }` to the reviewers whose
   * items moved only (`packages/kit-ai/src/knowledge/facts/internal/notify.ts`). Never polled.
   */
  knowledgeReviewCount: {
    all: ['knowledge-review-count'] as const,
  },
  /** `/api/chat/*` — MY conversations (the route filters by user) and their messages */
  chat: {
    all: ['chat'] as const,
    /** What a chat on a page is about, and the caller's thread on it. */
    context: (context: object) => ['chat', 'context', context] as const,
    conversations: {
      all: ['chat', 'conversations'] as const,
      list: (filters: object = {}) => ['chat', 'conversations', 'list', filters] as const,
      detail: (id: string) => ['chat', 'conversations', 'detail', id] as const,
      /** The inspector's derived view of one thread (admin+); same family, so a turn refreshes it. */
      stats: (id: string) => ['chat', 'conversations', 'stats', id] as const,
      /** One tool call a turn asked the reader to approve (its card). */
      approval: (id: string, approvalId: string) =>
        ['chat', 'conversations', 'approval', id, approvalId] as const,
    },
  },
  /**
   * `/api/groups`. The root is `groups` because the server nudges
   * `entity.changed { entity: 'groups' }` from every group mutation, and `access.changed` names it
   * too — so the admin UI and a person's own group list both refresh with no socket code here.
   */
  groups: {
    all: ['groups'] as const,
    types: ['groups', 'types'] as const,
    list: (filters: object = {}) => ['groups', 'list', filters] as const,
    detail: (id: string) => ['groups', 'detail', id] as const,
    mine: ['groups', 'mine'] as const,
    /**
     * `/api/domain-grants` — which groups hold which role in each unit. Under `groups` because a
     * grant names a group: deleting or renaming one refreshes the grants with the same invalidation.
     */
    domainGrants: ['groups', 'domain-grants'] as const,
  },
  /**
   * `/api/features`. The root is `features` because the server's `features.changed` nudge
   * names it alongside `auth` — flags ride the session, so both have to be re-fetched when one moves.
   */
  features: {
    all: ['features'] as const,
  },
  /** `/api/admin/*` — cross-tenant; one `admin.all` invalidation after any admin mutation */
  admin: {
    all: ['admin'] as const,
    accessRequests: {
      all: ['admin', 'access-requests'] as const,
      list: (filters: object = {}) => ['admin', 'access-requests', 'list', filters] as const,
    },
    tenants: {
      all: ['admin', 'tenants'] as const,
      list: (filters: object = {}) => ['admin', 'tenants', 'list', filters] as const,
      detail: (id: string) => ['admin', 'tenants', 'detail', id] as const,
    },
    featureFlags: {
      all: ['admin', 'feature-flags'] as const,
      overrides: (key: string) => ['admin', 'feature-flags', 'overrides', key] as const,
    },
    integrations: ['admin', 'integrations'] as const,
    users: {
      all: ['admin', 'users'] as const,
      list: (filters: object = {}) => ['admin', 'users', 'list', filters] as const,
      detail: (id: string) => ['admin', 'users', 'detail', id] as const,
    },
  },
} as const

/** The kit's families: a plain object, read-only. */
export const queryKeys = Object.freeze(CORE_QUERY_KEYS)

/** The kit's families, as a type: what every app's `kitUi.queryKeys` holds at least. */
export type KitQueryKeys = typeof queryKeys

/** Drop undefined/empty filters so `{ q: '' }` and `{}` share one cache entry. */
export function cleanFilters(filters: object): Filters {
  const out: Filters = {}
  for (const [k, v] of Object.entries(filters)) {
    if (v === undefined || v === null || v === '') continue
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v
  }
  return out
}

/** `?page=2&q=acme` from the same cleaned filters the key uses. */
export function toSearchParams(filters: object): string {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(cleanFilters(filters))) params.set(k, String(v))
  const s = params.toString()
  return s ? `?${s}` : ''
}
