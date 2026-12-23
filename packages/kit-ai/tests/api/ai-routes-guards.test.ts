/**
 * The guards of the AI, budget and MCP routes, pinned at the HTTP layer as one matrix: every
 * endpoint × every role (owner, admin, support, member, and a global admin who is a member), the
 * status and error code each answers. Written against the routes BEFORE their checks moved into
 * services, so the move is proved to change nothing a caller can see:
 *
 * - the role each endpoint admits, and the 403 everyone else gets;
 * - the order: an ability refusal comes before an unknown key or id (403 before 404), and a
 *   malformed body or param before both (the shared 400);
 * - a malformed path id is a 404, never a database error;
 * - another tenant's id answers exactly as an absent one;
 * - a surface that ships dark (`knowledge-facts` for the tenant, `mcp` for the deployment) is the
 *   404 `feature_disabled` for every role, before any ability check.
 *
 * Probe ids are absent (a fresh UUID, an unknown key), so a write that is admitted answers its
 * not-found and changes nothing; the few writes that do succeed are idempotent per role.
 */

import { aiConfigs, users } from '@kit-app/db/schema'
import { contracts } from '@kit-app/shared/contracts'
import { runsAheadOfRolloutIn } from '@rocketflare/kit-contracts/registry/roles'
import { setTenantOverride } from '@rocketflare/kit-core/features/internal/features'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { conversations } from '../../src/schema'

const db = setupTestDatabase()
const env = mcpTestEnv()

const ROLES = ['owner', 'admin', 'support', 'member', 'globalAdmin'] as const
type Role = (typeof ROLES)[number]

const ABSENT = '00000000-0000-4000-8000-000000000001'
const BAD = 'not-a-uuid'

interface Probe {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  body?: unknown
}

const get = (path: string): Probe => ({ method: 'GET', path })
const post = (path: string, body: unknown = {}): Probe => ({ method: 'POST', path, body })
const put = (path: string, body: unknown): Probe => ({ method: 'PUT', path, body })
const del = (path: string): Probe => ({ method: 'DELETE', path })

/** `<status>` or `<status> <code>` — what a client can tell apart. */
async function answer(probe: Probe, cookie: Record<string, string>, e = env): Promise<string> {
  const res = await request(
    probe.path,
    { method: probe.method, headers: cookie },
    { env: e, ...(probe.body !== undefined && { json: probe.body }) }
  )
  const type = res.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) return String(res.status)
  const body = (await res.json()) as { code?: unknown }
  return res.status >= 400 && typeof body.code === 'string'
    ? `${res.status} ${body.code}`
    : String(res.status)
}

/** One expected answer for every role, or one per role in `ROLES` order. */
type Row = [Probe, string | readonly [string, string, string, string, string]]

const F = '403 forbidden'
const NF = '404 not_found'

/** admin-level (owner, admin, support, global admin) vs member. */
const adminOnly = (ok: string, member = F) => [ok, ok, ok, member, ok] as const
/** owner and admin only: `McpSettings` is not a support role's. */
const orgAdminOnly = (ok: string) => [ok, ok, F, F, ok] as const

const MATRIX: Row[] = [
  // ai-agent-models: read AiConfig (every member), manage AiConfig (admin-level) to write.
  [get('/api/ai/agent-models'), '200'],
  [put('/api/ai/agent-models/chat', { model: 'probe-model' }), adminOnly('200')],
  [put('/api/ai/agent-models/no-such-prompt', { model: 'x' }), adminOnly('404 prompt_not_found')],
  [put('/api/ai/agent-models/chat', {}), '400 validation_failed'],
  [put('/api/ai/agent-models/chat', { aiConfigId: ABSENT }), adminOnly('404 ai_config_not_found')],
  [del('/api/ai/agent-models/chat'), adminOnly('204')],
  [del('/api/ai/agent-models/no-such-prompt'), adminOnly('404 prompt_not_found')],
  // ai-prompts: read Prompt (every member), manage Prompt to write.
  [get('/api/ai/prompts'), '200'],
  [get('/api/ai/prompts/chat'), '200'],
  [get('/api/ai/prompts/no-such-prompt'), '404 prompt_not_found'],
  [put('/api/ai/prompts/chat', { text: 'Probe prompt.' }), adminOnly('200')],
  [put('/api/ai/prompts/no-such-prompt', { text: 'x' }), adminOnly('404 prompt_not_found')],
  [
    put('/api/ai/prompts/chat', { text: 'x', visibility: 'groups' }),
    adminOnly('400 invalid_visibility'),
  ],
  [del('/api/ai/prompts/chat'), adminOnly('200')],
  [del('/api/ai/prompts/no-such-prompt'), adminOnly('404 prompt_not_found')],
  // ai-usage: manage AiConfig; the range check after the ability.
  [get('/api/ai/usage/summary'), adminOnly('200')],
  [
    get('/api/ai/usage/summary?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z'),
    adminOnly('400 invalid_range'),
  ],
  // budget-overrides: manage AiConfig; the param schema first.
  [get('/api/budget-overrides'), adminOnly('200')],
  [
    put('/api/budget-overrides/agent/no-such-agent', { dailyCostUsd: 1 }),
    adminOnly('404 budget_target_not_found'),
  ],
  [put('/api/budget-overrides/nowhere/x', { dailyCostUsd: 1 }), '400 validation_failed'],
  [del('/api/budget-overrides/agent/no-such-agent'), adminOnly('404 budget_override_not_found')],
  // evals: read Feedback (admin-level).
  [get(`/api/evals/export?messageId=${ABSENT}`), adminOnly('404 message_not_found')],
  // feedback: create Feedback (every member) for one's own votes, read Feedback for the queue.
  [
    post('/api/feedback', { target: 'message', targetId: ABSENT, rating: 1 }),
    '404 message_not_found',
  ],
  [del(`/api/feedback/message/${ABSENT}`), '204'],
  [del(`/api/feedback/message/${BAD}`), '400 validation_failed'],
  [get(`/api/feedback/mine?target=message&targetIds=${ABSENT}`), '200'],
  [get('/api/feedback'), adminOnly('200')],
  // traces: read Trace (admin-level).
  [get('/api/traces'), adminOnly('200')],
  [get(`/api/traces/${ABSENT}`), adminOnly('404 trace_not_found')],
  // chat: own conversations only; stats and compact are manage AiConfig on top.
  [get('/api/chat/conversations'), '200'],
  // The test env answers through the platform's Workers AI, so a create succeeds for everyone.
  [post('/api/chat/conversations', {}), '201'],
  [get(`/api/chat/conversations/${ABSENT}`), NF],
  [get(`/api/chat/conversations/${BAD}`), NF],
  [get(`/api/chat/conversations/${ABSENT}/stats`), adminOnly(NF)],
  [get(`/api/chat/conversations/${BAD}/stats`), adminOnly(NF)],
  [post(`/api/chat/conversations/${ABSENT}/compact`), adminOnly(NF)],
  [del(`/api/chat/conversations/${ABSENT}`), NF],
  [del(`/api/chat/conversations/${BAD}`), NF],
  [post(`/api/chat/conversations/${ABSENT}/messages`, { content: 'hi' }), NF],
  [post(`/api/chat/conversations/${ABSENT}/messages`, {}), '400 validation_failed'],
  // knowledge (flag on): read KnowledgeFact, update KnowledgeFact to act — every member.
  [get('/api/knowledge/review'), '200'],
  [post(`/api/knowledge/facts/${ABSENT}/review`, { action: 'confirm' }), NF],
  [post(`/api/knowledge/facts/${BAD}/review`, { action: 'confirm' }), NF],
  [get('/api/knowledge/mentioned?q=probe'), '200'],
  [get(`/api/knowledge/documents/${ABSENT}/facts`), NF],
  [get(`/api/knowledge/documents/${BAD}/facts`), NF],
  [get('/api/knowledge/entities'), '200'],
  [get(`/api/knowledge/entities/${ABSENT}/promote-candidates`), NF],
  [get(`/api/knowledge/entities/${BAD}/promote-candidates`), NF],
  [get(`/api/knowledge/entities/crm.person/${ABSENT}`), NF],
  [post(`/api/knowledge/entities/${ABSENT}/merge`, { into: { kind: 'staging', id: ABSENT } }), NF],
  [post(`/api/knowledge/entities/${ABSENT}/promote`, { id: 'x' }), NF],
  [post(`/api/knowledge/entities/${ABSENT}/keep-separate`), NF],
  [post(`/api/knowledge/entities/${BAD}/keep-separate`), NF],
  // mcp-settings (deployment ships mcp): manage McpSettings — owners and admins, not support.
  [get('/api/mcp/settings'), orgAdminOnly('200')],
  [put('/api/mcp/settings', { exposure: 'read_only' }), orgAdminOnly('200')],
  [get('/api/mcp/tools'), orgAdminOnly('200')],
  [get('/api/mcp/calls'), orgAdminOnly('200')],
  [get('/api/mcp/connections'), orgAdminOnly('200')],
  [del(`/api/mcp/connections/${ABSENT}`), orgAdminOnly(NF)],
  [del(`/api/mcp/connections/${BAD}`), orgAdminOnly(NF)],
  [post('/api/mcp/connections/revoke-all'), orgAdminOnly('200')],
  // mcp-connections: a person's own, every role.
  [get('/api/mcp-connections'), '200'],
  [del(`/api/mcp-connections/${ABSENT}`), NF],
  [del(`/api/mcp-connections/${BAD}`), NF],
]

const DARK: Probe[] = [
  get('/api/knowledge/review'),
  post(`/api/knowledge/facts/${ABSENT}/review`, { action: 'confirm' }),
  get('/api/knowledge/entities'),
  post(`/api/knowledge/entities/${BAD}/keep-separate`),
]

const DARK_MCP: Probe[] = [
  get('/api/mcp/settings'),
  put('/api/mcp/settings', { enabled: true }),
  get('/api/mcp/tools'),
  get('/api/mcp/calls'),
  post('/api/mcp/connections/revoke-all'),
  get('/api/mcp-connections'),
  del(`/api/mcp-connections/${ABSENT}`),
]

let tenantId: string
const cookies = {} as Record<Role, Record<string, string>>
let darkCookies: Record<string, string>[] = []
/** The dark tenant's people whose role the app runs ahead of rollout: none in the kit. */
let aheadCookies: Record<string, string>[] = []
/** An owner of another tenant, and that tenant's rows. */
let foreignConversationId: string
let foreignChatConfigId: string

async function person(tenant: string, role: Role): Promise<Record<string, string>> {
  const user = await createTestUser(db)
  if (role === 'globalAdmin') {
    await db.update(users).set({ isGlobalAdmin: true }).where(eq(users.id, user.id))
  }
  await linkUserToTenant(db, user.id, tenant, role === 'globalAdmin' ? 'member' : role)
  return sessionCookieHeader(await createTestSession(db, user.id, tenant))
}

beforeAll(async () => {
  const tenant = await createTestTenant(db)
  tenantId = tenant.id
  for (const role of ROLES) cookies[role] = await person(tenantId, role)
  const owner = await createTestUser(db)
  await linkUserToTenant(db, owner.id, tenantId, 'owner')
  await setTenantOverride(db, contracts, 'knowledge-facts', tenantId, true, owner.id)

  // A tenant with the knowledge flag off: every role gets the dark 404, but a role the app runs
  // ahead of rollout (`aheadOfRollout` on its role contracts; none in the kit), which sees the
  // flag on and is asked apart.
  const dark = await createTestTenant(db)
  darkCookies = []
  aheadCookies = []
  for (const role of ROLES) {
    const tenantRole = role === 'globalAdmin' ? 'member' : role
    const cookie = await person(dark.id, role)
    if (runsAheadOfRolloutIn(contracts.roles, tenantRole)) aheadCookies.push(cookie)
    else darkCookies.push(cookie)
  }

  // Another tenant's conversation and chat config, read by ids from this one.
  const other = await createTestTenant(db)
  const otherOwner = await createTestUser(db)
  await linkUserToTenant(db, otherOwner.id, other.id, 'owner')
  const [conversation] = await db
    .insert(conversations)
    .values({
      tenantId: other.id,
      userId: otherOwner.id,
      title: 'Foreign',
      provider: 'openai',
      model: 'm',
      domain: 'core',
      visibility: 'tenant',
    })
    .returning()
  foreignConversationId = conversation?.id ?? ''
  const [config] = await db
    .insert(aiConfigs)
    .values({
      tenantId: other.id,
      scope: 'chat',
      provider: 'openai_compatible',
      label: 'Foreign',
      baseUrl: 'http://127.0.0.1:1/v1',
      model: 'm',
      isDefault: true,
    })
    .returning()
  foreignChatConfigId = config?.id ?? ''
})

describe('the AI, budget and MCP routes', () => {
  // One test per probe: the whole matrix in one test ran close to the limit on a loaded machine.
  for (const [n, [probe, expected]] of MATRIX.entries()) {
    it(`answer each role as they always have: #${n + 1} ${probe.method} ${probe.path}`, async () => {
      const seen: string[] = []
      const want: string[] = []
      for (const [i, role] of ROLES.entries()) {
        const exp = typeof expected === 'string' ? expected : expected[i]
        seen.push(`[${role}] ${await answer(probe, cookies[role])}`)
        want.push(`[${role}] ${exp}`)
      }
      expect(seen).toEqual(want)
    })
  }

  it('answer a malformed id with the 403 first where the role may not act at all', async () => {
    // A member cannot `manage AiConfig`: the ability is refused before the id is read.
    for (const probe of [
      get(`/api/chat/conversations/${BAD}/stats`),
      post(`/api/chat/conversations/${BAD}/compact`),
    ]) {
      expect(await answer(probe, cookies.member)).toBe(F)
      expect(await answer(probe, cookies.admin)).toBe(NF)
    }
    // Support may not `manage McpSettings`, whatever the id.
    expect(await answer(del(`/api/mcp/connections/${BAD}`), cookies.support)).toBe(F)
  })

  it("answer another tenant's id exactly as an absent one", async () => {
    // Every probe is refused and changes nothing, so they are asked together.
    const foreign = [
      get(`/api/chat/conversations/${foreignConversationId}`),
      del(`/api/chat/conversations/${foreignConversationId}`),
      post(`/api/chat/conversations/${foreignConversationId}/messages`, { content: 'hi' }),
    ]
    const seen = await Promise.all(
      ROLES.flatMap(role =>
        foreign.map(
          async probe =>
            `[${role}] ${probe.method} ${probe.path} ${await answer(probe, cookies[role])}`
        )
      )
    )
    expect(seen).toEqual(
      ROLES.flatMap(role => foreign.map(probe => `[${role}] ${probe.method} ${probe.path} ${NF}`))
    )
    expect(
      await answer(
        put('/api/ai/agent-models/chat', { aiConfigId: foreignChatConfigId }),
        cookies.admin
      )
    ).toBe('404 ai_config_not_found')
    expect(
      await answer(get(`/api/chat/conversations/${foreignConversationId}/stats`), cookies.admin)
    ).toBe(NF)
  })

  it('are dark, for every role and before any ability, where the feature is off', async () => {
    // Every probe is refused before it reads anything, so they are asked together.
    const off = createTestEnv({ FEATURES_DISABLED: 'mcp' } as never)
    const asks = [
      ...darkCookies.flatMap((cookie, i) =>
        DARK.map(probe => ({ who: `dark #${i + 1}`, probe, cookie, env }))
      ),
      ...ROLES.flatMap(role =>
        DARK_MCP.map(probe => ({ who: role, probe, cookie: cookies[role], env: off }))
      ),
    ]
    const label = (a: (typeof asks)[number]) => `[${a.who}] ${a.probe.method} ${a.probe.path}`
    const seen = await Promise.all(
      asks.map(async a => `${label(a)} ${await answer(a.probe, a.cookie, a.env)}`)
    )
    expect(seen).toEqual(asks.map(a => `${label(a)} 404 feature_disabled`))
    // Someone the app runs ahead of rollout is let past the flag (whatever the route then answers).
    const ahead = await Promise.all(
      aheadCookies.flatMap(cookie => DARK.map(probe => answer(probe, cookie, env)))
    )
    expect(ahead.filter(a => a === '404 feature_disabled')).toEqual([])
  })
})
