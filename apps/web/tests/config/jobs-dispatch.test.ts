/**
 * `dispatchJobMessage` — the queue consumer's parse → gate → dispatch → ack/retry loop — runs on
 * the host slice it is HANDED: the composed envelope schema, the handler table and a per-message
 * session. Nothing in it reads the app's unit lists, so a schema built by `buildJobSchemas` from
 * any unit tuple drives it. The app's own host (`processJobsBatch`) is covered against Postgres by
 * `tests/api/jobs-consumer.test.ts`.
 */
import { buildJobSchemas } from '@rocketflare/kit-contracts/registry/jobs'
import {
  backoffSeconds,
  dispatchJobMessage,
  type JobHandlers,
  type JobsDispatchHost,
  type QueueMessage,
} from '@rocketflare/kit-core/jobs/internal/consumer'
import type { Logger } from '@rocketflare/kit-core/observability/logger'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

function fakeLogger(): Logger & { lines: string[] } {
  const lines: string[] = []
  const logger = {
    lines,
    info: (a: unknown, b?: string) => lines.push(`info ${b ?? a}`),
    warn: (_: unknown, b?: string) => lines.push(`warn ${b}`),
    error: (_: unknown, b?: string) => lines.push(`error ${b}`),
    child: () => logger,
  }
  return logger as unknown as Logger & { lines: string[] }
}

function message(body: unknown, attempts = 1) {
  const m = {
    id: 'm1',
    body,
    attempts,
    ack: vi.fn<() => void>(),
    retry: vi.fn<(options?: { delaySeconds?: number }) => void>(),
  }
  return m satisfies QueueMessage
}

const envelope = (type: string, payload: unknown) => ({
  type,
  payload,
  id: crypto.randomUUID(),
  enqueuedAt: new Date().toISOString(),
})

/**
 * A host over a schema the app never built: one extra variant from a fixture unit. The handler
 * table is the app's type (`JobHandlers`), so it is cast once here — the point is the RUNTIME path.
 */
function fixtureHost(run: (type: string) => Promise<void>, dropReason: string | null = null) {
  const { jobEnvelopeSchema } = buildJobSchemas([
    {
      id: 'orders',
      jobs: [z.object({ type: z.literal('orders.sync'), payload: z.object({ id: z.string() }) })],
    },
  ] as const)
  const finish = vi.fn(async () => {})
  const handlers = new Proxy({}, { get: (_, type) => () => run(String(type)) })
  const host = {
    jobEnvelopeSchema,
    handlers: handlers as JobHandlers<null>,
    logger: fakeLogger(),
    openSession: () => ({ ctx: null, dropReason: async () => dropReason, finish }),
  } as unknown as JobsDispatchHost<null>
  return { host, finish }
}

describe('dispatchJobMessage', () => {
  it('parses with the schema it is handed and runs the matching handler', async () => {
    const ran: string[] = []
    const { host, finish } = fixtureHost(async type => {
      ran.push(type)
    })
    const m = message(envelope('orders.sync', { id: 'o1' }))
    await dispatchJobMessage(m, host)
    expect(ran).toEqual(['orders.sync'])
    expect(m.ack).toHaveBeenCalledOnce()
    expect(m.retry).not.toHaveBeenCalled()
    expect(finish).toHaveBeenCalledOnce()
  })

  it('acks a poison message without opening a session', async () => {
    const { host, finish } = fixtureHost(async () => {})
    const m = message(envelope('orders.sync', { id: 7 }))
    await dispatchJobMessage(m, host)
    expect(m.ack).toHaveBeenCalledOnce()
    expect(finish).not.toHaveBeenCalled()
  })

  it('acks without running when the session drops the job', async () => {
    const run = vi.fn(async () => {})
    const { host, finish } = fixtureHost(run, 'jobs: tenant not active')
    const m = message(
      envelope('email.send', { to: 'a@example.com', subject: 's', html: 'h', reason: 'r' })
    )
    await dispatchJobMessage(m, host)
    expect(run).not.toHaveBeenCalled()
    expect(m.ack).toHaveBeenCalledOnce()
    expect(finish).toHaveBeenCalledOnce()
  })

  it('retries with backoff when the handler throws, and still finishes the session', async () => {
    const { host, finish } = fixtureHost(async () => {
      throw new Error('boom')
    })
    const m = message(envelope('orders.sync', { id: 'o1' }), 3)
    await dispatchJobMessage(m, host)
    expect(m.ack).not.toHaveBeenCalled()
    expect(m.retry).toHaveBeenCalledWith({ delaySeconds: backoffSeconds(3) })
    expect(finish).toHaveBeenCalledOnce()
  })
})
