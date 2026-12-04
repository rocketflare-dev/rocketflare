/**
 * `JOBS_QUEUE` consumer as a plain function over a hand-built `MessageBatch`: valid
 * `email.send` → email service ran (dev fallback line) + `ack()`; invalid envelope → `ack()` and no
 * retry (poison never loops); provider failure → `retry({ delaySeconds })` with backoff;
 * `activity.record` → row. Every message gets and closes its own DB handle.
 */
import { buildKitContracts } from '@rocketflare/kit-contracts/registry/contracts'
import {
  BACKOFF_BASE_SECONDS,
  BACKOFF_MAX_SECONDS,
  backoffSeconds,
  processJobsBatch,
} from '@rocketflare/kit-core/jobs/internal/consumer'
import { buildJobEnvelope } from '@rocketflare/kit-core/jobs/internal/producer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import type { CoreUnit } from '@rocketflare/kit-core/units/units'
import {
  createTestEnv,
  RecordingSendEmail,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { and, eq } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { loadConfig } from '@/config'
import { activityEvents } from '@/db/schema'
import { kit } from '@/kit'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'

const db = setupTestDatabase()

function fakeLogger() {
  const log = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => log,
  }
  return log as unknown as Logger & typeof log
}

function fakeMessage(body: unknown, attempts = 1) {
  return {
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body,
    attempts,
    ack: vi.fn(),
    retry: vi.fn(),
  }
}

function fakeBatch(messages: ReturnType<typeof fakeMessage>[], queue = 'rocketflare-jobs') {
  return { queue, messages, ackAll: vi.fn(), retryAll: vi.fn() } as unknown as MessageBatch<unknown>
}

/** Deps with the shared test pool and a close spy — no real connection per message. */
function deps(overrides: Record<string, unknown> = {}) {
  const env = createTestEnv(overrides)
  const close = vi.fn(async () => {})
  const logger = fakeLogger()
  return {
    deps: {
      env,
      config: loadConfig(env),
      logger,
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close }),
    },
    logger,
    close,
  }
}

const infoLines = (logger: ReturnType<typeof fakeLogger>) =>
  logger.info.mock.calls.map(args => args.map(a => (typeof a === 'string' ? a : '')).join(' '))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('backoffSeconds', () => {
  it('doubles from the base and caps', () => {
    expect(backoffSeconds(1)).toBe(BACKOFF_BASE_SECONDS)
    expect(backoffSeconds(2)).toBe(BACKOFF_BASE_SECONDS * 2)
    expect(backoffSeconds(3)).toBe(BACKOFF_BASE_SECONDS * 4)
    expect(backoffSeconds(20)).toBe(BACKOFF_MAX_SECONDS)
    expect(backoffSeconds(0)).toBe(BACKOFF_BASE_SECONDS)
  })
})

describe('processJobsBatch', () => {
  it('email.send without RESEND_API_KEY: dev fallback logged, message acked, DB handle closed', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const { deps: d, logger, close } = deps({ RESEND_API_KEY: '' })
    // A job naming a tenant runs only while that tenant is active, so the tenant must exist.
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const job = buildJobEnvelope({
      type: 'email.send',
      payload: {
        to: 'a@example.test',
        subject: 'Hello',
        html: '<p>hi</p>',
        text: 'hi',
        link: 'http://localhost:3001/invite/tok',
        tenantId: tenant.id,
        reason: 'test',
      },
    })
    const message = fakeMessage(job)
    await processJobsBatch(fakeBatch([message]), d)

    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(message.retry).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(infoLines(logger).join('\n')).toContain(
      '[email:dev] To: a@example.test Subject: Hello Link: http://localhost:3001/invite/tok'
    )
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('email.send under EMAIL_SENDER=cloudflare: sent through the EMAIL binding and acked', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const binding = new RecordingSendEmail()
    const { deps: d } = deps({ EMAIL_SENDER: 'cloudflare', EMAIL: binding })
    const job = buildJobEnvelope({
      type: 'email.send',
      payload: { to: 'cf@example.test', subject: 'Hello', html: '<p>hi</p>', reason: 'test' },
    })
    const message = fakeMessage(job)
    await processJobsBatch(fakeBatch([message]), d)

    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(binding.sent).toMatchObject([{ to: 'cf@example.test', subject: 'Hello' }])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('email.send under EMAIL_SENDER=cloudflare: a rejected send retries, as a Resend failure does', async () => {
    const binding = new RecordingSendEmail()
    binding.failWith = new Error('E_RATE_LIMIT_EXCEEDED')
    const { deps: d } = deps({ EMAIL_SENDER: 'cloudflare', EMAIL: binding })
    const job = buildJobEnvelope({
      type: 'email.send',
      payload: { to: 'cf@example.test', subject: 'Hello', html: '<p>hi</p>', reason: 'test' },
    })
    const message = fakeMessage(job)
    await processJobsBatch(fakeBatch([message]), d)

    expect(message.ack).not.toHaveBeenCalled()
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: backoffSeconds(1) })
  })

  it('an invalid envelope is acked (never retried) and logged at error', async () => {
    const { deps: d, logger, close } = deps()
    const poison = fakeMessage({ type: 'not-a-job', payload: {} }, 3)
    const garbage = fakeMessage('just a string')
    await processJobsBatch(fakeBatch([poison, garbage]), d)
    for (const m of [poison, garbage]) {
      expect(m.ack).toHaveBeenCalledTimes(1)
      expect(m.retry).not.toHaveBeenCalled()
    }
    expect(logger.error).toHaveBeenCalledTimes(2)
    // No handler ran, so no DB handle was opened either.
    expect(close).not.toHaveBeenCalled()
  })

  it("parses with the contracts it is handed: a unit's job reaches its handler, never the poison path", async () => {
    // A unit the test declares: its job exists only in the contracts built with it.
    const probeContracts = buildKitContracts([
      {
        id: 'probe',
        jobs: [z.object({ type: z.literal('probe.ping'), payload: z.object({ n: z.number() }) })],
      },
    ] as const)
    const seen: unknown[] = []
    const probe: CoreUnit = {
      id: 'probe',
      kind: 'plugin',
      jobHandlers: { 'probe.ping': async job => void seen.push(job) },
    }
    const { deps: d, logger } = deps()
    const ping = fakeMessage(buildJobEnvelope({ type: 'probe.ping', payload: { n: 1 } } as never))
    await processJobsBatch(fakeBatch([ping]), {
      ...d,
      units: [...kit.units, probe],
      contracts: probeContracts as never,
    })
    expect(logger.error).not.toHaveBeenCalled()
    expect(seen).toEqual([expect.objectContaining({ type: 'probe.ping', payload: { n: 1 } })])
    expect(ping.ack).toHaveBeenCalledTimes(1)
  })

  it('a provider failure retries with exponential backoff and still closes the DB handle', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 500 }))
    const { deps: d, logger, close } = deps({ RESEND_API_KEY: 're_test_123' })
    const job = buildJobEnvelope({
      type: 'email.send',
      payload: { to: 'b@example.test', subject: 'S', html: '<p>x</p>', reason: 'test' },
    })
    const first = fakeMessage(job, 1)
    const second = fakeMessage(job, 2)
    await processJobsBatch(fakeBatch([first, second]), d)

    expect(first.ack).not.toHaveBeenCalled()
    expect(first.retry).toHaveBeenCalledWith({ delaySeconds: backoffSeconds(1) })
    expect(second.retry).toHaveBeenCalledWith({ delaySeconds: backoffSeconds(2) })
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('one failing message does not stop the rest of the batch', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 502 }))
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const { deps: d } = deps({ RESEND_API_KEY: 're_test_123' })
    const failing = fakeMessage(
      buildJobEnvelope({
        type: 'email.send',
        payload: { to: 'c@example.test', subject: 'S', html: '<p>x</p>', reason: 'test' },
      })
    )
    const fine = fakeMessage(
      buildJobEnvelope({
        type: 'activity.record',
        payload: { tenantId: tenant.id, type: 'thing.happened', subjectType: 'Thing' },
      })
    )
    await processJobsBatch(fakeBatch([failing, fine]), d)
    expect(failing.retry).toHaveBeenCalledTimes(1)
    expect(fine.ack).toHaveBeenCalledTimes(1)
  })

  it('activity.record inserts the row through the shared writer', async () => {
    const { tenant, user } = await createTestTenantWithUser(db, 'owner')
    const { deps: d } = deps()
    const subjectId = crypto.randomUUID()
    const message = fakeMessage(
      buildJobEnvelope({
        type: 'activity.record',
        payload: {
          tenantId: tenant.id,
          userId: user.id,
          type: 'thing.happened',
          subjectType: 'Thing',
          subjectId,
          metadata: { via: 'queue' },
        },
      })
    )
    await processJobsBatch(fakeBatch([message]), d)
    expect(message.ack).toHaveBeenCalledTimes(1)
    const rows = await db
      .select()
      .from(activityEvents)
      .where(and(eq(activityEvents.tenantId, tenant.id), eq(activityEvents.subjectId, subjectId)))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      userId: user.id,
      type: 'thing.happened',
      subjectType: 'Thing',
      metadata: { via: 'queue' },
    })
  })
})
