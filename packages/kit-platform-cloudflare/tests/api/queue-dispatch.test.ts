/**
 * The Worker's `queue` export, `queueHandler(kit)`: routes every environment's jobs queue by
 * prefix (`<slug>-jobs`, `<slug>-jobs-staging`) to the jobs consumer, and acks a batch
 * from any queue it does not know so a stray binding cannot retry forever. Also what the
 * Cloudflare batch becomes on the way in: each message's ack, retry (with the consumer's backoff)
 * and attempts reach the platform's message unchanged, and a poison message is acked, never retried.
 */

import { loadConfig } from '@kit-app/config'
import { kit } from '@kit-app/kit'
import { writeOutboxEmail } from '@rocketflare/kit-core/email/internal/outbox'
import { backoffSeconds } from '@rocketflare/kit-core/jobs/internal/consumer'
import { buildJobEnvelope, jobsQueuePrefix } from '@rocketflare/kit-core/jobs/internal/producer'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { describe, expect, it, vi } from 'vitest'
import { jobBatchOf, queueHandler } from '../../src/queue'
import { createExecutionContext, createTestEnv } from '../../src/testing/internal/bindings'

const TENANT = '11111111-1111-4111-8111-111111111111'
const db = setupTestDatabase()

/** The app's own entry, exactly as `worker.ts` exports it. */
const queue = queueHandler(kit)

/**
 * `email.send` naming no outbox row: the handler logs the missing row and acks, so this exercises
 * dispatch → handler → `ack()` without a row or a provider. A CORE job type deliberately — what is
 * under test is the queue-name routing, not any particular job.
 */
function pingMessage(attempts = 1, body: unknown = pingEnvelope(TENANT)) {
  return {
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body,
    attempts,
    ack: vi.fn(),
    retry: vi.fn(),
  }
}

function pingEnvelope(tenantId?: string) {
  return buildJobEnvelope({
    type: 'email.send',
    payload: { emailId: crypto.randomUUID(), ...(tenantId && { tenantId }) },
  })
}

function batchFor(queueName: string, messages = [pingMessage()]) {
  const batch = {
    queue: queueName,
    messages,
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  }
  return { batch: batch as unknown as MessageBatch<unknown>, spies: batch }
}

/** The app's jobs queue, `<slug>-jobs`: the slug is the app's, so this package names none. */
const JOBS = jobsQueuePrefix(loadConfig(createTestEnv()))

describe('queue() dispatcher', () => {
  for (const name of [JOBS, `${JOBS}-staging`]) {
    it(`routes '${name}' to the jobs consumer (per-message ack)`, async () => {
      const { batch, spies } = batchFor(name)
      await queue(batch, createTestEnv(), createExecutionContext())
      expect(spies.messages[0]?.ack).toHaveBeenCalledTimes(1)
      expect(spies.messages[0]?.retry).not.toHaveBeenCalled()
      expect(spies.ackAll).not.toHaveBeenCalled()
    })
  }

  it('runs a kit job through the handler its kit unit declares in kit.units', async () => {
    // No tenant, so nothing drops it: only the handler can ack it. Without the kit units the
    // type has no handler, the call throws, and the message is retried instead.
    const message = pingMessage(1, pingEnvelope())
    const { batch } = batchFor(JOBS, [message])
    await queue(batch, createTestEnv(), createExecutionContext())
    expect(message.retry).not.toHaveBeenCalled()
    expect(message.ack).toHaveBeenCalledTimes(1)
  })

  it('acks an unknown queue wholesale without touching the messages', async () => {
    const { batch, spies } = batchFor('some-other-queue')
    await queue(batch, createTestEnv(), createExecutionContext())
    expect(spies.ackAll).toHaveBeenCalledTimes(1)
    expect(spies.messages[0]?.ack).not.toHaveBeenCalled()
    expect(spies.messages[0]?.retry).not.toHaveBeenCalled()
  })

  it('validates config like fetch does', async () => {
    const { batch } = batchFor(JOBS)
    await expect(
      queue(batch, createTestEnv({ APP_URL: 'not a url' }), createExecutionContext())
    ).rejects.toThrow(/Invalid environment configuration/)
  })
})

describe('the Cloudflare batch as a JobBatch', () => {
  it('carries id, body, attempts and the queue name, and forwards ack, retry and ackAll', () => {
    const message = pingMessage(3)
    const { batch, spies } = batchFor(JOBS, [message])
    const jobBatch = jobBatchOf(batch)
    expect(jobBatch.queue).toBe(JOBS)
    const [job] = jobBatch.messages
    expect(job).toMatchObject({ id: message.id, body: message.body, attempts: 3 })
    job?.ack()
    job?.retry({ delaySeconds: 120 })
    jobBatch.ackAll()
    expect(message.ack).toHaveBeenCalledTimes(1)
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: 120 })
    expect(spies.ackAll).toHaveBeenCalledTimes(1)
  })

  it('retries a message whose handler throws with the backoff for its attempt, never acking it', async () => {
    // A provider key with no reachable provider (the network guard refuses it): `email.send`
    // throws, and the platform message is retried, as before the entry moved.
    const env = createTestEnv({ RESEND_API_KEY: 're_test_not_a_key' })
    const { emailId } = await writeOutboxEmail(db, {
      to: 'dispatch@example.test',
      subject: 'S',
      html: '<p>x</p>',
      text: 'x',
      reason: 'queue-dispatch-test',
      tenantId: null,
    })
    const envelope = buildJobEnvelope({ type: 'email.send', payload: { emailId } })
    const message = pingMessage(3, envelope)
    const { batch, spies } = batchFor(JOBS, [message])
    await queue(batch, env, createExecutionContext())
    expect(message.retry).toHaveBeenCalledTimes(1)
    expect(message.retry).toHaveBeenCalledWith({ delaySeconds: backoffSeconds(3) })
    expect(message.ack).not.toHaveBeenCalled()
    expect(spies.ackAll).not.toHaveBeenCalled()
  })

  it('acks a poison message and never retries it', async () => {
    const poison = pingMessage(1, { type: 'no.such.job', payload: 42 })
    const { batch } = batchFor(JOBS, [poison])
    await queue(batch, createTestEnv(), createExecutionContext())
    expect(poison.ack).toHaveBeenCalledTimes(1)
    expect(poison.retry).not.toHaveBeenCalled()
  })
})
