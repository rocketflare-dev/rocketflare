// @vitest-fixture-agents
/**
 * The tools an agent run is offered when its requester has lost access. Each attempt re-reads the
 * requester; once they are removed from the organisation or blocked, the run goes on as its unit
 * on their behalf, and its tool list opens no governed unit — the same as its knowledge scope
 * (`scope.domains` empty). Only a run nobody requested gets every unit not turned off.
 *
 * The governed unit is a fixture with one tool (`withServerPlugins`), restricted to groups the
 * requester is in none of; the run body records the names in `ctx.tools`.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { domainSettings, users } from '@kit-app/db/schema'
import type { AnyServerPlugin } from '@kit-app/plugins/server'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { kitRoles } from '@rocketflare/kit-core/permissions/roles'
import {
  createTestEnv,
  type TestEnv,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { defineTool } from '@rocketflare/kit-sdk/ai'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  linkUserToTenant,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { request } from '@rocketflare/kit-testkit/fixtures/request'
import { withServerPlugins } from '@rocketflare/kit-testkit/fixtures/server-plugins'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { AnyAgentDefinition } from '../../../src/definition'
import { enqueueRun } from '../../../src/runs/internal/runs'
import { claimStep, executeRun } from '../../../src/runtime/internal/runtime'

const UNIT = 'lost-requester-fixture'
const TOOL = 'lost_requester_fixture_lookup'

withServerPlugins([
  {
    shared: { id: UNIT, label: UNIT },
    tools: () => [
      defineTool({
        egress: false,
        name: TOOL,
        description: 'Look something up in the fixture unit',
        schema: z.object({}),
        handler: async () => 'ok',
      }),
    ],
  },
] as unknown as AnyServerPlugin[])

const db = setupTestDatabase()
const original = AGENTS[FIXTURE_AGENT]
const seen: string[][] = []

beforeEach(() => {
  seen.length = 0
  AGENTS[FIXTURE_AGENT] = {
    meta: { ...original.meta, exclusive: false, inputSchema: z.any(), outputSchema: z.any() },
    run: async (ctx: { tools: { name: string }[] }) => {
      seen.push(ctx.tools.map(t => t.name))
      return {}
    },
  } as unknown as AnyAgentDefinition
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = original
})

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

async function org() {
  const { user: owner, tenant } = await createTestTenantWithUser(db, 'owner')
  const member = await createTestUser(db)
  await linkUserToTenant(db, member.id, tenant.id, 'member')
  const ownerCookie = sessionCookieHeader(await createTestSession(db, owner.id, tenant.id))
  const setUnit = async (values: { access?: 'tenant' | 'groups'; enabled?: boolean }) => {
    await db
      .insert(domainSettings)
      .values({ tenantId: tenant.id, domain: UNIT, ...values })
      .onConflictDoUpdate({ target: [domainSettings.tenantId, domainSettings.domain], set: values })
  }
  return { tenantId: tenant.id, memberId: member.id, ownerCookie, setUnit }
}

async function queue(env: TestEnv, tenantId: string, userId: string | null) {
  const { run } = await enqueueRun(db, loadConfig(env), testRuns(env), {
    units: testHost.units,
    agents: agentDirectory,
    tenantId,
    agentKey: FIXTURE_AGENT,
    input: { text: 'go' },
    userId,
  })
  return { runId: run.id, tenantId }
}

/** Claim and execute one attempt; the tool names the run body saw. */
async function toolsOfRun(env: TestEnv, params: { runId: string; tenantId: string }) {
  expect(await claimStep(db, testPlatform(env), fakeLogger(), params, { roles: kitRoles })).toBe(
    true
  )
  const outcome = await executeRun(db, loadConfig(env), env, fakeLogger(), params, {
    units: testHost.units,
    contracts: testHost.contracts,
    platform: testPlatform(env),
    agents: agentDirectory,
  })
  expect(outcome.status).toBe('succeeded')
  return seen.at(-1) ?? []
}

describe('a run whose requester lost access', () => {
  it('offers the unit’s tool while the member may open it, and not once the unit is closed to them', async () => {
    const env = createTestEnv()
    const o = await org()
    expect(await toolsOfRun(env, await queue(env, o.tenantId, o.memberId))).toContain(TOOL)
    await o.setUnit({ access: 'groups' })
    expect(await toolsOfRun(env, await queue(env, o.tenantId, o.memberId))).not.toContain(TOOL)
  })

  it('opens no unit for a run queued before its requester was removed from the organisation', async () => {
    const env = createTestEnv()
    const o = await org()
    await o.setUnit({ access: 'groups' })
    const params = await queue(env, o.tenantId, o.memberId)
    const removal = await request(
      `/api/members/${o.memberId}`,
      { method: 'DELETE', headers: o.ownerCookie },
      { env }
    )
    expect(removal.status).toBe(204)
    expect(await toolsOfRun(env, params)).not.toContain(TOOL)
  })

  it('opens no unit for a run whose requester was blocked, even a unit open to the organisation', async () => {
    const env = createTestEnv()
    const o = await org()
    const params = await queue(env, o.tenantId, o.memberId)
    await db.update(users).set({ blockedAt: new Date() }).where(eq(users.id, o.memberId))
    expect(await toolsOfRun(env, params)).not.toContain(TOOL)
  })
})

describe('a run nobody requested', () => {
  it('is offered every unit not turned off, whatever its access mode', async () => {
    const env = createTestEnv()
    const o = await org()
    await o.setUnit({ access: 'groups' })
    expect(await toolsOfRun(env, await queue(env, o.tenantId, null))).toContain(TOOL)
    await o.setUnit({ enabled: false })
    expect(await toolsOfRun(env, await queue(env, o.tenantId, null))).not.toContain(TOOL)
  })
})
