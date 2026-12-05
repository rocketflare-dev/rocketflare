/**
 * The jobs member of the platform seam, without a database: what is Cloudflare's alone — the
 * builder with and without the `JOBS_QUEUE` binding, Queues' 100-message `sendBatch` chunks — and
 * that every producer a caller is handed (the app's `kit.platform`, the test kit's
 * `testPlatform(env)` and `RecordingJobsQueue`, a plugin context's) carries the app's contracts;
 * and a source guard that the consumer and the producers stay platform-neutral — no
 * `cloudflare:workers` import and no Cloudflare queue type in the files the queue entry calls.
 * The capability's rules themselves are the conformance suite's
 * (`platform-jobs-conformance.test.ts`), run on Cloudflare and on the in-memory recorder.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Database } from '@rocketflare/kit-core/db/client'
import {
  buildJobEnvelope,
  enqueueJob,
  JobsQueueNotConfiguredError,
  requireJobsQueue,
} from '@rocketflare/kit-core/jobs/internal/producer'
import {
  jobsWithContracts,
  platformWithContracts,
  SEND_BATCH_LIMIT,
} from '@rocketflare/kit-core/jobs/validated-jobs'
import { createLogger } from '@rocketflare/kit-core/observability/logger'
import { systemActor } from '@rocketflare/kit-core/permissions/internal/system-actor'
import {
  EMPTY_PLATFORM,
  type JobSendRequest,
  type JobsQueue,
  type Platform,
  type ValidatedJobs,
} from '@rocketflare/kit-core/platform/types'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { jobCtx } from '@rocketflare/kit-sdk/jobs'
import { RecordingJobsQueue, testPlatform } from '@rocketflare/kit-testkit/fixtures/platform'
import { kitFile } from '@rocketflare/kit-tools/repository/kit-files'
import { contracts } from '@rocketflare/shared/contracts'
import ts from 'typescript6'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { ZodError } from 'zod'
import { loadConfig } from '@/config'
import { kit } from '@/kit'
import { cloudflareJobs } from '../../src/jobs'
import { cloudflarePlatform } from '../../src/platform'
import { createTestEnv, stubs } from '../../src/testing/internal/bindings'

const ping = (n: number) => ({
  type: 'email.send' as const,
  payload: { to: `p${n}@example.test`, subject: 'S', html: '<p>x</p>', reason: 'platform-jobs' },
})

/** A transport that records what reaches it, and how it was batched. */
function transport() {
  const batches: JobSendRequest[][] = []
  const queue: JobsQueue = {
    send: async () => {},
    sendBatch: async messages => {
      batches.push([...messages])
    },
  }
  return { queue, batches }
}

describe('Cloudflare: the jobs member', () => {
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

  it('hands Queues a batch in chunks of at most 100, its sendBatch limit', async () => {
    const t = transport()
    const jobs = jobsWithContracts(t.queue, contracts.jobs)
    const out = await jobs.sendBatch(
      Array.from({ length: 150 }, (_, i) => ({ body: buildJobEnvelope(ping(i)) }))
    )
    expect(t.batches.map(b => b.length)).toEqual([SEND_BATCH_LIMIT, 50])
    expect(t.batches.flat().map(m => m.body)).toEqual(out)
  })
})

/**
 * Where the app hands a producer out, it carries the app's contracts. What a producer does with
 * them is the conformance suite's (`platform-jobs-conformance.test.ts`).
 */
describe('the jobs capability carries the app’s contracts', () => {
  it('types a runtime’s raw transport apart from the producer a platform holds', () => {
    expectTypeOf<Platform['jobs']>().toEqualTypeOf<ValidatedJobs | null>()
    expectTypeOf<JobsQueue>().not.toExtend<ValidatedJobs>()
    expectTypeOf(cloudflarePlatform).returns.not.toExtend<Platform>()
    expectTypeOf<ReturnType<typeof kit.platform>>().toEqualTypeOf<Platform>()
  })

  const producers: Record<string, () => ValidatedJobs | null> = {
    'kit.platform': () => {
      const env = createTestEnv()
      return kit.platform(env, kit.config(env)).jobs
    },
    'testPlatform(env)': () => testPlatform(createTestEnv()).jobs,
    RecordingJobsQueue: () => new RecordingJobsQueue(),
    'a plugin context': () => {
      const env = createTestEnv()
      return jobCtx({
        db: {} as Database,
        env,
        config: loadConfig(env),
        logger: createLogger({ level: 'silent' }),
        platform: testPlatform(env),
        units: kit.units,
        contracts,
        actor: systemActor(KIT_UNIT_IDS.core),
      }).platform.jobs
    },
  }

  it.each(Object.keys(producers))('%s validates with the app’s job contracts', name => {
    expect((producers[name] as () => ValidatedJobs | null)()?.contracts).toBe(contracts.jobs)
  })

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
      actor: systemActor(KIT_UNIT_IDS.core),
    })
    await expect(
      ctx.enqueue({ type: 'nobody.declares-this', payload: {} } as never)
    ).rejects.toBeInstanceOf(ZodError)
    expect(stubs(env).queue.messages).toEqual([])
  })

  it('kit-core detail: parses once, a producer already holding these contracts is not wrapped again', async () => {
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

// ---- The neutral side never names a Cloudflare queue type ----------------------------------

const REPO = path.resolve(__dirname, '../../../..')

/**
 * What `queueHandler` (the Cloudflare entry) calls, and every producer that takes a queue:
 * repo-relative, by package and subpath (`packages/kit-tools/src/repository/kit-files.mjs`).
 */
const NEUTRAL_FILES = [
  kitFile('kit-core/platform/types'),
  kitFile('kit-core/platform/host'),
  kitFile('kit-core/jobs/internal/consumer'),
  // The job handlers, each in the area that owns its job.
  ...[
    'kit-core/activity/activity-record',
    'kit-core/email/email-send',
    'kit-core/events/event-deliver',
    'kit-core/org/tenant-purge',
    'kit-ai/chat/chat-compact',
    'kit-ai/knowledge/documents/document-contextualize',
    'kit-ai/knowledge/documents/document-convert',
    'kit-ai/knowledge/documents/document-index',
    'kit-ai/knowledge/documents/document-reembed',
    'kit-ai/knowledge/facts/knowledge-extract',
  ].map(key => kitFile(key)),
  kitFile('kit-core/jobs/internal/producer'),
  kitFile('kit-core/events/internal/emit'),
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
    readFileSync(path.join(REPO, file), 'utf8'),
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
    expect(referencesOf(kitFile('kit-platform-cloudflare/queue')).types).toContain('MessageBatch')
    expect(referencesOf(kitFile('kit-platform-cloudflare/jobs')).types).toContain('Queue')
  })

  it.each(NEUTRAL_FILES)(
    '%s imports no Workers module and names no Cloudflare queue type',
    file => {
      const { modules, types } = referencesOf(file)
      expect(modules.filter(m => m.startsWith('cloudflare:'))).toEqual([])
      // The Cloudflare implementation in place or as its package, by name or by a relative path.
      expect(
        modules.filter(m => /(^|\/)(platform\/cloudflare|kit-platform-cloudflare)(\/|$)/.test(m))
      ).toEqual([])
      expect(types.filter(t => CLOUDFLARE_TYPES.has(t))).toEqual([])
    }
  )
})
