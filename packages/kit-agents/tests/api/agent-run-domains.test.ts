// @vitest-fixture-agents
/**
 * The unit a run or a thread belongs to (`agent_runs.domain`, `conversations.domain`), and who
 * that lets see a run:
 *
 * - enqueue stamps the unit that owns the agent (the fixture plugin's id; `core` for a key no unit
 *   owns); a thread is `core`;
 * - with no domain grants the old rule holds exactly: a member sees their own runs, admin+ all;
 * - a group granted `admin` of a unit sees THAT unit's runs (list, read, stats, Home, cancel) and
 *   no other unit's; a `member` grant reveals nothing;
 * - the tenant predicate is never replaced: a grant never reaches another tenant's runs;
 * - the migration's backfill maps `<unit>.<name>` keys to the unit and leaves the rest `core`.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { conversations } from '@rocketflare/kit-ai/schema'
import { conversationSchema } from '@rocketflare/kit-contracts/ai/chat'
import { paginatedResponse } from '@rocketflare/kit-contracts/pagination'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import type { AgentKey } from '@rocketflare/shared/ai/agents'
import { agentRunSchema, agentStatsResponseSchema } from '@rocketflare/shared/ai/agents'
import { eq, inArray, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { unitOfAgent } from '@/api/services/agents/registry'
import { agentRuns, domainGrants, groupMembers, groups, groupTypes } from '@/db/schema'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const agentRunListResponseSchema = paginatedResponse(agentRunSchema)

/** The fixture plugin that owns `FIXTURE_AGENT`, and a second unit with no grant anywhere. */
const FIXTURE_UNIT = 'fixture'
const OTHER_UNIT = 'other-unit'

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const person = async (role: 'owner' | 'admin' | 'member') => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
    return { userId: user.id, cookie }
  }
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Department' }).returning()
  const grantTo = async (userId: string, domain: string, role: 'admin' | 'member') => {
    const [group] = await db
      .insert(groups)
      .values({ tenantId, groupTypeId: type?.id ?? '', name: `${domain} ${role}` })
      .returning()
    const groupId = group?.id ?? ''
    await db.insert(groupMembers).values({ tenantId, groupId, userId })
    await db.insert(domainGrants).values({ tenantId, domain, groupId, role })
  }
  /** A settled run stamped with `domain`, requested by `userId`. */
  const run = async (domain: string, userId: string) => {
    const [row] = await db
      .insert(agentRuns)
      .values({
        tenantId,
        agentKey: FIXTURE_AGENT,
        status: 'succeeded',
        input: { text: 'x' },
        requestedByUserId: userId,
        domain,
        createdAt: new Date(Date.now() - 2000),
        startedAt: new Date(Date.now() - 2000),
        finishedAt: new Date(),
      })
      .returning()
    return row?.id ?? ''
  }
  return { tenantId, person, grantTo, run }
}

const listIds = async (cookie: Record<string, string>) => {
  const res = await request('/api/agents/runs?pageSize=100', { headers: cookie })
  expect(res.status).toBe(200)
  return agentRunListResponseSchema
    .parse(await json(res))
    .items.map(r => r.id)
    .sort()
}
const statusOf = async (cookie: Record<string, string>, id: string) =>
  (await request(`/api/agents/runs/${id}?events=0`, { headers: cookie })).status

describe('the domain a run is stamped with', () => {
  it('is the unit that owns the agent, at enqueue, on the row and on the wire', async () => {
    const o = await org()
    const member = await o.person('member')
    const res = await request(
      '/api/agents/runs',
      { method: 'POST', headers: member.cookie },
      { env: createTestEnv(), json: { agentKey: FIXTURE_AGENT, input: { text: 'Some text.' } } }
    )
    expect(res.status).toBe(202)
    const body = agentRunSchema.parse(await json(res))
    expect(body.domain).toBe(FIXTURE_UNIT)
    const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, body.id))
    expect(row?.domain).toBe(FIXTURE_UNIT)
  })

  it('is core for a key no unit owns', () => {
    expect(unitOfAgent(FIXTURE_AGENT)).toBe(FIXTURE_UNIT)
    expect(unitOfAgent('no-such-agent')).toBe('core')
  })

  it('defaults to core, so a fixture that inserts a run or a thread needs nothing', async () => {
    const o = await org()
    const member = await o.person('member')
    const [runRow] = await db
      .insert(agentRuns)
      .values({ tenantId: o.tenantId, agentKey: FIXTURE_AGENT, input: {} })
      .returning()
    expect(runRow?.domain).toBe('core')
    await db
      .insert(conversations)
      .values({ tenantId: o.tenantId, userId: member.userId, provider: 'workers_ai', model: 'm' })
    const res = await request('/api/chat/conversations', { headers: member.cookie })
    expect(res.status).toBe(200)
    const list = paginatedResponse(conversationSchema).parse(await json(res))
    expect(list.items.map(c => c.domain)).toEqual(['core'])
  })
})

describe('who sees a run', () => {
  it('with no grants: a member their own, an admin every run — exactly as before', async () => {
    const o = await org()
    const admin = await o.person('admin')
    const member = await o.person('member')
    const other = await o.person('member')
    const mine = await o.run('core', member.userId)
    const theirs = await o.run(FIXTURE_UNIT, other.userId)
    const elsewhere = await o.run(OTHER_UNIT, other.userId)

    expect(await listIds(member.cookie)).toEqual([mine])
    expect(await statusOf(member.cookie, theirs)).toBe(404)
    expect(await listIds(admin.cookie)).toEqual([mine, theirs, elsewhere].sort())
    expect(await statusOf(admin.cookie, elsewhere)).toBe(200)
  })

  it("an admin grant of one unit reveals that unit's runs only", async () => {
    const o = await org()
    const unitAdmin = await o.person('member')
    const other = await o.person('member')
    await o.grantTo(unitAdmin.userId, FIXTURE_UNIT, 'admin')
    const mine = await o.run('core', unitAdmin.userId)
    const inUnit = await o.run(FIXTURE_UNIT, other.userId)
    const outOfUnit = await o.run(OTHER_UNIT, other.userId)
    const core = await o.run('core', other.userId)

    expect(await listIds(unitAdmin.cookie)).toEqual([mine, inUnit].sort())
    expect(await statusOf(unitAdmin.cookie, inUnit)).toBe(200)
    expect(await statusOf(unitAdmin.cookie, outOfUnit)).toBe(404)
    expect(await statusOf(unitAdmin.cookie, core)).toBe(404)

    // `?domain=` narrows within what is visible; it never widens it.
    const res = await request(`/api/agents/runs?domain=${OTHER_UNIT}`, {
      headers: unitAdmin.cookie,
    })
    expect(agentRunListResponseSchema.parse(await json(res)).items).toEqual([])

    // The stats count what the list shows.
    const stats = agentStatsResponseSchema.parse(
      await json(await request('/api/agents/stats', { headers: unitAdmin.cookie }))
    )
    expect(stats.items.find(i => i.agentKey === FIXTURE_AGENT)?.runs).toBe(2)

    // The other member is unchanged by somebody else's grant.
    expect(await listIds(other.cookie)).toEqual([inUnit, outOfUnit, core].sort())
  })

  it('lets a unit admin cancel a run of that unit, and nobody else', async () => {
    const o = await org()
    const unitAdmin = await o.person('member')
    const plain = await o.person('member')
    const other = await o.person('member')
    await o.grantTo(unitAdmin.userId, FIXTURE_UNIT, 'admin')
    const [queued] = await db
      .insert(agentRuns)
      .values({
        tenantId: o.tenantId,
        agentKey: FIXTURE_AGENT,
        input: { text: 'x' },
        requestedByUserId: other.userId,
        domain: FIXTURE_UNIT,
      })
      .returning()
    const cancel = (cookie: Record<string, string>) =>
      request(
        `/api/agents/runs/${queued?.id}/cancel`,
        { method: 'POST', headers: cookie },
        { env: createTestEnv() }
      )
    expect((await cancel(plain.cookie)).status).toBe(404)
    expect((await cancel(unitAdmin.cookie)).status).toBe(200)
  })

  it('a member grant reveals nothing', async () => {
    const o = await org()
    const granted = await o.person('member')
    const other = await o.person('member')
    await o.grantTo(granted.userId, FIXTURE_UNIT, 'member')
    const inUnit = await o.run(FIXTURE_UNIT, other.userId)
    expect(await listIds(granted.cookie)).toEqual([])
    expect(await statusOf(granted.cookie, inUnit)).toBe(404)
  })

  it("never reaches another tenant's runs of the same unit", async () => {
    const mineOrg = await org()
    const theirOrg = await org()
    const unitAdmin = await mineOrg.person('member')
    const stranger = await theirOrg.person('member')
    await mineOrg.grantTo(unitAdmin.userId, FIXTURE_UNIT, 'admin')
    const foreign = await theirOrg.run(FIXTURE_UNIT, stranger.userId)

    expect(await listIds(unitAdmin.cookie)).toEqual([])
    expect(await statusOf(unitAdmin.cookie, foreign)).toBe(404)
  })
})

const BACKFILL = 'UPDATE "agent_runs" SET "domain" = split_part('

describe('the migration backfill', () => {
  it("maps a '<unit>.<name>' key to the unit and leaves every other row core", async () => {
    // Found by its text, not by file name: a copy never takes the kit's migration files, it
    // generates its own and hand-ports this statement into it (`docs/upgrades/`, run-domain).
    const dir = fileURLToPath(new URL('../../../../apps/web/migrations/', import.meta.url))
    const update = readdirSync(dir)
      .filter(name => name.endsWith('.sql'))
      .sort()
      .flatMap(name => readFileSync(`${dir}${name}`, 'utf8').split('\n'))
      .find(line => line.startsWith(BACKFILL))
    expect(
      update,
      `no migration carries the run-domain backfill (a line starting ${BACKFILL}): hand-port it from the kit's 0040_kit-run-domain.sql`
    ).toBeDefined()

    const o = await org()
    const keys = ['acme-hr.leave-review', 'plain-key', 'acme-crm.refresh']
    const rows = await db
      .insert(agentRuns)
      .values(keys.map(key => ({ tenantId: o.tenantId, agentKey: key as AgentKey, input: {} })))
      .returning({ id: agentRuns.id })
    const ids = rows.map(r => r.id)
    // The statement as shipped, narrowed to these rows so the shared database is untouched.
    await db.execute(
      sql.raw(`${update?.replace(/;$/, '')} AND "id" IN (${ids.map(id => `'${id}'`).join(', ')})`)
    )
    const after = await db
      .select({ agentKey: agentRuns.agentKey, domain: agentRuns.domain })
      .from(agentRuns)
      .where(inArray(agentRuns.id, ids))
    expect(Object.fromEntries(after.map(r => [r.agentKey, r.domain]))).toEqual({
      'acme-hr.leave-review': 'acme-hr',
      'plain-key': 'core',
      'acme-crm.refresh': 'acme-crm',
    })
  })
})
