// @vitest-fixture-agents
/**
 * Pins (`packages/kit-testkit/src/internal/pins.ts`): what every role and principal is answered TODAY by the reads and
 * refusals that decide by role — the activity feed and the audit export, Home's admin parts and
 * team counts, the documents, runs, asks and prompts each one lists (exact rows), which runs it may
 * open, the roster, the session's permissions and open units, the tenant's settings writes and the
 * feedback a rater may give on a run. One organisation, one person per role:
 *
 * - `owner`, `admin`; `m1` (a member whose group holds `member` of the fixture unit), `m2` (whose
 *   group holds `admin` of it: a unit admin), `m3` (a member with no group);
 * - `support` (a global admin visiting with the support role), `gaMember` (a global admin who is
 *   also a member), `gaNone` (a global admin with no membership);
 * - API keys of the owner, the admin and `m1`.
 *
 * The fixture unit is restricted to groups. Another organisation's run and document are never
 * anyone's here. Recorded on the base before any rule moved; every case is its own test.
 *
 * Only the KIT's part is pinned, so an app or a plugin adding or removing a unit changes no answer
 * here: a session's open units are the fixture's own, its permissions the rules on core subjects,
 * and the prompts the fixture's and the kit's by name, with every other prompt checked as listed.
 */

import path from 'node:path'
import { requestInterrupt } from '@rocketflare/kit-agents/interrupts/internal/interrupts'
import { promptKeys } from '@rocketflare/kit-ai/prompts/internal/registry'
import { documentGroups, documents } from '@rocketflare/kit-ai/schema'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import type { SessionResponse } from '@rocketflare/kit-contracts/identity/auth'
import { CORE_SUBJECTS } from '@rocketflare/kit-contracts/registry/permissions'
import { BUILT_IN_ROLE_KEYS } from '@rocketflare/kit-contracts/registry/roles'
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
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { pinFile } from '@rocketflare/kit-testkit/internal/pins'
import { afterAll, beforeAll, describe, it } from 'vitest'
import {
  agentRuns,
  domainGrants,
  domainSettings,
  groupMembers,
  groups,
  groupTypes,
  promptOverrides,
} from '@/db/schema'
import { kit } from '@/kit'
import { abilityFromPackedRules } from '../../src/permissions/internal/abilities'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const env = createTestEnv()
const pins = pinFile(path.join(import.meta.dirname, '__pins__'), 'role-rules-reads')
afterAll(() => pins.save())

const SESSION_ACCOUNTS = ['owner', 'admin', 'm1', 'm2', 'm3', 'support', 'gaMember', 'gaNone']
const KEY_ACCOUNTS = ['keyOwner', 'keyAdmin', 'keyM1']
const ACCOUNTS = [...SESSION_ACCOUNTS, ...KEY_ACCOUNTS] as const
type Account = (typeof ACCOUNTS)[number]

const headers = {} as Record<Account, Record<string, string>>
/** Every id, email, name and slug this file made → a stable label, so a pin reads the same twice. */
const labels = new Map<string, string>()
const runIds: Record<string, string> = {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/** A body with every id, clock and per-run name replaced by its label. */
function norm(value: unknown): unknown {
  if (typeof value === 'string') {
    const known = labels.get(value)
    if (known) return known
    if (UUID.test(value)) return 'uuid'
    if (DATE.test(value)) return 'date'
    let out = value
    for (const [raw, label] of labels)
      if (raw.length > 8 && out.includes(raw)) out = out.split(raw).join(label)
    return out
  }
  if (Array.isArray(value)) return value.map(norm)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, norm(v)]))
  }
  return value
}

const get = (who: Account, path: string) => request(path, { headers: headers[who] }, { env })
const send = (who: Account, method: string, path: string, body: unknown) =>
  request(path, { method, headers: headers[who] }, { env, json: body })

async function bodyOf(res: Response): Promise<unknown> {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    return text.slice(0, 80)
  }
}

/** `{ status, items }` of a list: its row labels, sorted (and `extra` per row when asked). */
async function listOf(res: Response, extra?: (row: Record<string, unknown>) => unknown) {
  const body = (await bodyOf(res)) as { items?: Record<string, unknown>[] }
  if (res.status !== 200 || !body.items) return { status: res.status, body: norm(body) }
  const items = body.items
    .map(row => {
      const id = norm(row.id ?? row.key ?? row.userId)
      return extra ? { row: id, ...(extra(row) as object) } : id
    })
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  return { status: res.status, items }
}

/** The units this file's answers are about: the fixture's. Any other unit is the app's or a plugin's. */
const OWN_UNITS: ReadonlySet<string> = new Set(['fixture'])
const CORE: ReadonlySet<string> = new Set(CORE_SUBJECTS)

/** Home's per-role counts for the kit's roles: a role the app adds is counted by the app's tests. */
const kitRoleCounts = (roles: unknown) =>
  Object.fromEntries(
    Object.entries(roles as Record<string, number>).filter(([r]) =>
      (BUILT_IN_ROLE_KEYS as readonly string[]).includes(r)
    )
  )

/**
 * A session's permissions on the kit's core subjects as sorted `action subject [when …] [fields …]`
 * lines. A rule on a unit's own subject (an example domain's, a plugin's) is not the kit's and is
 * left out, so the pin holds in an app that adds or removes units.
 */
function canonicalRules(packed: SessionResponse['permissions']) {
  return abilityFromPackedRules(packed)
    .rules.map(r => ({ r, subjects: [r.subject].flat().filter(s => CORE.has(String(s))) }))
    .filter(({ subjects }) => subjects.length > 0)
    .map(({ r, subjects }) =>
      [
        r.inverted ? 'cannot' : 'can',
        [r.action].flat().sort().join('+'),
        subjects.sort().join('+'),
        r.conditions ? `when ${JSON.stringify(norm(r.conditions))}` : '',
        r.fields ? `fields ${[r.fields].flat().sort().join(',')}` : '',
      ]
        .filter(Boolean)
        .join(' ')
    )
    .sort()
}

beforeAll(async () => {
  const tenant = await createTestTenant(db)
  const other = await createTestTenant(db)
  const tenantId = tenant.id
  labels.set(tenantId, 'T')
  labels.set(tenant.slug, 'T-slug')
  labels.set(tenant.name, 'T-name')
  labels.set(other.id, 'U')

  const people: Record<string, { id: string }> = {}
  const roles = {
    owner: 'owner',
    admin: 'admin',
    m1: 'member',
    m2: 'member',
    m3: 'member',
    support: 'support',
    gaMember: 'member',
    gaNone: null,
  } as const
  for (const [who, role] of Object.entries(roles)) {
    const ga = who === 'support' || who.startsWith('ga')
    const user = await createTestUser(db, { isGlobalAdmin: ga })
    people[who] = user
    labels.set(user.id, who)
    labels.set(user.email, `${who}@`)
    labels.set(user.name, `${who}-name`)
    if (role) await linkUserToTenant(db, user.id, tenantId, role)
    headers[who as Account] = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
  }
  const keyOf = async (who: string) =>
    bearerHeader((await createTestApiKey(db, tenantId, people[who]?.id ?? '')).key)
  headers.keyOwner = await keyOf('owner')
  headers.keyAdmin = await keyOf('admin')
  headers.keyM1 = await keyOf('m1')
  const id = (who: string) => people[who]?.id ?? ''

  // Groups: gA (m1) holds `member` of the fixture unit, gB (m2) `admin`; the unit is groups-only.
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Department' }).returning()
  const groupFor = async (name: string, userId: string, role: 'member' | 'admin') => {
    const [g] = await db
      .insert(groups)
      .values({ tenantId, groupTypeId: type?.id ?? '', name })
      .returning()
    const groupId = g?.id ?? ''
    labels.set(groupId, name)
    await db.insert(groupMembers).values({ tenantId, groupId, userId })
    await db.insert(domainGrants).values({ tenantId, domain: 'fixture', groupId, role })
    return groupId
  }
  const gA = await groupFor('gA', id('m1'), 'member')
  await groupFor('gB', id('m2'), 'admin')
  await db.insert(domainSettings).values({ tenantId, domain: 'fixture', access: 'groups' })

  const doc = async (
    label: string,
    ownerUserId: string | null,
    groupIds?: string[],
    t = tenantId
  ) => {
    const [d] = await db
      .insert(documents)
      .values({
        tenantId: t,
        title: label,
        contentType: 'text/plain',
        content: label,
        status: 'indexed',
        ownerUserId,
        visibility: groupIds ? 'groups' : 'tenant',
      })
      .returning()
    labels.set(d?.id ?? '', label)
    for (const groupId of groupIds ?? []) {
      await db.insert(documentGroups).values({ tenantId: t, documentId: d?.id ?? '', groupId })
    }
  }
  await doc('dTenant', id('owner'))
  await doc('dGroupA', id('m1'), [gA])
  await doc('dPrivateOwner', id('owner'), [])
  await doc('dPrivateM3', id('m3'), [])
  await doc('dTenantM3', id('m3'))
  await doc('dOther', null, undefined, other.id)

  const run = async (
    label: string,
    requestedByUserId: string | null,
    extra: { domain?: string; visibility?: 'tenant' | 'groups'; tenantId?: string } = {}
  ) => {
    const [r] = await db
      .insert(agentRuns)
      .values({
        tenantId: extra.tenantId ?? tenantId,
        agentKey: FIXTURE_AGENT,
        status: 'awaiting_input',
        input: { text: label },
        requestedByUserId,
        domain: extra.domain ?? 'fixture',
        visibility: extra.visibility ?? 'tenant',
      })
      .returning()
    const runId = r?.id ?? ''
    labels.set(runId, label)
    runIds[label] = runId
    return runId
  }
  const ask = async (label: string, runId: string, spec: AgentInterruptSpec, t = tenantId) => {
    const row = await requestInterrupt(db, { tenantId: t, runId, key: label, spec })
    labels.set(row.id, label)
  }
  const approval: AgentInterruptSpec = { kind: 'approval', message: 'Go?' }
  await ask('askOwner-assignedM3', await run('rOwner', id('owner')), {
    ...approval,
    assignees: { userIds: [id('m3')], groupIds: [] },
  })
  await ask('askM1', await run('rM1', id('m1')), approval)
  await ask('askM1groups', await run('rM1groups', id('m1'), { visibility: 'groups' }), approval)
  await ask('askM2', await run('rM2', id('m2')), approval)
  await ask('askM3', await run('rM3', id('m3')), approval)
  await ask('askSystem', await run('rSystem', null), approval)
  await run('rM3core', id('m3'), { domain: 'core' })
  await db.insert(promptOverrides).values({
    tenantId,
    key: FIXTURE_AGENT_B,
    text: 'restricted',
    domain: 'fixture',
    visibility: 'groups',
  })
  await run('rGaMember', id('gaMember'))
  await ask('askOther', await run('rOther', null, { tenantId: other.id }), approval, other.id)
})

/** One test per account per probe. */
function probe(name: string, observe: (who: Account) => Promise<unknown>, who = ACCOUNTS) {
  describe(name, () => {
    for (const account of who) {
      it(account, async () => pins.check(`${name} · ${account}`, await observe(account)))
    }
  })
}

probe('GET /auth/session', async who => {
  const res = await get(who, '/auth/session')
  if (res.status !== 200) return { status: res.status }
  const s = (await res.json()) as SessionResponse
  return {
    status: 200,
    tenant: norm(s.tenant?.id ?? null),
    role: s.tenant?.role ?? null,
    domains: (s.domains ?? []).filter(d => OWN_UNITS.has(d)).sort(),
    permissions: canonicalRules(s.permissions),
  }
})

probe('GET /api/activity', async who => ({ status: (await get(who, '/api/activity')).status }))
probe('GET /api/agents/audit/export', async who => ({
  status: (await get(who, '/api/agents/audit/export')).status,
}))
probe('GET /api/home/summary', async who => {
  const res = await get(who, '/api/home/summary')
  const body = (await bodyOf(res)) as Record<string, Record<string, unknown> | null>
  if (res.status !== 200) return { status: res.status, body: norm(body) }
  return {
    status: 200,
    spend: body.spend === null ? null : 'present',
    activity: body.activity === null ? null : 'present',
    team: body.team
      ? {
          total: body.team.total,
          roles: kitRoleCounts(body.team.roles),
          support: body.team.support,
        }
      : null,
  }
})
probe('GET /api/ai/documents', async who =>
  listOf(await get(who, '/api/ai/documents?pageSize=100'))
)
probe('GET /api/agents/runs', async who => listOf(await get(who, '/api/agents/runs?pageSize=100')))
probe('GET /api/agents/interrupts', async who =>
  listOf(await get(who, '/api/agents/interrupts?status=pending&pageSize=100'), row => ({
    canAnswer: row.canAnswer,
  }))
)
probe('GET /api/agents/interrupts mine', async who =>
  listOf(await get(who, '/api/agents/interrupts?status=pending&mine=true&pageSize=100'))
)
probe('GET /api/ai/prompts', async who => {
  const res = await get(who, '/api/ai/prompts')
  const body = await bodyOf(res)
  const rows = (body as { items?: { definition: { key: string }; visibility: string }[] }).items
  // The fixture's and the kit's own prompts by name; every other prompt (an example's, a plugin's)
  // only checked as listed, since a kit test never names an example's key and the app chooses them.
  const named = (key: string) => key.startsWith('fixture-') || key.startsWith('knowledge-')
  if (!rows) return { status: res.status, body: norm(body) }
  const listed = new Set(rows.map(p => p.definition.key))
  const unlisted = promptKeys(kit.units).filter(k => !named(k) && !listed.has(k))
  return {
    status: res.status,
    keys: rows
      .filter(p => named(p.definition.key))
      .map(p => `${p.definition.key} ${p.visibility}`)
      .sort(),
    others: unlisted.length === 0 ? 'all listed' : { unlisted: unlisted.sort() },
  }
})
probe('GET /api/members', async who =>
  listOf(await get(who, '/api/members?pageSize=100'), row => ({
    fields: Object.keys(row).sort(),
  }))
)
probe('GET /api/agents/runs/:id', async who => {
  const out: Record<string, number> = {}
  for (const [label, id] of Object.entries(runIds)) {
    out[label] = (await get(who, `/api/agents/runs/${id}?events=0`)).status
  }
  return out
})
probe('GET /api/keys', async who => ({ status: (await get(who, '/api/keys')).status }))
probe('GET /api/invitations', async who => ({
  status: (await get(who, '/api/invitations')).status,
}))
probe('GET /api/tenant/settings', async who => ({
  status: (await get(who, '/api/tenant/settings')).status,
}))
probe('PATCH /api/tenant/settings (no change)', async who => {
  const res = await send(who, 'PATCH', '/api/tenant/settings', {})
  return { status: res.status, body: res.status === 200 ? 'ok' : norm(await bodyOf(res)) }
})
probe('PATCH /api/tenant name (same name)', async who => {
  const current = await get('owner', '/api/tenant')
  const name = ((await current.json()) as { name: string }).name
  const res = await send(who, 'PATCH', '/api/tenant', { name })
  return { status: res.status, body: res.status === 200 ? 'ok' : norm(await bodyOf(res)) }
})
probe('POST /api/feedback on runs', async who => {
  const out: Record<string, unknown> = {}
  for (const [label, id] of Object.entries(runIds)) {
    const res = await send(who, 'POST', '/api/feedback', {
      target: 'agent_run',
      targetId: id,
      rating: 1,
    })
    out[label] =
      res.status === 200 || res.status === 201
        ? res.status
        : [res.status, (await json<{ code?: string }>(res)).code ?? null]
  }
  return out
})
