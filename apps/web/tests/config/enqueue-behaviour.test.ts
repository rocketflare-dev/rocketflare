/**
 * What an enqueue does, pinned through the queues a caller is really handed (the platform the app
 * builds over a test env, and the neutral recorder): which fields are validated and kept, the
 * envelope stamped, what a bad input does and what it leaves behind, delays, batches, and that an
 * enqueue has no idempotency of its own. Written before the validation moved into the jobs
 * capability, so the move changes none of it.
 */
import { buildJobSchemas } from '@rocketflare/kit-contracts/registry/jobs'
import {
  enqueueJob,
  enqueueJobs,
  JobsQueueNotConfiguredError,
} from '@rocketflare/kit-core/jobs/internal/producer'
import type { JobContracts } from '@rocketflare/kit-core/platform/types'
import {
  createTestEnv,
  stubs,
} from '@rocketflare/kit-platform-cloudflare/testing/internal/bindings'
import { sharedUnits } from '@rocketflare/shared/units'
import { describe, expect, it } from 'vitest'
import { ZodError, z } from 'zod'
import { RecordingJobsQueue, testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { testApp } from '@rocketflare/kit-testkit/fixtures/test-app'

const TENANT = '7d8f8a1e-4a8b-4c7e-9d3f-0a1b2c3d4e5f'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const email = (n = 1) => ({
  type: 'email.send' as const,
  payload: { to: `p${n}@example.test`, subject: 'S', html: '<p>x</p>', reason: 'pin' },
})

/** A recorder and the platform over a test env: every enqueue below runs against both. */
const queues = {
  'the platform the app builds': () => {
    const env = createTestEnv()
    const jobs = testPlatform(env).jobs
    return { jobs, sent: () => stubs(env).queue.messages.map(m => m.body) }
  },
  'the neutral recorder': () => {
    const jobs = new RecordingJobsQueue()
    return { jobs, sent: () => jobs.jobs as unknown[] }
  },
}

describe.each(Object.entries(queues))('enqueueJob through %s', (_name, make) => {
  it('sends exactly the envelope it returns: the input, an id and an enqueue time', async () => {
    const { jobs, sent } = make()
    const before = Date.now()
    const job = await enqueueJob(jobs, email())
    expect(Object.keys(job).sort()).toEqual(['enqueuedAt', 'id', 'payload', 'type'])
    expect(job.id).toMatch(UUID)
    expect(Date.parse(job.enqueuedAt)).toBeGreaterThanOrEqual(before - 1)
    expect(job.payload).toEqual(email().payload)
    expect(sent()).toEqual([job])
  })

  it('drops keys no variant declares, and never carries a caller’s id, time or attempt', async () => {
    const { jobs, sent } = make()
    const input = {
      ...email(),
      extra: 1,
      id: '00000000-0000-4000-8000-000000000000',
      enqueuedAt: '2000-01-01T00:00:00.000Z',
      attempt: 3,
      payload: { ...email().payload, stray: true },
    }
    const job = await enqueueJob(jobs, input as never)
    expect(Object.keys(job).sort()).toEqual(['enqueuedAt', 'id', 'payload', 'type'])
    expect(job.id).not.toBe(input.id)
    expect(job.enqueuedAt).not.toBe(input.enqueuedAt)
    expect(job.payload).toEqual(email().payload)
    expect(sent()).toEqual([job])
  })

  it('refuses a bad payload with the schema’s issues, and sends nothing', async () => {
    const { jobs, sent } = make()
    const bad = { type: 'email.send', payload: { ...email().payload, to: 'not-an-email' } }
    const error = await enqueueJob(jobs, bad as never).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ZodError)
    expect((error as ZodError).issues.map(i => ({ code: i.code, path: i.path }))).toEqual([
      { code: 'invalid_format', path: ['payload', 'to'] },
    ])
    expect(sent()).toEqual([])
  })

  it('refuses a type no unit declares, at the discriminator, and sends nothing', async () => {
    const { jobs, sent } = make()
    const error = await enqueueJob(jobs, { type: 'no.such-job', payload: {} } as never).catch(
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(ZodError)
    expect((error as ZodError).issues.map(i => ({ code: i.code, path: i.path }))).toEqual([
      { code: 'invalid_union', path: ['type'] },
    ])
    expect(sent()).toEqual([])
  })

  it('has no idempotency of its own: the same input twice is two jobs', async () => {
    const { jobs, sent } = make()
    const a = await enqueueJob(jobs, email())
    const b = await enqueueJob(jobs, email())
    expect(a.id).not.toBe(b.id)
    expect(sent()).toEqual([a, b])
  })

  it('sends a batch as the envelopes it returns, in order', async () => {
    const { jobs, sent } = make()
    const out = await enqueueJobs(jobs, [email(1), email(2), email(3)])
    expect(out.map(j => j.payload)).toEqual([1, 2, 3].map(n => email(n).payload))
    expect(new Set(out.map(j => j.id)).size).toBe(3)
    expect(sent()).toEqual(out)
  })

  it('validates a whole batch before sending any of it', async () => {
    const { jobs, sent } = make()
    const inputs = [
      ...Array.from({ length: 150 }, (_, i) => email(i)),
      { type: 'email.send', payload: { reason: 'pin' } },
    ]
    await expect(enqueueJobs(jobs, inputs as never)).rejects.toBeInstanceOf(ZodError)
    expect(sent()).toEqual([])
  })

  it('sends nothing for an empty batch', async () => {
    const { jobs, sent } = make()
    expect(await enqueueJobs(jobs, [])).toEqual([])
    expect(sent()).toEqual([])
  })
})

describe('delays', () => {
  it('passes a delay to a send, and no options without one', async () => {
    const env = createTestEnv()
    const jobs = testPlatform(env).jobs
    await enqueueJob(jobs, email(1), { delaySeconds: 30 })
    await enqueueJob(jobs, email(2))
    await enqueueJob(jobs, email(3), { delaySeconds: 0 })
    expect(stubs(env).queue.messages.map(m => m.options)).toEqual([
      { delaySeconds: 30 },
      undefined,
      undefined,
    ])
  })

  it('gives every message of a batch the delay, and none without one', async () => {
    const delayed = new RecordingJobsQueue()
    await enqueueJobs(delayed, [email(1), email(2)], { delaySeconds: 5 })
    expect(delayed.sent.map(m => m.delaySeconds)).toEqual([5, 5])
    const plain = new RecordingJobsQueue()
    await enqueueJobs(plain, [email(1)])
    expect(plain.sent).toEqual([{ body: plain.jobs[0] }])
  })
})

describe('without a queue', () => {
  it('throws the configuration error before it looks at the input', async () => {
    const env = createTestEnv({ JOBS_QUEUE: undefined })
    const jobs = testPlatform(env).jobs
    await expect(enqueueJob(jobs, { type: 'nope' } as never)).rejects.toBeInstanceOf(
      JobsQueueNotConfiguredError
    )
    await expect(enqueueJobs(jobs, [{ type: 'nope' }] as never)).rejects.toBeInstanceOf(
      JobsQueueNotConfiguredError
    )
  })
})

/**
 * A unit's own job variant, without naming any particular unit: an app may have removed every
 * plugin and domain the kit ships. One fixture unit proves a variant it declares is accepted, and
 * the contracts the app builds carry every installed unit's types.
 */
describe('a unit’s own job variant', () => {
  const fixtureUnit = {
    id: 'fixture',
    jobs: [
      z.object({
        type: z.literal('fixture.ping'),
        payload: z.object({ tenantId: z.string().uuid() }),
      }),
    ],
  } as const

  it('is accepted by a queue over contracts that carry the unit', async () => {
    const jobs = new RecordingJobsQueue(buildJobSchemas([fixtureUnit]) as unknown as JobContracts)
    const job = await enqueueJob(jobs, {
      type: 'fixture.ping',
      payload: { tenantId: TENANT },
    } as never)
    expect(job.type).toBe('fixture.ping')
    expect(jobs.jobs).toEqual([job])
  })

  it('is in the contracts the app builds, for every installed unit', () => {
    const declared = sharedUnits.flatMap(unit =>
      (unit.jobs ?? []).map(j => String((j.shape.type as unknown as { value: unknown }).value))
    )
    expect(testApp().kit.contracts.jobs.JOB_TYPES).toEqual(expect.arrayContaining(declared))
  })
})
