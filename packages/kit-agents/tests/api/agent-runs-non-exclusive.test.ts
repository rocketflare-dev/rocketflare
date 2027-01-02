// @vitest-fixture-agents
/**
 * The exclusive SLOT a run holds — `agent_runs.concurrency_key`, which the partial unique
 * index reads:
 * - an exclusive agent holds the tenant-wide slot `''`, any other none (NULL), as
 *   `agent-volume.test.ts` and `agent-run-routes.test.ts` show over HTTP;
 * - a caller's `enqueueRun({ concurrencyKey })` narrows the slot to one active run per key, for
 *   either kind of agent.
 *
 * The fixture agent (`packages/kit-testkit/src/fixtures/fixture-agents.ts`) is made non-exclusive here by swapping its
 * `AGENTS` entry for the file, and putting it back after.
 */

import { AGENTS, agentDirectory } from '@kit-app/api/services/agents/registry'
import { loadConfig } from '@kit-app/config'
import { agentRuns } from '@kit-app/db/schema'
import {
  createTestEnv,
  stubs,
  testRuns,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { FIXTURE_AGENT, FIXTURE_AGENT_B } from '@rocketflare/kit-testkit/fixtures/fixture-agents'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { enqueueRun } from '../../src/runs/internal/runs'

// The fixture agent, non-exclusive for this file only: the registry is shared with later files.
const original = AGENTS[FIXTURE_AGENT]
beforeAll(() => {
  AGENTS[FIXTURE_AGENT] = { ...original, meta: { ...original.meta, exclusive: false } }
})
afterAll(() => {
  AGENTS[FIXTURE_AGENT] = original
})

const db = setupTestDatabase()

describe('per-key slots (enqueueRun({ concurrencyKey }))', () => {
  it('a non-exclusive agent with a key: one active run per key, a second enqueue deduplicated onto it', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const env = createTestEnv()
    const enqueue = (concurrencyKey: string, text: string) =>
      enqueueRun(db, loadConfig(env), testRuns(env), {
        units: testHost.units,
        agents: agentDirectory,
        tenantId: tenant.id,
        agentKey: FIXTURE_AGENT,
        input: { text },
        userId: user.id,
        concurrencyKey,
      })

    const k1 = await enqueue('k1', 'First.')
    const k1Again = await enqueue('k1', 'Second.')
    const k2 = await enqueue('k2', 'Third.')

    expect(k1.deduplicated).toBe(false)
    expect(k1Again).toMatchObject({ deduplicated: true, run: { id: k1.run.id } })
    expect(k2.deduplicated).toBe(false)
    expect(k2.run.id).not.toBe(k1.run.id)
    expect(stubs(env).workflow?.created).toHaveLength(2)
  })

  it('an exclusive agent with a key narrows from the tenant-wide slot to one per key', async () => {
    const { user, tenant } = await createTestTenantWithUser(db, 'member')
    const env = createTestEnv()
    const enqueue = (concurrencyKey: string | undefined, topic: string) =>
      enqueueRun(db, loadConfig(env), testRuns(env), {
        units: testHost.units,
        agents: agentDirectory,
        tenantId: tenant.id,
        agentKey: FIXTURE_AGENT_B,
        input: { topic },
        userId: user.id,
        ...(concurrencyKey === undefined ? {} : { concurrencyKey }),
      })

    const tenantWide = await enqueue(undefined, 'Volcanoes')
    const k1 = await enqueue('k1', 'Glaciers')
    const k2 = await enqueue('k2', 'Rivers')
    const k1Again = await enqueue('k1', 'Deserts')
    const tenantWideAgain = await enqueue(undefined, 'Oceans')

    // Three slots, three active runs of one exclusive agent in one tenant.
    expect([tenantWide, k1, k2].map(r => r.deduplicated)).toEqual([false, false, false])
    expect(new Set([tenantWide.run.id, k1.run.id, k2.run.id]).size).toBe(3)
    // A second enqueue into an occupied slot answers THAT slot's run, not another key's.
    expect(k1Again).toMatchObject({ deduplicated: true, run: { id: k1.run.id } })
    expect(tenantWideAgain).toMatchObject({ deduplicated: true, run: { id: tenantWide.run.id } })

    const rows = await db
      .select({ id: agentRuns.id, concurrencyKey: agentRuns.concurrencyKey })
      .from(agentRuns)
      .where(and(eq(agentRuns.tenantId, tenant.id), eq(agentRuns.agentKey, FIXTURE_AGENT_B)))
    expect(Object.fromEntries(rows.map(r => [r.id, r.concurrencyKey]))).toEqual({
      [tenantWide.run.id]: '',
      [k1.run.id]: 'k1',
      [k2.run.id]: 'k2',
    })
  })
})
