// @vitest-fixture-agents
/**
 * An agent gated on a feature flag (`AgentMeta.feature`), as a domain gates one of its agents on
 * its rollout flag: where the flag is off for the organisation, `GET /api/agents` does not list
 * it, `GET /api/agents/bindable` neither, and `POST /api/agents/runs` (and `/runs/batch`) answer
 * 404 `feature_disabled` and start nothing — the answer every flag-gated door gives (CONCEPTS §15,
 * "Gate every door"). Where it is on, both doors behave as for any agent. The flag is read from
 * the session's `features`, never the ability, so an owner is refused like a member.
 */

import { AGENTS } from '@kit-app/api/services/agents/registry'
import { agentRuns, featureFlags, tenantFeatureOverrides } from '@kit-app/db/schema'
import { contracts } from '@kit-app/shared/contracts'
import type { AgentKey } from '@rocketflare/kit-contracts/registry/agents'
import type { FeatureName } from '@rocketflare/kit-contracts/registry/features'
import { runsAheadOfRolloutIn } from '@rocketflare/kit-contracts/registry/roles'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import {
  FIXTURE_AGENT,
  FIXTURE_AGENT_B,
  FIXTURE_FLAG,
} from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AnyAgentDefinition } from '../../src/definition'

const db = setupTestDatabase()
const original = AGENTS[FIXTURE_AGENT]

beforeEach(() => {
  // The fixture unit's flag is known to the app's contracts at run time, not to its types.
  const feature = FIXTURE_FLAG as FeatureName
  const gated: AnyAgentDefinition = { ...original, meta: { ...original.meta, feature } }
  AGENTS[FIXTURE_AGENT] = gated
})
afterEach(() => {
  AGENTS[FIXTURE_AGENT] = original
})

/**
 * A role the app runs ahead of rollout (`aheadOfRollout` on its role contracts; none in the kit)
 * sees the flag on without it, so "where the flag is off" is asked as the highest role outside that
 * cohort: the owner in the kit.
 */
const aheadOfRollout = (role: string) => runsAheadOfRolloutIn(contracts.roles, role)
const DARK_ROLE = (['owner', 'admin', 'member'] as const).find(r => !aheadOfRollout(r)) ?? 'member'

async function owner(
  flagOn: boolean,
  role: 'owner' | 'admin' | 'member' = flagOn ? 'owner' : DARK_ROLE
) {
  const { user, tenant } = await createTestTenantWithUser(db, role)
  if (flagOn) {
    await db.insert(featureFlags).values({ key: FIXTURE_FLAG, state: 'off' }).onConflictDoNothing()
    await db
      .insert(tenantFeatureOverrides)
      .values({ flagKey: FIXTURE_FLAG, tenantId: tenant.id, enabled: true })
  }
  return {
    tenantId: tenant.id,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

type Owner = Awaited<ReturnType<typeof owner>>

const listed = async (p: Owner) => {
  const res = await request('/api/agents', { headers: p.cookie })
  expect(res.status).toBe(200)
  return (await json<{ items: { key: AgentKey }[] }>(res)).items.map(a => a.key)
}

const start = (p: Owner, path = '/api/agents/runs', body: unknown = undefined) =>
  request(
    path,
    { method: 'POST', headers: p.cookie },
    {
      env: createTestEnv(),
      json: body ?? { agentKey: FIXTURE_AGENT, input: { text: 'An invoice.' } },
    }
  )

const runsOf = (tenantId: string) =>
  db.select().from(agentRuns).where(eq(agentRuns.tenantId, tenantId))

describe('an agent gated on a feature flag', () => {
  it('is not listed where the flag is off; the other agents of its unit are', async () => {
    const p = await owner(false)
    const keys = await listed(p)
    expect(keys).not.toContain(FIXTURE_AGENT)
    expect(keys).toContain(FIXTURE_AGENT_B)
  })

  it.skipIf(!aheadOfRollout('owner'))(
    'is listed, with the flag off, to an owner the app runs ahead of rollout',
    async () => {
      expect(await listed(await owner(false, 'owner'))).toContain(FIXTURE_AGENT)
    }
  )

  it('answers 404 feature_disabled to a start where the flag is off, and starts nothing', async () => {
    const p = await owner(false)
    const res = await start(p)
    expect(res.status).toBe(404)
    expect(await json(res)).toMatchObject({ statusCode: 404, code: 'feature_disabled' })
    const batch = await start(p, '/api/agents/runs/batch', {
      agentKey: FIXTURE_AGENT,
      inputs: [{ text: 'An invoice.' }],
    })
    expect(batch.status).toBe(404)
    expect(await json(batch)).toMatchObject({ code: 'feature_disabled' })
    expect(await runsOf(p.tenantId)).toEqual([])
  })

  it('is listed and starts where the flag is on', async () => {
    const p = await owner(true)
    expect(await listed(p)).toContain(FIXTURE_AGENT)
    const res = await start(p)
    expect(res.status).toBe(202)
    expect(await runsOf(p.tenantId)).toHaveLength(1)
  })
})
