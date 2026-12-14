/**
 * The relay's two halves in kit-core (#389): `runJob`, one message's run as a verdict that touches
 * no queue message (each verdict path), and `processJobsBatch` applying verdicts, from the
 * platform's relay (`platform.dispatch`) when it has one and from an in-process `runJob` when it
 * has none; a relay that fails is a retry with the usual backoff. `relayScheduled` is the cron
 * entry's half of the same choice.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import { createTestEnv } from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  backoffSeconds,
  type JobsConsumerDeps,
  processJobsBatch,
  runJob,
} from '../../src/jobs/internal/consumer'
import { buildJobEnvelope } from '../../src/jobs/internal/producer'
import { relayScheduled } from '../../src/jobs/internal/scheduled'
import type { Logger } from '../../src/observability/logger'
import { tenants } from '../../src/org/tables/tenants'
import type { Invocation } from '../../src/platform/host'
import type { Dispatcher, JobBatch, JobVerdict, Platform } from '../../src/platform/types'
import type { CoreUnit } from '../../src/units/units'

const db = setupTestDatabase()

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger & typeof log
}

/** A unit of the test's own: one job type naming a tenant, and a hook for a dropped job. */
const probeContracts = buildKitContracts([
  {
    id: 'probe',
    jobs: [
      z.object({
        type: z.literal('probe.run'),
        payload: z.object({ tenantId: z.string().uuid(), fail: z.boolean().optional() }),
      }),
      z.object({ type: z.literal('probe.orphan'), payload: z.object({}) }),
    ],
  },
] as const)

function probe() {
  const ran: unknown[] = []
  const dropped: unknown[] = []
  const unit: CoreUnit = {
    id: 'probe',
    kind: 'plugin',
    jobHandlers: {
      'probe.run': async (job: unknown) => {
        ran.push(job)
        if ((job as { payload: { fail?: boolean } }).payload.fail) throw new Error('probe failed')
      },
    },
    onJobDropped: async (_db, job) => void dropped.push(job),
  }
  return { unit, ran, dropped }
}

function setup(platform?: Partial<Platform>) {
  const env = createTestEnv()
  const p = probe()
  const close = vi.fn(async () => {})
  const createDb = vi.fn(() => ({ db, close }))
  const deps: JobsConsumerDeps = {
    env,
    config: loadConfig(env),
    logger: fakeLogger(),
    platform: { ...testPlatform(env), ...platform },
    units: [...kit.units, p.unit],
    contracts: probeContracts as never,
    createDb,
  }
  return { deps, close, createDb, ...p }
}

const envelope = (type: string, payload: unknown) => buildJobEnvelope({ type, payload } as never)

function message(body: unknown, attempts = 1) {
  return { id: crypto.randomUUID(), body, attempts, ack: vi.fn(), retry: vi.fn() }
}

const batchOf = (messages: ReturnType<typeof message>[]): JobBatch => ({
  queue: 'rocketflare-jobs',
  messages,
  ackAll: vi.fn(),
})

describe('runJob', () => {
  it('a handler that returns: ack, its handle closed', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const { deps, ran, close } = setup()
    const verdict = await runJob(envelope('probe.run', { tenantId: tenant.id }), 1, deps)
    expect(verdict).toEqual({ ack: true })
    expect(ran).toHaveLength(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('poison: ack, and no handle is opened', async () => {
    const { deps, createDb } = setup()
    for (const body of [{ type: 'probe.run', payload: {} }, 'not an envelope', null]) {
      expect(await runJob(body, 1, deps)).toEqual({ ack: true })
    }
    expect(createDb).not.toHaveBeenCalled()
    expect(deps.logger.error).toHaveBeenCalledTimes(3)
  })

  it('a handler that throws: retry with the backoff of its attempt, its handle closed', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const { deps, close } = setup()
    const job = envelope('probe.run', { tenantId: tenant.id, fail: true })
    expect(await runJob(job, 1, deps)).toEqual({ retry: true, delaySeconds: backoffSeconds(1) })
    expect(await runJob(job, 3, deps)).toEqual({ retry: true, delaySeconds: backoffSeconds(3) })
    expect(backoffSeconds(3)).not.toBe(backoffSeconds(1))
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('an inactive tenant: ack without running, after its unit’s onJobDropped', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenant.id))
    const { deps, ran, dropped } = setup()
    const job = envelope('probe.run', { tenantId: tenant.id })
    expect(await runJob(job, 1, deps)).toEqual({ ack: true })
    expect(ran).toEqual([])
    expect(dropped).toEqual([expect.objectContaining({ id: job.id, type: 'probe.run' })])
  })

  it('a type the contracts know but no unit handles: ack', async () => {
    const { deps } = setup()
    expect(await runJob(envelope('probe.orphan', {}), 1, deps)).toEqual({ ack: true })
  })

  it('a handle that fails to close: still ack, never a rerun of a job that ran', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const { deps, ran } = setup()
    deps.createDb = () => ({
      db,
      close: async () => {
        throw new Error('close failed')
      },
    })
    expect(await runJob(envelope('probe.run', { tenantId: tenant.id }), 1, deps)).toEqual({
      ack: true,
    })
    expect(ran).toHaveLength(1)
  })
})

describe('processJobsBatch', () => {
  it('without a relay, runs each message in-process and applies its verdict', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const { deps, ran } = setup({ dispatch: null })
    const ok = message(envelope('probe.run', { tenantId: tenant.id }))
    const failing = message(envelope('probe.run', { tenantId: tenant.id, fail: true }), 2)
    await processJobsBatch(batchOf([ok, failing]), deps)
    expect(ran).toHaveLength(2)
    expect(ok.ack).toHaveBeenCalledTimes(1)
    expect(ok.retry).not.toHaveBeenCalled()
    expect(failing.retry).toHaveBeenCalledWith({ delaySeconds: backoffSeconds(2) })
    expect(failing.ack).not.toHaveBeenCalled()
  })

  it('with a relay, hands each message over and applies the verdict it answers', async () => {
    const calls: [unknown, number][] = []
    const verdicts: JobVerdict[] = [{ ack: true }, { retry: true, delaySeconds: 42 }]
    const relay: Dispatcher = {
      job: async (body, attempts) => {
        calls.push([body, attempts])
        return verdicts[calls.length - 1] as JobVerdict
      },
      cron: vi.fn(),
    }
    const { deps, ran, createDb } = setup({ dispatch: relay })
    const first = message({ any: 'body' }, 1)
    const second = message({ other: 'body' }, 4)
    await processJobsBatch(batchOf([first, second]), deps)
    expect(calls).toEqual([
      [{ any: 'body' }, 1],
      [{ other: 'body' }, 4],
    ])
    expect(first.ack).toHaveBeenCalledTimes(1)
    expect(second.retry).toHaveBeenCalledWith({ delaySeconds: 42 })
    // Nothing ran here: the relay's side did the work.
    expect(ran).toEqual([])
    expect(createDb).not.toHaveBeenCalled()
  })

  it('a relay that fails is a retry with the usual backoff, the rest of the batch unharmed', async () => {
    const relay: Dispatcher = {
      job: async (body: unknown) => {
        if ((body as { bad?: boolean }).bad) throw new Error('dispatch: the relay answered 500')
        return { ack: true }
      },
      cron: vi.fn(),
    }
    const { deps } = setup({ dispatch: relay })
    const bad = message({ bad: true }, 3)
    const good = message({ bad: false })
    await processJobsBatch(batchOf([bad, good]), deps)
    expect(bad.retry).toHaveBeenCalledWith({ delaySeconds: backoffSeconds(3) })
    expect(bad.ack).not.toHaveBeenCalled()
    expect(good.ack).toHaveBeenCalledTimes(1)
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: 3 }),
      'jobs: relay failed, retrying'
    )
  })
})

describe('relayScheduled', () => {
  function invocation(platform: Platform): Invocation & { openDatabase: ReturnType<typeof vi.fn> } {
    const env = createTestEnv()
    return {
      env,
      config: loadConfig(env),
      platform,
      openDatabase: vi.fn(() => ({ db, close: async () => {} })),
      waitUntil: () => {},
      closeWhenSettled: async close => close(),
    }
  }

  it('with a relay, hands the tick over and runs nothing here', async () => {
    const cron = vi.fn(async () => ({ tasks: 2, failed: 0 }))
    const inv = invocation({ ...testPlatform(createTestEnv()), dispatch: { job: vi.fn(), cron } })
    await relayScheduled(kit, inv, '0 4 * * *', 1_700_000_000_000)
    expect(cron).toHaveBeenCalledWith('0 4 * * *', 1_700_000_000_000)
    expect(inv.openDatabase).not.toHaveBeenCalled()
  })

  it('a relay that fails fails the tick', async () => {
    const cron = vi.fn(async () => {
      throw new Error('dispatch: the relay answered 404')
    })
    const inv = invocation({ ...testPlatform(createTestEnv()), dispatch: { job: vi.fn(), cron } })
    await expect(relayScheduled(kit, inv, '0 4 * * *', 0)).rejects.toThrow(/404/)
  })

  it('without one, dispatches in-process', async () => {
    const run = vi.fn(async () => {})
    const unit: CoreUnit = {
      id: 'probe',
      kind: 'plugin',
      scheduledTasks: { '7 7 7 7 7': [{ name: 'probeTask', allTenants: true, run }] },
    }
    const inv = invocation({ ...testPlatform(createTestEnv()), dispatch: null })
    await relayScheduled(
      { units: [...kit.units, unit], contracts: kit.contracts },
      inv,
      '7 7 7 7 7',
      0
    )
    expect(run).toHaveBeenCalledTimes(1)
    expect(inv.openDatabase).toHaveBeenCalledTimes(1)
  })
})
