// @vitest-fixture-agents
/**
 * Agent runs under domain access and the kill switch (`domain_settings`), on the fixture plugin
 * that owns `FIXTURE_AGENT`:
 *
 * - a unit restricted to groups lists none of its agents to a member outside them, and refuses
 *   their start (404 `domain_unavailable`); its runs are stamped `visibility: 'groups'`;
 * - a `groups` run is the requester's only while they hold a grant in the unit, admins as before,
 *   and opening the unit later never widens it; a `tenant` run keeps the old rule;
 * - a unit turned off starts no runs, whoever asks, and a run already queued settles cancelled at
 *   its next step.
 */

import { enqueueRun } from '@rocketflare/kit-agents/runs/internal/runs'
import { claimStep, executeRun } from '@rocketflare/kit-agents/runtime/internal/runtime'
import { paginatedResponse } from '@rocketflare/kit-contracts/pagination'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { agentRunSchema } from '@rocketflare/shared/ai/agents'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { agentDirectory } from '@/api/services/agents/registry'
import { loadConfig } from '@/config'
import {
  agentRuns,
  domainGrants,
  domainSettings,
  groupMembers,
  groups,
  groupTypes,
} from '@/db/schema'
import { requestInterrupt } from '../../../../packages/kit-agents/src/interrupts/interrupts'
import {
  createTestSession,
  createTestTenant,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const db = setupTestDatabase()
const FIXTURE_UNIT = 'fixture'
const runList = paginatedResponse(agentRunSchema)

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

async function org() {
  const tenantId = (await createTestTenant(db)).id
  const person = async (role: 'owner' | 'admin' | 'member') => {
    const user = await createTestUser(db)
    await linkUserToTenant(db, user.id, tenantId, role)
    const cookie = sessionCookieHeader(await createTestSession(db, user.id, tenantId))
    return { userId: user.id, cookie }
  }
  const [type] = await db.insert(groupTypes).values({ tenantId, name: 'Department' }).returning()
  /** Put `userId` in a new group holding `role` in the fixture unit; answers the group id. */
  const grantTo = async (userId: string, role: 'admin' | 'member') => {
    const [group] = await db
      .insert(groups)
      .values({ tenantId, groupTypeId: type?.id ?? '', name: `fixture ${role} ${userId}` })
      .returning()
    const groupId = group?.id ?? ''
    await db.insert(groupMembers).values({ tenantId, groupId, userId })
    await db.insert(domainGrants).values({ tenantId, domain: FIXTURE_UNIT, groupId, role })
    return groupId
  }
  const set = async (values: { access?: 'tenant' | 'groups'; enabled?: boolean }) => {
    await db
      .insert(domainSettings)
      .values({ tenantId, domain: FIXTURE_UNIT, ...values })
      .onConflictDoUpdate({ target: [domainSettings.tenantId, domainSettings.domain], set: values })
  }
  return { tenantId, person, grantTo, set }
}

const start = (cookie: Record<string, string>) =>
  request(
    '/api/agents/runs',
    { method: 'POST', headers: cookie },
    { env: createTestEnv(), json: { agentKey: FIXTURE_AGENT, input: { text: 'Some text.' } } }
  )
const agentKeys = async (cookie: Record<string, string>) =>
  (
    await json<{ items: { key: string }[] }>(await request('/api/agents', { headers: cookie }))
  ).items
    .map(a => a.key)
    .filter(key => key === FIXTURE_AGENT)
const listIds = async (cookie: Record<string, string>) =>
  runList
    .parse(await json(await request('/api/agents/runs?pageSize=100', { headers: cookie })))
    .items.map(r => r.id)
const statusOf = async (cookie: Record<string, string>, id: string) =>
  (await request(`/api/agents/runs/${id}?events=0`, { headers: cookie })).status

describe('a unit restricted to groups', () => {
  it('hides its agents from a member outside them and refuses their start', async () => {
    const o = await org()
    const outsider = await o.person('member')
    const insider = await o.person('member')
    await o.grantTo(insider.userId, 'member')
    expect(await agentKeys(outsider.cookie)).toEqual([FIXTURE_AGENT])
    await o.set({ access: 'groups' })

    expect(await agentKeys(outsider.cookie)).toEqual([])
    const refused = await start(outsider.cookie)
    expect(refused.status).toBe(404)
    expect(await json(refused)).toMatchObject({ code: 'domain_unavailable' })

    expect(await agentKeys(insider.cookie)).toEqual([FIXTURE_AGENT])
    const started = await start(insider.cookie)
    expect(started.status).toBe(202)
    const run = agentRunSchema.parse(await json(started))
    expect(run.visibility).toBe('groups')
  })

  it('stamps tenant runs while the unit is open to the organisation', async () => {
    const o = await org()
    const member = await o.person('member')
    const res = await start(member.cookie)
    expect(res.status).toBe(202)
    const [row] = await db
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, agentRunSchema.parse(await json(res)).id))
    expect(row?.visibility).toBe('tenant')
  })
})

describe('who sees a groups run', () => {
  it('its requester while they hold a grant, an admin always, and opening the unit widens nothing', async () => {
    const o = await org()
    const admin = await o.person('admin')
    const requester = await o.person('member')
    const groupId = await o.grantTo(requester.userId, 'member')
    await o.set({ access: 'groups' })
    const started = await start(requester.cookie)
    const runId = agentRunSchema.parse(await json(started)).id

    expect(await listIds(requester.cookie)).toEqual([runId])
    expect(await statusOf(requester.cookie, runId)).toBe(200)
    expect(await listIds(admin.cookie)).toContain(runId)

    // Out of the group: the run is out of their reach, though they started it.
    await db.delete(groupMembers).where(eq(groupMembers.groupId, groupId))
    expect(await listIds(requester.cookie)).toEqual([])
    expect(await statusOf(requester.cookie, runId)).toBe(404)
    // Opening the unit to the whole organisation does not widen a run stamped before it.
    await o.set({ access: 'tenant' })
    expect(await statusOf(requester.cookie, runId)).toBe(404)
    expect(await statusOf(admin.cookie, runId)).toBe(200)
  })
})

describe('a unit turned off', () => {
  it('starts no run, whoever asks — a person, or work nobody requested', async () => {
    const o = await org()
    const owner = await o.person('owner')
    await o.set({ enabled: false })
    expect(await agentKeys(owner.cookie)).toEqual([])
    expect((await start(owner.cookie)).status).toBe(404)
    const env = createTestEnv()
    await expect(
      enqueueRun(db, loadConfig(env), testRuns(env), {
        units: testHost.units,
        agents: agentDirectory,
        tenantId: o.tenantId,
        agentKey: FIXTURE_AGENT,
        input: { text: 'x' },
        userId: null,
      })
    ).rejects.toMatchObject({ statusCode: 404, code: 'domain_unavailable' })
  })

  it('settles a run already queued as cancelled at its next step, before the agent runs', async () => {
    const o = await org()
    const member = await o.person('member')
    const env = createTestEnv()
    const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: o.tenantId,
      agentKey: FIXTURE_AGENT,
      input: { text: 'x' },
      userId: member.userId,
    })
    const params = { runId: run.id, tenantId: o.tenantId }
    expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
      true
    )
    await o.set({ enabled: false })
    const outcome = await executeRun(db, loadConfig(env), env, fakeLogger(), params, {
      units: testHost.units,
      contracts: testHost.contracts,
      platform: testPlatform(env),
      agents: agentDirectory,
    })
    expect(outcome).toMatchObject({ status: 'cancelled' })
    const [row] = await db.select().from(agentRuns).where(eq(agentRuns.id, run.id))
    expect(row?.status).toBe('cancelled')
  })
})

describe('"waiting on you"', () => {
  it('counts a system run’s ask for an admin of the run’s unit, and not for its other members', async () => {
    const o = await org()
    const unitAdmin = await o.person('member')
    const unitMember = await o.person('member')
    await o.grantTo(unitAdmin.userId, 'admin')
    await o.grantTo(unitMember.userId, 'member')
    const env = createTestEnv()
    const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
      units: testHost.units,
      agents: agentDirectory,
      tenantId: o.tenantId,
      agentKey: FIXTURE_AGENT,
      input: { text: 'x' },
      userId: null,
    })
    await db.update(agentRuns).set({ status: 'running' }).where(eq(agentRuns.id, run.id))
    const ask = await requestInterrupt(db, {
      tenantId: o.tenantId,
      runId: run.id,
      key: 'decide',
      spec: { kind: 'approval', message: 'Send this email?' },
    })
    const mine = async (cookie: Record<string, string>) =>
      (
        await json<{ items: { id: string }[] }>(
          await request('/api/agents/interrupts?status=pending&mine=true', { headers: cookie })
        )
      ).items.map(i => i.id)
    expect(await mine(unitAdmin.cookie)).toEqual([ask.id])
    expect(await mine(unitMember.cookie)).toEqual([])
  })
})
