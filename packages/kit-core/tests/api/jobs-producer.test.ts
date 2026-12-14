/**
 * `JOBS_QUEUE` producer: `enqueueJob` stamps the envelope and the platform's producer validates it;
 * the invitation routes
 * (create / bulk / resend) write an `email_outbox` row and enqueue `email.send` with its id instead
 * of sending inline; the magic-link request
 * stays inline (a person is waiting) and enqueues nothing. Assertions run against the
 * `RecordingQueue` behind `stubs(env).queue`.
 */

import { emailOutbox, teamInvitations } from '@kit-app/db/schema'
import { jobEnvelopeSchema } from '@kit-app/shared/jobs'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import {
  createTestSession,
  createTestTenantWithUser,
  sessionCookieHeader,
  uniqueId,
} from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { json, request } from '@rocketflare/kit-testkit/fixtures/request'
import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import {
  buildJobEnvelope,
  enqueueJob,
  enqueueJobs,
  isJobsQueue,
  JobsQueueNotConfiguredError,
  jobsQueuePrefix,
} from '../../src/jobs/internal/producer'

const db = setupTestDatabase()
const TENANT = '11111111-1111-4111-8111-111111111111'
const newEmail = () => `job_${uniqueId().toLowerCase()}@example.test`

async function tenantWithOwner() {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  return {
    owner: user,
    tenant,
    cookie: sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
  }
}

type EmailJob = { type: string; payload: { emailId: string; tenantId?: string } }

/** The outbox row an `email.send` names. */
async function outboxRow(job: EmailJob | undefined) {
  const [row] = await db
    .select()
    .from(emailOutbox)
    .where(eq(emailOutbox.id, job?.payload.emailId ?? crypto.randomUUID()))
  return row
}

describe('enqueueJob / enqueueJobs', () => {
  /** The app's producer over a test env, and the binding fake it sends to. */
  const producer = () => {
    const env = createTestEnv()
    return { queue: testPlatform(env).jobs, recorded: stubs(env).queue }
  }

  it('validates the input and stamps id + enqueuedAt', async () => {
    const { queue, recorded } = producer()
    const before = Date.now()
    const job = await enqueueJob(queue, {
      type: 'tenant.purge',
      payload: { tenantId: TENANT, tenantSlug: 'gone' },
    })
    expect(job.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(Date.parse(job.enqueuedAt)).toBeGreaterThanOrEqual(before - 1000)
    expect(job.attempt).toBeUndefined()
    expect(recorded.messages).toHaveLength(1)
    expect(recorded.messages[0]?.body).toEqual(job)
    expect(recorded.messages[0]?.options).toBeUndefined()
    expect(jobEnvelopeSchema.parse(recorded.messages[0]?.body)).toEqual(job)
  })

  it('passes delaySeconds through and rejects an invalid payload without sending', async () => {
    const { queue, recorded } = producer()
    await enqueueJob(
      queue,
      { type: 'tenant.purge', payload: { tenantId: TENANT, tenantSlug: 'gone' } },
      { delaySeconds: 30 }
    )
    expect(recorded.messages[0]?.options).toEqual({ delaySeconds: 30 })

    await expect(
      enqueueJob(queue, {
        type: 'email.send',
        // @ts-expect-error — content, never an outbox id, on purpose
        payload: { to: 'a@example.test', subject: 's', html: '<p>x</p>', reason: 'test' },
      })
    ).rejects.toThrow()
    expect(recorded.messages).toHaveLength(1)
    // Stamping does not validate; the producer refuses the envelope before it reaches the queue.
    const unknown = buildJobEnvelope({ type: 'nope' } as never)
    expect(unknown.type).toBe('nope')
    await expect(queue?.send(unknown)).rejects.toThrow()
    expect(recorded.messages).toHaveLength(1)
  })

  it('a missing binding is a clear configuration error, never a silent drop', async () => {
    await expect(
      enqueueJob(undefined, {
        type: 'tenant.purge',
        payload: { tenantId: TENANT, tenantSlug: 'gone' },
      })
    ).rejects.toBeInstanceOf(JobsQueueNotConfiguredError)
    await expect(
      enqueueJobs(null, [
        { type: 'tenant.purge', payload: { tenantId: TENANT, tenantSlug: 'gone' } },
      ])
    ).rejects.toThrow(/JOBS_QUEUE/)
  })

  it('enqueueJobs chunks sendBatch at 100 and returns every envelope', async () => {
    const { queue, recorded } = producer()
    const batches = vi.spyOn(recorded, 'sendBatch')
    const jobs = await enqueueJobs(
      queue,
      Array.from({ length: 150 }, (_, i) => ({
        type: 'tenant.purge' as const,
        payload: { tenantId: TENANT, tenantSlug: `gone-${i}` },
      }))
    )
    expect(jobs).toHaveLength(150)
    expect(recorded.messages).toHaveLength(150)
    expect(batches.mock.calls.map(([messages]) => [...messages].length)).toEqual([100, 50])
    expect(new Set(jobs.map(j => j.id)).size).toBe(150)
  })

  it('isJobsQueue matches every environment of the queue by prefix', () => {
    const cfg = { APP_SLUG: 'rocketflare' }
    expect(jobsQueuePrefix(cfg)).toBe('rocketflare-jobs')
    expect(isJobsQueue('rocketflare-jobs', cfg)).toBe(true)
    expect(isJobsQueue('rocketflare-jobs-staging', cfg)).toBe(true)
    expect(isJobsQueue('rocketflare-jobs-dlq', cfg)).toBe(true)
    expect(isJobsQueue('other-queue', cfg)).toBe(false)
    expect(isJobsQueue('', cfg)).toBe(false)
    // Another app's slug is another app's queue.
    expect(isJobsQueue('rocketflare-jobs', { APP_SLUG: 'acme' })).toBe(false)
    expect(isJobsQueue('acme-jobs-staging', { APP_SLUG: 'acme' })).toBe(true)
  })
})

describe('invitation routes enqueue email.send', () => {
  it('POST /api/invitations → one email.send naming an outbox row with the accept link, tenant and reason', async () => {
    const { tenant, cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const email = newEmail()
    const res = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { env, json: { email, role: 'member' } }
    )
    expect(res.status).toBe(201)
    const { messages } = stubs(env).queue
    expect(messages).toHaveLength(1)
    const job = jobEnvelopeSchema.parse(messages[0]?.body)
    expect(job.type).toBe('email.send')
    if (job.type !== 'email.send') throw new Error('unreachable')
    // Ids only on the wire: the message is the row's.
    expect(Object.keys(job.payload).sort()).toEqual(['emailId', 'tenantId'])
    expect(job.payload.tenantId).toBe(tenant.id)
    const row = await outboxRow(job)
    expect(row).toMatchObject({
      recipient: email,
      tenantId: tenant.id,
      reason: 'invitation',
      status: 'pending',
    })
    expect(row?.subject).toContain(tenant.name)
    expect(row?.link).toMatch(/\/invite\/[A-Za-z0-9_-]+$/)
    expect(row?.html).toContain(row?.link ?? '')
  })

  it('a 409 (already invited) enqueues nothing', async () => {
    const { cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const email = newEmail()
    await request('/api/invitations', { method: 'POST', headers: cookie }, { env, json: { email } })
    stubs(env).queue.clear()
    const dup = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { env, json: { email } }
    )
    expect(dup.status).toBe(409)
    expect(stubs(env).queue.messages).toHaveLength(0)
  })

  it('POST /api/invitations/bulk → one email.send per distinct address', async () => {
    const { cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const a = newEmail()
    const b = newEmail()
    const res = await request(
      '/api/invitations/bulk',
      { method: 'POST', headers: cookie },
      { env, json: { emails: [a, b, a.toUpperCase()], role: 'member' } }
    )
    expect(res.status).toBe(200)
    const body = await json<{ results: { status: string }[] }>(res)
    expect(body.results.map(r => r.status)).toEqual(['invited', 'invited', 'skipped'])
    const jobs = stubs(env).queue.messages.map(m => m.body as EmailJob)
    expect(jobs.map(j => j.type)).toEqual(['email.send', 'email.send'])
    const rows = await Promise.all(jobs.map(outboxRow))
    expect(rows.map(r => r?.recipient).sort()).toEqual([a, b].sort())
  })

  it('POST /api/invitations/:id/resend → another email.send with a NEW link', async () => {
    const { cookie } = await tenantWithOwner()
    const env = createTestEnv()
    const created = await request(
      '/api/invitations',
      { method: 'POST', headers: cookie },
      { env, json: { email: newEmail() } }
    )
    const { id } = await json<{ id: string }>(created)
    const first = (await outboxRow(stubs(env).queue.messages[0]?.body as EmailJob | undefined))
      ?.link
    expect(first).toBeDefined()
    await db
      .update(teamInvitations)
      .set({ lastSentAt: new Date(Date.now() - 3_600_000) })
      .where(eq(teamInvitations.id, id))
    const res = await request(
      `/api/invitations/${id}/resend`,
      { method: 'POST', headers: cookie },
      { env }
    )
    expect(res.status).toBe(200)
    const jobs = stubs(env).queue.messages.map(m => m.body as EmailJob)
    expect(jobs).toHaveLength(2)
    expect(jobs[1]?.type).toBe('email.send')
    expect((await outboxRow(jobs[1]))?.link).not.toBe(first)
  })
})

describe('magic link stays inline', () => {
  it('POST /auth/magic-link/request enqueues nothing', async () => {
    const env = createTestEnv()
    const res = await request(
      '/auth/magic-link/request',
      { method: 'POST' },
      { env, json: { email: newEmail() } }
    )
    expect(res.status).toBe(202)
    expect(stubs(env).queue.messages).toHaveLength(0)
  })
})
