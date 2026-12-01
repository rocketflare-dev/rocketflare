/**
 * The jobs member of the platform seam, without a database: the Cloudflare builder with and
 * without the `JOBS_QUEUE` binding; the app's contracts on it (`ValidatedJobs`): every platform a
 * caller is handed — the app's `kit.platform`, the test kit's `testPlatform(env)` and
 * `RecordingJobsQueue`, a plugin context's — refuses an envelope outside the registered variants
 * before anything is sent; the producer (`enqueueJob` / `enqueueJobs`) over them; and a source
 * guard that the consumer and the producers stay platform-neutral — no `cloudflare:workers` import
 * and no Cloudflare queue type in the files the queue entry calls.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { contracts } from '@rocketflare/shared/contracts'
import { buildKitContracts } from '@rocketflare/shared/kit/contracts'
import type { JobEnvelope } from '@rocketflare/shared/kit/jobs'
import ts from 'typescript6'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { ZodError } from 'zod'
import {
  buildJobEnvelope,
  enqueueJob,
  enqueueJobs,
  JobsQueueNotConfiguredError,
  requireJobsQueue,
} from '@/api/services/jobs'
import { createLogger } from '@/api/utils/core/logger'
import { loadConfig } from '@/config'
import type { Database } from '@/db/client'
import { kit } from '@/kit'
import { cloudflareJobs } from '@/platform/cloudflare/jobs'
import { cloudflarePlatform } from '@/platform/cloudflare/platform'
import {
  EMPTY_PLATFORM,
  type JobSendRequest,
  type JobsQueue,
  type Platform,
  type ValidatedJobs,
} from '@/platform/types'
import { jobsWithContracts, platformWithContracts } from '@/platform/validated-jobs'
import { jobCtx } from '@/plugins/api/jobs'
import { RecordingJobsQueue, testPlatform } from '../helpers/platform'
import { createTestEnv, stubs } from '../mocks/bindings'

const ping = (n: number) => ({
  type: 'email.send' as const,
  payload: { to: `p${n}@example.test`, subject: 'S', html: '<p>x</p>', reason: 'platform-jobs' },
})

/** An envelope whose `type` no registered unit declares, stamped as a producer would. */
const outsider = () => buildJobEnvelope({ type: 'nobody.declares-this', payload: {} } as never)

/** A transport that records what reaches it, and how it was batched. */
function transport() {
  const sends: JobEnvelope[] = []
  const batches: JobSendRequest[][] = []
  const queue: JobsQueue = {
    send: async body => {
      sends.push(body)
    },
    sendBatch: async messages => {
      batches.push([...messages])
    },
  }
  return { queue, sends, batches }
}

describe('cloudflarePlatform: jobs', () => {
  it('is the JOBS_QUEUE binding itself, so a send reaches the queue the binding names', async () => {
    const env = createTestEnv()
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.jobs).toBe(env.JOBS_QUEUE)
    await enqueueJob(platformWithContracts(platform, contracts).jobs, ping(1), {
      delaySeconds: 30,
    })
    expect(stubs(env).queue.messages).toMatchObject([
      { body: { type: 'email.send' }, options: { delaySeconds: 30 } },
    ])
  })

  it('is null without the binding, and an enqueue through it throws the configuration error', async () => {
    const env = createTestEnv({ JOBS_QUEUE: undefined })
    const platform = testPlatform(env)
    expect(platform.jobs).toBeNull()
    expect(cloudflareJobs({})).toBeNull()
    expect(platformWithContracts(cloudflarePlatform(env, loadConfig(env)), contracts).jobs).toBe(
      null
    )
    expect(() => requireJobsQueue(platform.jobs)).toThrow(JobsQueueNotConfiguredError)
    await expect(enqueueJob(platform.jobs, ping(1))).rejects.toThrow(/JOBS_QUEUE/)
  })

  it('leaves the empty platform without a queue', () => {
    expect(EMPTY_PLATFORM.jobs).toBeNull()
  })
})

describe('the jobs capability carries the app’s contracts', () => {
  it('types a runtime’s raw transport apart from the producer a platform holds', () => {
    expectTypeOf<Platform['jobs']>().toEqualTypeOf<ValidatedJobs | null>()
    expectTypeOf<JobsQueue>().not.toExtend<ValidatedJobs>()
    expectTypeOf(cloudflarePlatform).returns.not.toExtend<Platform>()
    expectTypeOf<ReturnType<typeof kit.platform>>().toEqualTypeOf<Platform>()
  })

  const producers: Record<string, () => { jobs: ValidatedJobs | null; sent: () => unknown[] }> = {
    'kit.platform': () => {
      const env = createTestEnv()
      return {
        jobs: kit.platform(env, kit.config(env)).jobs,
        sent: () => stubs(env).queue.messages,
      }
    },
    'testPlatform(env)': () => {
      const env = createTestEnv()
      return { jobs: testPlatform(env).jobs, sent: () => stubs(env).queue.messages }
    },
    RecordingJobsQueue: () => {
      const jobs = new RecordingJobsQueue()
      return { jobs, sent: () => jobs.sent }
    },
    'a plugin context': () => {
      const env = createTestEnv()
      const ctx = jobCtx({
        db: {} as Database,
        env,
        config: loadConfig(env),
        logger: createLogger({ level: 'silent' }),
        platform: testPlatform(env),
        units: kit.units,
        contracts,
      })
      return { jobs: ctx.platform.jobs, sent: () => stubs(env).queue.messages }
    },
  }

  it.each(Object.keys(producers))(
    '%s refuses an envelope outside the registered variants',
    async name => {
      const { jobs, sent } = (producers[name] as () => ReturnType<(typeof producers)[string]>)()
      expect(jobs?.contracts).toBe(contracts.jobs)
      await expect(jobs?.send(outsider())).rejects.toBeInstanceOf(ZodError)
      await expect(
        jobs?.sendBatch([{ body: buildJobEnvelope(ping(1)) }, { body: outsider() }])
      ).rejects.toBeInstanceOf(ZodError)
      expect(sent()).toEqual([])
      await jobs?.send(buildJobEnvelope(ping(2)))
      expect(sent()).toHaveLength(1)
    }
  )

  it('refuses through a plugin context’s enqueue too', async () => {
    const env = createTestEnv()
    const ctx = jobCtx({
      db: {} as Database,
      env,
      config: loadConfig(env),
      logger: createLogger({ level: 'silent' }),
      platform: testPlatform(env),
      units: kit.units,
      contracts,
    })
    await expect(
      ctx.enqueue({ type: 'nobody.declares-this', payload: {} } as never)
    ).rejects.toBeInstanceOf(ZodError)
    expect(stubs(env).queue.messages).toEqual([])
  })

  it('parses with the contracts it was given, and only those', async () => {
    const t = transport()
    // Contracts built from no unit at all: the kit's core variants only.
    const coreOnly = jobsWithContracts(t.queue, buildKitContracts([] as const).jobs as never)
    const unitJob = buildJobEnvelope({
      type: 'example-feature.ping',
      payload: { tenantId: '7d8f8a1e-4a8b-4c7e-9d3f-0a1b2c3d4e5f' },
    })
    await expect(coreOnly.send(unitJob)).rejects.toBeInstanceOf(ZodError)
    await jobsWithContracts(t.queue, contracts.jobs).send(unitJob)
    expect(t.sends).toEqual([unitJob])
  })

  it('sends the parsed envelope, and answers it', async () => {
    const t = transport()
    const jobs = jobsWithContracts(t.queue, contracts.jobs)
    const stray = { ...buildJobEnvelope(ping(1)), stray: true } as unknown as JobEnvelope
    const sent = await jobs.send(stray)
    expect(sent).not.toHaveProperty('stray')
    expect(t.sends).toEqual([sent])
  })

  it('validates a batch whole, then sends it in chunks of 100 with each message’s delay', async () => {
    const t = transport()
    const jobs = jobsWithContracts(t.queue, contracts.jobs)
    const out = await jobs.sendBatch(
      Array.from({ length: 150 }, (_, i) => ({ body: buildJobEnvelope(ping(i)), delaySeconds: 7 }))
    )
    expect(t.batches.map(b => b.length)).toEqual([100, 50])
    expect(t.batches.flat().every(m => m.delaySeconds === 7)).toBe(true)
    expect(t.batches.flat().map(m => m.body)).toEqual(out)
  })

  it('parses once: a producer already holding these contracts is not wrapped again', async () => {
    const t = transport()
    const once = jobsWithContracts(t.queue, contracts.jobs)
    expect(jobsWithContracts(once, contracts.jobs)).toBe(once)
    const parse = vi.spyOn(contracts.jobs.jobEnvelopeSchema, 'parse')
    try {
      await platformWithContracts({ ...EMPTY_PLATFORM, jobs: once }, contracts).jobs?.send(
        buildJobEnvelope(ping(1))
      )
      expect(parse).toHaveBeenCalledTimes(1)
    } finally {
      parse.mockRestore()
    }
  })
})

describe('the producer over a neutral queue', () => {
  it('stamps one envelope per send, with its delay', async () => {
    const queue = new RecordingJobsQueue()
    const job = await enqueueJob(queue, ping(1), { delaySeconds: 60 })
    expect(queue.sent).toEqual([{ body: job, delaySeconds: 60 }])
    expect(job).toMatchObject({ type: 'email.send', id: expect.any(String) })
  })

  it('sends a batch of 150 as the envelopes it answers, each carrying the delay', async () => {
    const queue = new RecordingJobsQueue()
    const jobs = await enqueueJobs(
      queue,
      Array.from({ length: 150 }, (_, i) => ping(i)),
      { delaySeconds: 5 }
    )
    expect(queue.jobs).toEqual(jobs)
    expect(queue.sent.every(m => m.delaySeconds === 5)).toBe(true)
  })
})

// ---- The neutral side never names a Cloudflare queue type ----------------------------------

const SRC = path.resolve(__dirname, '../../src')

/** What `queueHandler` (the Cloudflare entry) calls, and every producer that takes a queue. */
const NEUTRAL_FILES = [
  'platform/types.ts',
  'platform/host.ts',
  'api/queues/jobs.ts',
  ...readdirSync(path.join(SRC, 'api/queues/handlers'))
    .filter(f => f.endsWith('.ts'))
    .map(f => `api/queues/handlers/${f}`),
  'api/services/jobs.ts',
  'api/services/events/emit.ts',
]

/** The Workers runtime's queue and invocation globals (`worker-configuration.d.ts`). */
const CLOUDFLARE_TYPES = new Set([
  'Queue',
  'MessageBatch',
  'Message',
  'MessageSendRequest',
  'QueueSendOptions',
  'QueueSendBatchOptions',
  'QueueRetryOptions',
  'ExecutionContext',
])

/** Every module specifier and every type name a file references, read from its AST. */
function referencesOf(file: string): { modules: string[]; types: string[] } {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(SRC, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const modules: string[] = []
  const types: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      modules.push(node.moduleSpecifier.text)
    }
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      types.push(node.typeName.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { modules, types }
}

describe('the jobs consumer and producers are platform-neutral', () => {
  it('the guard sees a Cloudflare type where there is one', () => {
    expect(referencesOf('platform/cloudflare/queue.ts').types).toContain('MessageBatch')
    expect(referencesOf('platform/cloudflare/jobs.ts').types).toContain('Queue')
  })

  it.each(NEUTRAL_FILES)(
    '%s imports no Workers module and names no Cloudflare queue type',
    file => {
      const { modules, types } = referencesOf(file)
      expect(modules.filter(m => m.startsWith('cloudflare:'))).toEqual([])
      expect(modules.filter(m => m.includes('platform/cloudflare'))).toEqual([])
      expect(types.filter(t => CLOUDFLARE_TYPES.has(t))).toEqual([])
    }
  )
})
