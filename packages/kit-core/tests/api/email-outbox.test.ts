/**
 * The email outbox (#389): a transactional email is an `email_outbox` row and the `email.send` job
 * carries its id, never the message. The send settles the row and clears its content; a
 * redelivery after a send sends nothing; a failure keeps the content for the retry; a job never
 * reads another organisation's row; a dropped job clears the row as a send would; and the nightly
 * prune expires what the queue never settled and deletes what is past retention. Every assertion
 * is on this file's own rows: the database is shared and the prune runs across every tenant.
 */

import { loadConfig } from '@kit-app/config'
import { emailOutbox, tenants } from '@kit-app/db/schema'
import { kit } from '@kit-app/kit'
import {
  createTestEnv,
  RecordingSendEmail,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { createTestTenantWithUser, uniqueId } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { RecordingJobsQueue, testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import {
  enqueueOutboxEmail,
  type OutboxRef,
  queueEmail,
  writeOutboxEmail,
} from '../../src/email/internal/outbox'
import { processJobsBatch } from '../../src/jobs/internal/consumer'
import { buildJobEnvelope, JobsQueueNotConfiguredError } from '../../src/jobs/internal/producer'
import {
  EMAIL_OUTBOX_CONTENT_DAYS,
  EMAIL_OUTBOX_RETENTION_DAYS,
  runPruneEmailOutbox,
} from '../../src/jobs/internal/scheduled'
import type { Logger } from '../../src/observability/logger'

const db = setupTestDatabase()
const DAY = 24 * 60 * 60 * 1000

function fakeLogger() {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log }
  return log as unknown as Logger
}

const recipient = () => `outbox_${uniqueId().toLowerCase()}@example.test`

function message(tenantId: string | null, to = recipient()) {
  return {
    to,
    subject: 'Hello',
    html: '<p>hello</p>',
    text: 'hello',
    link: 'http://localhost:3001/invite/tok',
    reason: 'outbox-test',
    tenantId,
  }
}

const rowOf = async (emailId: string) =>
  (await db.select().from(emailOutbox).where(eq(emailOutbox.id, emailId)))[0]

/** The envelope a ref's job would carry, built as `enqueueOutboxEmail` builds it. */
const jobFor = (ref: OutboxRef) =>
  buildJobEnvelope({
    type: 'email.send',
    payload: ref.tenantId
      ? { emailId: ref.emailId, tenantId: ref.tenantId }
      : { emailId: ref.emailId },
  })

/** Consume one body through the real consumer, with the Cloudflare sender recording. */
async function consume(body: unknown, overrides: Record<string, unknown> = {}) {
  const binding = new RecordingSendEmail()
  const env = createTestEnv({ EMAIL_SENDER: 'cloudflare', EMAIL: binding, ...overrides })
  const msg = {
    id: crypto.randomUUID(),
    timestamp: new Date(),
    body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }
  await processJobsBatch(
    { queue: 'rocketflare-jobs', messages: [msg], ackAll: vi.fn(), retryAll: vi.fn() } as never,
    {
      env,
      config: loadConfig(env),
      logger: fakeLogger(),
      platform: testPlatform(env),
      units: kit.units,
      contracts: kit.contracts,
      createDb: () => ({ db, close: async () => {} }),
    }
  )
  return { msg, binding }
}

describe('queueing an email', () => {
  it('writes the row and enqueues its id and tenant, never the message', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const jobs = new RecordingJobsQueue()
    const email = message(tenant.id)
    const ref = await queueEmail(db, jobs, email)
    expect(jobs.jobs).toHaveLength(1)
    expect(jobs.jobs[0]).toMatchObject({
      type: 'email.send',
      payload: { emailId: ref.emailId, tenantId: tenant.id },
    })
    expect(Object.keys(jobs.jobs[0]?.payload ?? {}).sort()).toEqual(['emailId', 'tenantId'])
    expect(JSON.stringify(jobs.jobs[0])).not.toContain(email.to)
    expect(await rowOf(ref.emailId)).toMatchObject({
      tenantId: tenant.id,
      reason: 'outbox-test',
      status: 'pending',
      recipient: email.to,
      subject: 'Hello',
      link: email.link,
      sentAt: null,
    })
  })

  it('a message for no organisation carries the id alone', async () => {
    const jobs = new RecordingJobsQueue()
    const ref = await queueEmail(db, jobs, message(null))
    expect(jobs.jobs[0]?.payload).toEqual({ emailId: ref.emailId })
    expect((await rowOf(ref.emailId))?.tenantId).toBeNull()
  })

  it('without JOBS_QUEUE it throws before writing anything', async () => {
    const email = message(null)
    await expect(queueEmail(db, null, email)).rejects.toBeInstanceOf(JobsQueueNotConfiguredError)
    const rows = await db.select().from(emailOutbox).where(eq(emailOutbox.recipient, email.to))
    expect(rows).toHaveLength(0)
  })

  it('enqueueOutboxEmail sends exactly the ref', async () => {
    const jobs = new RecordingJobsQueue()
    const emailId = crypto.randomUUID()
    await enqueueOutboxEmail(jobs, { emailId, tenantId: null })
    expect(jobs.jobs.map(j => j.payload)).toEqual([{ emailId }])
  })
})

describe('sending a queued email', () => {
  it('sends the row, settles it `sent` and clears the content, keeping reason and tenant', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const email = message(tenant.id)
    const ref = await writeOutboxEmail(db, email)
    const { msg, binding } = await consume(jobFor(ref))
    expect(msg.ack).toHaveBeenCalledTimes(1)
    expect(binding.sent).toMatchObject([{ to: email.to, subject: 'Hello' }])
    expect(await rowOf(ref.emailId)).toMatchObject({
      status: 'sent',
      tenantId: tenant.id,
      reason: 'outbox-test',
      recipient: null,
      subject: null,
      html: null,
      text: null,
      link: null,
      providerId: expect.any(String),
      sentAt: expect.any(Date),
    })
  })

  it('with no sender configured, logs it and settles the row `logged`', async () => {
    const ref = await writeOutboxEmail(db, message(null))
    const { msg } = await consume(jobFor(ref), { EMAIL_SENDER: 'resend', RESEND_API_KEY: '' })
    expect(msg.ack).toHaveBeenCalledTimes(1)
    expect(await rowOf(ref.emailId)).toMatchObject({ status: 'logged', recipient: null })
  })

  it('a redelivery after the send sends nothing again', async () => {
    const ref = await writeOutboxEmail(db, message(null))
    const first = await consume(jobFor(ref))
    expect(first.binding.sent).toHaveLength(1)
    const again = await consume(jobFor(ref))
    expect(again.msg.ack).toHaveBeenCalledTimes(1)
    expect(again.binding.sent).toHaveLength(0)
    expect((await rowOf(ref.emailId))?.status).toBe('sent')
  })

  it('a failed send retries and keeps the content for the retry', async () => {
    const email = message(null)
    const ref = await writeOutboxEmail(db, email)
    const binding = new RecordingSendEmail()
    binding.failWith = new Error('E_RATE_LIMIT_EXCEEDED')
    const { msg } = await consume(jobFor(ref), { EMAIL: binding })
    expect(msg.ack).not.toHaveBeenCalled()
    expect(msg.retry).toHaveBeenCalledTimes(1)
    expect(await rowOf(ref.emailId)).toMatchObject({ status: 'pending', recipient: email.to })
  })

  it('a job naming no row is acknowledged and sends nothing', async () => {
    const { msg, binding } = await consume(jobFor({ emailId: crypto.randomUUID(), tenantId: null }))
    expect(msg.ack).toHaveBeenCalledTimes(1)
    expect(msg.retry).not.toHaveBeenCalled()
    expect(binding.sent).toHaveLength(0)
  })

  it('a job never reads another organisation’s row, nor a no-tenant row under a tenant', async () => {
    const a = await createTestTenantWithUser(db, 'owner')
    const b = await createTestTenantWithUser(db, 'owner')
    const ofA = await writeOutboxEmail(db, message(a.tenant.id))
    const ofNone = await writeOutboxEmail(db, message(null))
    const attempts = [
      { emailId: ofA.emailId, tenantId: b.tenant.id },
      { emailId: ofA.emailId, tenantId: null },
      { emailId: ofNone.emailId, tenantId: b.tenant.id },
    ]
    for (const ref of attempts) {
      const { msg, binding } = await consume(jobFor(ref))
      expect(msg.ack, JSON.stringify(ref)).toHaveBeenCalledTimes(1)
      expect(binding.sent, JSON.stringify(ref)).toHaveLength(0)
    }
    expect((await rowOf(ofA.emailId))?.status).toBe('pending')
    expect((await rowOf(ofNone.emailId))?.status).toBe('pending')
  })

  it('a suspended organisation’s email is dropped: not sent, settled `dropped`, content cleared', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const ref = await writeOutboxEmail(db, message(tenant.id))
    // The status the admin console's suspension writes; its hooks are not what is under test.
    await db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, tenant.id))
    const { msg, binding } = await consume(jobFor(ref))
    expect(msg.ack).toHaveBeenCalledTimes(1)
    expect(binding.sent).toHaveLength(0)
    expect(await rowOf(ref.emailId)).toMatchObject({
      status: 'dropped',
      recipient: null,
      html: null,
      sentAt: expect.any(Date),
    })
  })

  it('deleting the organisation deletes its rows', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'owner')
    const ref = await writeOutboxEmail(db, message(tenant.id))
    await db.delete(tenants).where(eq(tenants.id, tenant.id))
    expect(await rowOf(ref.emailId)).toBeUndefined()
  })
})

describe('the nightly outbox prune', () => {
  const backdate = (emailId: string, days: number) =>
    db
      .update(emailOutbox)
      .set({ createdAt: new Date(Date.now() - days * DAY) })
      .where(eq(emailOutbox.id, emailId))

  it('expires unsent mail past the content window and deletes every row past retention', async () => {
    const stale = await writeOutboxEmail(db, message(null))
    const fresh = await writeOutboxEmail(db, message(null))
    const settledStale = await writeOutboxEmail(db, message(null))
    const old = await writeOutboxEmail(db, message(null))
    await consume(jobFor(settledStale))
    await backdate(stale.emailId, EMAIL_OUTBOX_CONTENT_DAYS + 1)
    await backdate(settledStale.emailId, EMAIL_OUTBOX_CONTENT_DAYS + 1)
    await backdate(old.emailId, EMAIL_OUTBOX_RETENTION_DAYS + 1)

    const result = await runPruneEmailOutbox(db)
    expect(result.expired).toBeGreaterThanOrEqual(1)
    expect(result.deleted).toBeGreaterThanOrEqual(1)

    expect(await rowOf(stale.emailId)).toMatchObject({
      status: 'expired',
      recipient: null,
      subject: null,
      html: null,
      text: null,
      link: null,
    })
    expect(await rowOf(fresh.emailId)).toMatchObject({ status: 'pending' })
    expect((await rowOf(fresh.emailId))?.recipient).not.toBeNull()
    expect((await rowOf(settledStale.emailId))?.status).toBe('sent')
    expect(await rowOf(old.emailId)).toBeUndefined()
  })

  it('an expired row is never sent afterwards', async () => {
    const ref = await writeOutboxEmail(db, message(null))
    await backdate(ref.emailId, EMAIL_OUTBOX_CONTENT_DAYS + 1)
    await runPruneEmailOutbox(db)
    const { msg, binding } = await consume(jobFor(ref))
    expect(msg.ack).toHaveBeenCalledTimes(1)
    expect(binding.sent).toHaveLength(0)
  })
})
