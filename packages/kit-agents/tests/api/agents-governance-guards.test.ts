/**
 * The guards of the two agent governance routes, pinned at the HTTP layer: the audit export
 * (`GET /api/agents/audit/export`) and the autonomy limits (`PUT|DELETE
 * /api/agents/autonomy-limits/:scope/:key`). Every endpoint × every role (owner, admin, support,
 * member, and a global admin who is a member), the status and error code each answers. Written
 * against the routes BEFORE their checks moved into services, so the move is proved to change
 * nothing a caller can see:
 *
 * - who may export the audit record (admin-level: owner, admin, support, global admin) and who
 *   may set or remove a limit (`manage Group`, the same four), and the 403 a member gets;
 * - the order: a malformed query, param or body is the shared 400 for everyone, before the role;
 *   the role's 403 comes before an unknown target or an absent limit (403 before 404);
 * - another tenant's events and limits are never read, written or removed from this one;
 * - a change writes its `autonomy.changed` audit row and its activity row.
 */

import { activityEvents, auditEvents, autonomyLimits, users } from '@kit-app/db/schema'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  bearerHeader,
  createTestApiKey,
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { and, desc, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { recordAudit } from '../../src/governance/audit'

const db = setupTestDatabase()
const env = createTestEnv()
/** Row-level security off, a mode an app may run: only the query's own tenant filter is left. */
const queryFilterOnly = createTestEnv({ TENANT_SCOPE_MODE: 'off' })

const ROLES = ['owner', 'admin', 'support', 'member', 'globalAdmin'] as const
type Role = (typeof ROLES)[number]

interface Probe {
  method: 'GET' | 'PUT' | 'DELETE'
  path: string
  body?: unknown
}

const get = (path: string): Probe => ({ method: 'GET', path })
const put = (path: string, body: unknown): Probe => ({ method: 'PUT', path, body })
const del = (path: string): Probe => ({ method: 'DELETE', path })

/** `<status>` or `<status> <code>` — what a client can tell apart. */
async function answer(probe: Probe, headers: Record<string, string>, as = env): Promise<string> {
  const res = await request(
    probe.path,
    { method: probe.method, headers },
    { env: as, ...(probe.body !== undefined && { json: probe.body }) }
  )
  const type = res.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) return String(res.status)
  const body = (await res.json()) as { code?: unknown }
  return res.status >= 400 && typeof body.code === 'string'
    ? `${res.status} ${body.code}`
    : String(res.status)
}

type Row = [Probe, string | readonly [string, string, string, string, string]]

const F = '403 forbidden'
const BAD = '400 validation_failed'
/** admin-level (owner, admin, support, global admin) vs member. */
const adminOnly = (ok: string) => [ok, ok, ok, F, ok] as const

const EXPORT = '/api/agents/audit/export'
const LIMITS = '/api/agents/autonomy-limits'
const LONG_KEY = 'k'.repeat(129)

/** Read in order, role by role: the DELETE of `domain/core` follows the PUT that set it. */
const MATRIX: Row[] = [
  // audit export: admin-level; the query schema first.
  [get(EXPORT), adminOnly('200')],
  [get(`${EXPORT}?limit=5&type=autonomy.changed`), adminOnly('200')],
  [get(`${EXPORT}?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z`), BAD],
  [get(`${EXPORT}?runId=not-a-uuid`), BAD],
  [get(`${EXPORT}?type=no.such.type`), BAD],
  [get(`${EXPORT}?limit=0`), BAD],
  // autonomy limits: manage Group; the param and body schemas first.
  [put(`${LIMITS}/domain/core`, { maxAutonomy: 'approve' }), adminOnly('200')],
  [
    put(`${LIMITS}/agent/no-such-agent`, { maxAutonomy: 'suggest' }),
    adminOnly('404 autonomy_target_not_found'),
  ],
  [
    put(`${LIMITS}/domain/no-such-unit`, { maxAutonomy: 'suggest' }),
    adminOnly('404 autonomy_target_not_found'),
  ],
  [put(`${LIMITS}/nowhere/core`, { maxAutonomy: 'approve' }), BAD],
  [put(`${LIMITS}/domain/${LONG_KEY}`, { maxAutonomy: 'approve' }), BAD],
  [put(`${LIMITS}/domain/core`, {}), BAD],
  [put(`${LIMITS}/domain/core`, { maxAutonomy: 'autonomous' }), BAD],
  [put(`${LIMITS}/domain/core`, { maxAutonomy: 'approve', extra: 1 }), BAD],
  [
    del(`${LIMITS}/domain/core`),
    [
      '204',
      '404 autonomy_limit_not_found',
      '404 autonomy_limit_not_found',
      F,
      '404 autonomy_limit_not_found',
    ],
  ],
  [del(`${LIMITS}/agent/no-such-agent`), adminOnly('404 autonomy_limit_not_found')],
  [del(`${LIMITS}/nowhere/core`), BAD],
  [del(`${LIMITS}/domain/${LONG_KEY}`), BAD],
]

let tenantId: string
let otherTenantId: string
const headers = {} as Record<Role, Record<string, string>>
const userIds = {} as Record<Role, string>
let adminKey: Record<string, string>
let memberKey: Record<string, string>
const FOREIGN_MARK = 'foreign-tenant-marker'

async function person(tenant: string, role: Role) {
  const user = await createTestUser(db)
  if (role === 'globalAdmin') {
    await db.update(users).set({ isGlobalAdmin: true }).where(eq(users.id, user.id))
  }
  await linkUserToTenant(db, user.id, tenant, role === 'globalAdmin' ? 'member' : role)
  return { id: user.id, cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant)) }
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  for (const role of ROLES) {
    const p = await person(tenantId, role)
    headers[role] = p.cookie
    userIds[role] = p.id
  }
  adminKey = bearerHeader((await createTestApiKey(db, tenantId, userIds.admin)).key)
  memberKey = bearerHeader((await createTestApiKey(db, tenantId, userIds.member)).key)
  otherTenantId = (await createTestTenant(db)).id
  await recordAudit(db, {
    tenantId: otherTenantId,
    type: 'autonomy.changed',
    domain: 'core',
    actor: null,
    data: { scope: 'domain', key: 'core', from: null, to: 'approve', mark: FOREIGN_MARK },
  })
})

async function exportLines(h: Record<string, string>, query = '', as = env) {
  const res = await request(`${EXPORT}${query}`, { method: 'GET', headers: h }, { env: as })
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toContain('application/x-ndjson')
  expect(res.headers.get('cache-control')).toBe('no-store')
  const text = await res.text()
  return text
    .trim()
    .split('\n')
    .map(l => JSON.parse(l) as Record<string, unknown>)
}

// One test per row, each asking every role: a file's tests run one after another, in order, so a
// row that depends on the one before (the DELETE of `domain/core` after its PUT) still follows it.
describe('the agent governance routes answer each role as they always have', () => {
  for (const [probe, expected] of MATRIX) {
    it(`${probe.method} ${probe.path.slice(0, 80)}`, async () => {
      const seen: string[] = []
      const want: string[] = []
      for (const [i, role] of ROLES.entries()) {
        const exp = typeof expected === 'string' ? expected : expected[i]
        seen.push(`${role} ${await answer(probe, headers[role])}`)
        want.push(`${role} ${exp}`)
      }
      expect(seen).toEqual(want)
    })
  }
})

describe('the agent governance routes', () => {
  it('answer an API key by its role', async () => {
    expect(await answer(get(EXPORT), adminKey)).toBe('200')
    expect(await answer(get(EXPORT), memberKey)).toBe(F)
    expect(await answer(del(`${LIMITS}/agent/no-such-agent`), memberKey)).toBe(F)
    expect(await answer(del(`${LIMITS}/agent/no-such-agent`), adminKey)).toBe(
      '404 autonomy_limit_not_found'
    )
  })

  it("export this tenant's record only, with its trailer", async () => {
    const lines = await exportLines(headers.admin, '?type=autonomy.changed', queryFilterOnly)
    const trailer = lines.at(-1)
    expect(trailer).toEqual({ end: true, count: lines.length - 1 })
    expect(lines.length).toBeGreaterThan(1)
    expect(JSON.stringify(lines)).not.toContain(FOREIGN_MARK)
    expect(JSON.stringify(lines)).not.toContain(otherTenantId)
  })

  it("never read, write or remove another tenant's limit", async () => {
    await db.delete(autonomyLimits).where(eq(autonomyLimits.tenantId, tenantId))
    await db
      .insert(autonomyLimits)
      .values({ tenantId: otherTenantId, scope: 'domain', key: 'core', maxAutonomy: 'suggest' })
      .onConflictDoNothing()
    const foreign = () =>
      db
        .select()
        .from(autonomyLimits)
        .where(and(eq(autonomyLimits.tenantId, otherTenantId), eq(autonomyLimits.key, 'core')))

    expect(await answer(del(`${LIMITS}/domain/core`), headers.admin, queryFilterOnly)).toBe(
      '404 autonomy_limit_not_found'
    )
    expect(await foreign()).toHaveLength(1)

    const res = await request(
      `${LIMITS}/domain/core`,
      { method: 'PUT', headers: headers.owner },
      { env: queryFilterOnly, json: { maxAutonomy: 'approve' } }
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ scope: 'domain', key: 'core', maxAutonomy: 'approve' })
    expect((await foreign())[0]?.maxAutonomy).toBe('suggest')
    // The first limit here replaced nothing: theirs is not its `from`.
    const [audit] = await db
      .select({ data: auditEvents.data })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, 'autonomy.changed')))
      .orderBy(desc(auditEvents.at))
      .limit(1)
    expect(audit?.data).toMatchObject({ key: 'core', from: null, to: 'approve' })
  })

  it('record a change in the audit record and the activity feed', async () => {
    const before = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, 'autonomy.changed')))
    const res = await request(
      `${LIMITS}/domain/core`,
      { method: 'PUT', headers: headers.admin },
      { env, json: { maxAutonomy: 'suggest' } }
    )
    expect(res.status).toBe(200)
    const after = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.type, 'autonomy.changed')))
    expect(after).toHaveLength(before.length + 1)
    const row = after.find(r => !before.some(b => b.id === r.id))
    expect(row).toMatchObject({ actorUserId: userIds.admin, domain: 'core', agentKey: null })
    expect(row?.data).toMatchObject({
      scope: 'domain',
      key: 'core',
      from: 'approve',
      to: 'suggest',
    })

    const removed = await request(
      `${LIMITS}/domain/core`,
      { method: 'DELETE', headers: headers.admin },
      { env }
    )
    expect(removed.status).toBe(204)
    const activity = await db
      .select()
      .from(activityEvents)
      .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.userId, userIds.admin)))
    expect(activity.map(a => a.type)).toEqual(
      expect.arrayContaining(['autonomy_limit.set', 'autonomy_limit.removed'])
    )
  })
})
