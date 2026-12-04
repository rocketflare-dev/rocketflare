// @vitest-fixture-agents
/**
 * Who may start, list, read, answer and cancel an agent run — pinned for every role and every
 * principal BEFORE the owner-of-record rule moved from service code into the role matrix (a CASL
 * condition on `AgentRun`, listed through the rules-to-SQL interpreter). The table below was
 * recorded on the code that still held the rule as `run.requestedByUserId === auth.user.id`; it
 * must pass unchanged on the code where the matrix holds it.
 *
 * Accounts in one organisation: owner, admin, two members, support (a global admin's visiting
 * membership), a global admin holding a member's membership, a global admin with none, and a
 * member whose group administers the fixture agents' unit (a domain grant). The first member also
 * belongs to a second organisation, where they requested a run of their own: the cross-tenant case.
 * Principals: the cookie session, an API key (the CLI's credential) and an MCP access token (its
 * auth context, through the services: no MCP tool acts on runs).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AgentInterruptSpec } from '@rocketflare/kit-contracts/ai/interrupts'
import type { AuthContext } from '@rocketflare/kit-core/http/types'
import { resolveMcpMember } from '@rocketflare/kit-mcp/internal/caller'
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
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { enableMcp, mcpTestEnv } from '@rocketflare/kit-testkit/fixtures/mcp'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import { and, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AGENTS } from '@/api/services/agents/registry'
import { agentRuns, domainGrants, groupMembers, groups, groupTypes } from '@/db/schema'
import type { AnyAgentDefinition } from '../../src/definition'
import { requestInterrupt } from '../../src/interrupts/internal/interrupts'
import { parkRun } from '../../src/runs/internal/runs'
import { listRuns, requireRun } from '../../src/runs/run-reads'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const env = createTestEnv()
const FIXTURE_UNIT = 'fixture'
const APPROVAL: AgentInterruptSpec = { kind: 'approval', message: 'Go ahead?' }

const ACCOUNTS = [
  'owner',
  'admin',
  'member',
  'member2',
  'support',
  'gaMember',
  'gaNone',
  'unitAdmin',
] as const
type Account = (typeof ACCOUNTS)[number]

interface Org {
  tenantId: string
  otherTenantId: string
  users: Record<Account, string>
  cookie: Record<Account, Record<string, string>>
  key: Partial<Record<Account, Record<string, string>>>
  names: Map<string, string>
}

let org: Org
const swapped = AGENTS[FIXTURE_AGENT_B]

async function buildOrg(): Promise<Org> {
  const tenant = await createTestTenant(db)
  const other = await createTestTenant(db)
  const users = {} as Record<Account, string>
  const cookie = {} as Record<Account, Record<string, string>>
  const key: Partial<Record<Account, Record<string, string>>> = {}
  const roleOf: Record<Account, 'owner' | 'admin' | 'member' | 'support' | null> = {
    owner: 'owner',
    admin: 'admin',
    member: 'member',
    member2: 'member',
    support: 'support',
    gaMember: 'member',
    gaNone: null,
    unitAdmin: 'member',
  }
  // The accounts are independent of each other, so they are made together.
  await Promise.all(
    ACCOUNTS.map(async account => {
      const ga = account === 'support' || account === 'gaMember' || account === 'gaNone'
      const user = await createTestUser(db, { isGlobalAdmin: ga })
      users[account] = user.id
      const role = roleOf[account]
      if (role) {
        await linkUserToTenant(db, user.id, tenant.id, role)
        key[account] = bearerHeader((await createTestApiKey(db, tenant.id, user.id)).key)
      }
      cookie[account] = sessionCookieHeader(await createTestSession(db, user.id, tenant.id))
    })
  )
  await linkUserToTenant(db, users.member, other.id, 'member')
  // The unit admin: a group holding `admin` of the fixture agents' unit.
  const [type] = await db
    .insert(groupTypes)
    .values({ tenantId: tenant.id, name: 'Dept' })
    .returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId: tenant.id, groupTypeId: type?.id ?? '', name: 'Fixture admins' })
    .returning()
  await db
    .insert(groupMembers)
    .values({ tenantId: tenant.id, groupId: group?.id ?? '', userId: users.unitAdmin })
  await db
    .insert(domainGrants)
    .values({ tenantId: tenant.id, domain: FIXTURE_UNIT, groupId: group?.id ?? '', role: 'admin' })
  return { tenantId: tenant.id, otherTenantId: other.id, users, cookie, key, names: new Map() }
}

/** A run row, inserted as `enqueueRun` leaves one, holding no exclusive slot. */
async function insertRun(
  name: string,
  opts: {
    tenantId?: string
    userId: string | null
    agentKey?: AgentKey
    visibility?: 'tenant' | 'groups'
    status?: 'succeeded' | 'running'
  }
) {
  const [row] = await db
    .insert(agentRuns)
    .values({
      tenantId: opts.tenantId ?? org.tenantId,
      agentKey: opts.agentKey ?? FIXTURE_AGENT,
      status: opts.status ?? 'succeeded',
      input: { text: name },
      requestedByUserId: opts.userId,
      domain: FIXTURE_UNIT,
      visibility: opts.visibility ?? 'tenant',
    })
    .returning()
  if (!row) throw new Error('no run')
  org.names.set(row.id, name)
  return row
}

/** A run parked on one approval, through the real ask and park transitions. */
async function parked(name: string, userId: string | null, agentKey: AgentKey = FIXTURE_AGENT) {
  const run = await insertRun(name, { userId, agentKey, status: 'running' })
  const ask = await requestInterrupt(db, {
    tenantId: org.tenantId,
    runId: run.id,
    key: 'go',
    spec: APPROVAL,
  })
  if (!(await parkRun(db, org.tenantId, run.id))) throw new Error('did not park')
  return { run, ask }
}

type Principal = 'cookie' | 'key'
const headersOf = (account: Account, principal: Principal) =>
  principal === 'cookie' ? org.cookie[account] : org.key[account]

const nameOf = (id: string) => org.names.get(id) ?? 'unnamed'

async function listNames(headers: Record<string, string>) {
  const res = await request('/api/agents/runs?pageSize=100', { headers }, { env })
  if (res.status !== 200) return res.status
  const body = await json<{ items: { id: string }[] }>(res)
  return body.items.map(r => nameOf(r.id)).sort()
}

async function inbox(headers: Record<string, string>) {
  const res = await request('/api/agents/interrupts?pageSize=100', { headers }, { env })
  if (res.status !== 200) return res.status
  const body = await json<{ items: { runId: string; canAnswer: boolean }[] }>(res)
  return body.items.map(i => `${nameOf(i.runId)}:${i.canAnswer}`).sort()
}

const post = (path: string, headers: Record<string, string>, body?: unknown) =>
  request(path, { method: 'POST', headers }, { env, json: body ?? {} })

beforeAll(async () => {
  org = await buildOrg()
  // An agent that only administrators may answer, for the `approvers: 'admin'` case.
  if (swapped) {
    AGENTS[FIXTURE_AGENT_B] = {
      ...swapped,
      meta: { ...swapped.meta, approvers: 'admin' },
    } as AnyAgentDefinition
  }
  await insertRun('owner-run', { userId: org.users.owner })
  await insertRun('member-run', { userId: org.users.member })
  await insertRun('member2-run', { userId: org.users.member2 })
  await insertRun('system-run', { userId: null })
  // Restricted to groups when it started: its requester holds no grant in the unit.
  await insertRun('member-groups-run', { userId: org.users.member, visibility: 'groups' })
  await insertRun('member-other-tenant-run', {
    tenantId: org.otherTenantId,
    userId: org.users.member,
  })
  await parked('member-asks', org.users.member)
  await parked('member-asks-admin-only', org.users.member, FIXTURE_AGENT_B)
})

afterAll(() => {
  if (swapped) AGENTS[FIXTURE_AGENT_B] = swapped
})

/**
 * Recorded on the code before the move (`PINS_OUT=<file>` writes what a run observes). Per account
 * and principal: the runs listed (by name, every row), each run's read status, the inbox with
 * `canAnswer`, the agents offered, the stats, and the statuses of answering, cancelling and starting.
 */
const EXPECTED: Record<string, unknown> = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/run-access-pins.json'), 'utf8')
)

async function observe(account: Account, principal: Principal) {
  const headers = headersOf(account, principal)
  if (!headers) return 'no credential'
  const out: Record<string, unknown> = {}
  // The reads change nothing, and each answer and cancel acts on a run of its own: each group is
  // sent together (one after another, a case's requests were nearly all of its time).
  const fixed = [...org.names].filter(([, name]) => !name.startsWith('fresh-'))
  const [list, readCodes, inboxed] = await Promise.all([
    listNames(headers),
    Promise.all(
      fixed.map(
        async ([id]) =>
          (await request(`/api/agents/runs/${id}?events=0`, { headers }, { env })).status
      )
    ),
    inbox(headers),
  ])
  out.list = list
  out.read = Object.fromEntries(fixed.map(([, name], i) => [name, readCodes[i]]))
  out.inbox = inboxed
  // Answer: a fresh ask on the first member's run, on the caller's own run, and under
  // `approvers: 'admin'`. Each a new run, so one answer never changes the next case.
  const [theirs, own, adminOnly] = await Promise.all([
    parked(`fresh-${account}-${principal}-a`, org.users.member),
    parked(`fresh-${account}-${principal}-b`, org.users[account]),
    parked(`fresh-${account}-${principal}-c`, org.users[account], FIXTURE_AGENT_B),
  ])
  const answer = async (p: { run: { id: string }; ask: { id: string } }) =>
    (
      await post(`/api/agents/runs/${p.run.id}/interrupts/${p.ask.id}`, headers, {
        status: 'resolved',
      })
    ).status
  const [membersRun, ownRun, ownRunAdminApprovers] = await Promise.all([
    answer(theirs),
    answer(own),
    answer(adminOnly),
  ])
  out.answer = { membersRun, ownRun, ownRunAdminApprovers }
  // Cancel: the first member's run, the caller's own, the other tenant's.
  const [c1, c2, c3] = await Promise.all([
    insertRun(`fresh-${account}-${principal}-d`, { userId: org.users.member, status: 'running' }),
    insertRun(`fresh-${account}-${principal}-e`, { userId: org.users[account], status: 'running' }),
    insertRun(`fresh-${account}-${principal}-f`, {
      tenantId: org.otherTenantId,
      userId: org.users[account],
      status: 'running',
    }),
  ])
  const cancel = async (run: { id: string }) =>
    (await post(`/api/agents/runs/${run.id}/cancel`, headers)).status
  const [cancelMembers, cancelOwn, cancelOther] = await Promise.all([
    cancel(c1),
    cancel(c2),
    cancel(c3),
  ])
  out.cancel = { membersRun: cancelMembers, ownRun: cancelOwn, otherTenantOwnRun: cancelOther }
  // Start: free the exclusive slot first, so every caller meets the same state.
  await db
    .update(agentRuns)
    .set({ status: 'cancelled', concurrencyKey: null })
    .where(
      and(
        eq(agentRuns.tenantId, org.tenantId),
        inArray(agentRuns.status, ['queued', 'running', 'awaiting_input'])
      )
    )
  const started = await post('/api/agents/runs', headers, {
    agentKey: FIXTURE_AGENT,
    input: { text: 'Start it.' },
  })
  out.start = started.status
  if (started.status === 202) {
    org.names.set((await json<{ id: string }>(started)).id, `fresh-${account}-${principal}-start`)
  }
  out.batch = (
    await post('/api/agents/runs/batch', headers, {
      agentKey: FIXTURE_AGENT,
      inputs: [{ text: 'one' }],
    })
  ).status
  const [agents, stats] = await Promise.all([
    request('/api/agents', { headers }, { env }),
    request('/api/agents/stats', { headers }, { env }),
  ])
  out.agents =
    agents.status === 200
      ? (await json<{ items: { key: string }[] }>(agents)).items
          .map(a => a.key)
          .filter(k => k === FIXTURE_AGENT || k === FIXTURE_AGENT_B)
          .sort()
      : agents.status
  out.stats =
    stats.status === 200
      ? (await json<{ items: { agentKey: string; runs: number; active: number }[] }>(stats)).items
          .filter(i => i.agentKey === FIXTURE_AGENT || i.agentKey === FIXTURE_AGENT_B)
          .map(i => `${i.agentKey}:${i.runs}:${i.active}`)
          .sort()
      : stats.status
  return out
}

/** The MCP token's auth context, run through the run services (no MCP tool acts on runs). */
async function observeMcp(account: Account) {
  const cfg = testHost.config(mcpTestEnv())
  let auth: AuthContext
  try {
    const member = await resolveMcpMember(db, cfg, {
      units: testHost.units,
      contracts: testHost.contracts,
      userId: org.users[account],
      tenantId: org.tenantId,
      sessionId: 'mcp:pins',
    })
    if (!member) return 'no member'
    auth = member.auth
  } catch (err) {
    return `refused ${(err as { statusCode?: number }).statusCode}`
  }
  const scope = { db, tenantId: org.tenantId, auth }
  const listed = await listRuns(scope, { page: 1, pageSize: 100 } as never)
  const fixed = [...org.names].filter(([, name]) => !name.startsWith('fresh-'))
  const outcomes = await Promise.all(
    fixed.map(([id]) =>
      requireRun(scope, id).then(
        () => 'ok',
        (err: { statusCode?: number }) => String(err.statusCode)
      )
    )
  )
  const reads = Object.fromEntries(fixed.map(([, name], i) => [name, outcomes[i]]))
  return {
    list: listed.items
      .map(r => nameOf(r.id))
      .filter(n => !n.startsWith('fresh-'))
      .sort(),
    read: reads,
  }
}

// One test per account and principal, in this order: the cases share the organisation and add
// runs as they go, and each stays far inside the test limit where one test over all of them did not.
describe('agent run access, every role and principal (pinned before the matrix holds it)', () => {
  const got: Record<string, unknown> = {}
  const pin = (name: string, observed: unknown) => {
    got[name] = observed
    expect(observed, name).toEqual(EXPECTED[name])
  }

  // MCP first: it reads the fixed runs only, before the cases add theirs.
  it('turns MCP on for the organisation', async () => {
    await enableMcp(db, org.tenantId, org.users.owner)
  })
  for (const account of ACCOUNTS) {
    it(`${account} over an MCP token answers exactly as recorded`, async () => {
      pin(`${account}|mcp`, await observeMcp(account))
    })
  }
  for (const account of ACCOUNTS) {
    for (const principal of ['cookie', 'key'] as const) {
      it(`${account} by ${principal} answers exactly as recorded`, async () => {
        pin(`${account}|${principal}`, await observe(account, principal))
      })
    }
  }
  it('covers every recorded case, in the recorded order', () => {
    if (process.env.PINS_OUT) writeFileSync(process.env.PINS_OUT, JSON.stringify(got, null, 2))
    expect(Object.keys(got)).toEqual(Object.keys(EXPECTED))
  })
})
