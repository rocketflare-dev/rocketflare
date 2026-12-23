/**
 * A cron task's `feature` (`ScheduledTask.feature`, `perTenantTask(name, run, { feature })`):
 *
 * - a per-tenant task is not called for an organisation where the flag resolves off, and is for
 *   one where it is on — the same answer a request gets (`tenantFeatures`);
 * - an all-tenants task is told those organisations in `tenantsOff`;
 * - an `environmentGated` flag this deployment does not ship skips the whole task, as do a key in
 *   `FEATURES_DISABLED` and a key the registry does not know;
 * - a task with no `feature` runs as before.
 *
 * Registers fixture flags (restored after), like `feature-flags.test.ts`; each key is this file's
 * alone, because `feature_flags` is platform state.
 */

import { loadConfig } from '@kit-app/config'
import { featureFlags, tenantFeatureOverrides } from '@kit-app/db/schema'
import { contracts } from '@kit-app/shared/contracts'
import { FEATURE_FLAGS, FEATURE_KEYS, type FeatureDefinition } from '@kit-app/shared/features'
import {
  createExecutionContext,
  createTestEnv,
  waitOnExecutionContext,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { perTenantTask } from '@rocketflare/kit-sdk/jobs'
import { createTestTenant } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { runCron, testHost } from '@rocketflare/kit-testkit/fixtures/entry-points'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tenantFeatures } from '../../src/features/internal/features'
import type { ScheduledTask } from '../../src/jobs/internal/scheduled'

const db = setupTestDatabase()
const CRON = '7 7 7 7 *'

const ROLLED = 'scheduled-feature-fixture'
const GATED = 'scheduled-feature-gated-fixture'
const fixture = (environmentGated: boolean): FeatureDefinition => ({
  label: 'Scheduled feature fixture',
  description: 'Registered by tests/api/scheduled-feature.test.ts',
  defaultState: 'on',
  defaultRolloutUnit: 'tenant',
  environmentGated,
})

let on: string
let off: string

beforeAll(async () => {
  const flags = FEATURE_FLAGS as Record<string, FeatureDefinition>
  flags[ROLLED] = fixture(false)
  flags[GATED] = fixture(true)
  FEATURE_KEYS.push(ROLLED as never, GATED as never)
  on = (await createTestTenant(db)).id
  off = (await createTestTenant(db)).id
  // On for the platform, forced off for one organisation.
  await db.insert(featureFlags).values({ key: ROLLED, state: 'on' })
  await db.insert(tenantFeatureOverrides).values({ flagKey: ROLLED, tenantId: off, enabled: false })
})

afterAll(async () => {
  await db.delete(tenantFeatureOverrides).where(eq(tenantFeatureOverrides.flagKey, ROLLED))
  await db.delete(featureFlags).where(eq(featureFlags.key, ROLLED))
  const flags = FEATURE_FLAGS as Record<string, FeatureDefinition>
  delete flags[ROLLED]
  delete flags[GATED]
  for (const key of [ROLLED, GATED]) FEATURE_KEYS.splice(FEATURE_KEYS.indexOf(key as never), 1)
})

/** One tick of `task` alone, over the two organisations, under `env`. */
async function tick(task: ScheduledTask, env = createTestEnv()) {
  const ctx = createExecutionContext()
  const reports = await runCron(CRON, env, ctx, {
    registry: { [CRON]: [task] },
    tenants: [on, off],
  })
  await waitOnExecutionContext(ctx)
  return reports
}

function perTenant(feature?: string) {
  const ran: string[] = []
  const task = perTenantTask(
    'scheduled-feature-each',
    async ({ tenantId }) => {
      ran.push(tenantId)
    },
    feature === undefined ? {} : { feature }
  )
  return { task, ran }
}

describe("a cron task's feature", () => {
  it('skips a per-tenant task where the flag is off, as a request there would see it', async () => {
    const { task, ran } = perTenant(ROLLED)
    expect(task.feature).toBe(ROLLED)
    const reports = await tick(task)
    expect(reports.map(r => r.status)).toEqual(['ok'])
    expect(ran).toEqual([on])
    // The request path's answer for the same two organisations.
    const cfg = loadConfig(createTestEnv())
    const host = { units: testHost.units, contracts }
    expect(await tenantFeatures(db, cfg, host, on)).toContain(ROLLED)
    expect(await tenantFeatures(db, cfg, host, off)).not.toContain(ROLLED)
  })

  it('tells an all-tenants task the organisations where the flag is off', async () => {
    const told: (readonly string[])[] = []
    const task: ScheduledTask = {
      name: 'scheduled-feature-all',
      allTenants: true,
      feature: ROLLED,
      async run({ tenantsOff }) {
        told.push([on, off].filter(id => tenantsOff?.has(id)))
      },
    }
    await tick(task)
    expect(told).toEqual([[off]])
  })

  it('skips the whole task when the deployment does not ship an environment-gated flag', async () => {
    const { task, ran } = perTenant(GATED)
    const reports = await tick(task)
    expect(reports.map(r => [r.task, r.status])).toEqual([['scheduled-feature-each', 'ok']])
    expect(ran).toEqual([])
    // Shipped (`FEATURES_ENABLED` names it): on by default, so it runs everywhere.
    const shipped = perTenant(GATED)
    await tick(shipped.task, createTestEnv({ FEATURES_ENABLED: GATED } as never))
    expect(shipped.ran.sort()).toEqual([on, off].sort())
  })

  it('skips the whole task when the deployment disables the flag, gated or not', async () => {
    const { task, ran } = perTenant(ROLLED)
    await tick(task, createTestEnv({ FEATURES_DISABLED: ROLLED } as never))
    expect(ran).toEqual([])
    const gated = perTenant(GATED)
    await tick(
      gated.task,
      createTestEnv({ FEATURES_ENABLED: GATED, FEATURES_DISABLED: GATED } as never)
    )
    expect(gated.ran).toEqual([])
  })

  it('skips the whole task for a feature the registry does not have', async () => {
    const { task, ran } = perTenant('scheduled-feature-no-such-flag')
    await tick(task)
    expect(ran).toEqual([])
  })

  it('runs a task with no feature in every organisation, as before', async () => {
    const { task, ran } = perTenant()
    expect('feature' in task).toBe(false)
    await tick(task)
    expect(ran.sort()).toEqual([on, off].sort())
  })
})
