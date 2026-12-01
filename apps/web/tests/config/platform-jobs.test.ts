/**
 * The jobs member of the platform seam, without a database: the Cloudflare builder with and
 * without the `JOBS_QUEUE` binding, the producer (`enqueueJob` / `enqueueJobs`) over the neutral
 * `RecordingJobsQueue`, and a source guard that the consumer and the producers stay platform-neutral
 * — no `cloudflare:workers` import and no Cloudflare queue type in the files the queue entry calls.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'
import {
  enqueueJob,
  enqueueJobs,
  JobsQueueNotConfiguredError,
  requireJobsQueue,
} from '@/api/services/jobs'
import { loadConfig } from '@/config'
import { cloudflareJobs } from '@/platform/cloudflare/jobs'
import { cloudflarePlatform } from '@/platform/cloudflare/platform'
import { EMPTY_PLATFORM } from '@/platform/types'
import { createTestEnv, stubs } from '../mocks/bindings'
import { RecordingJobsQueue } from '../mocks/jobs-queue'

const ping = (n: number) => ({
  type: 'email.send' as const,
  payload: { to: `p${n}@example.test`, subject: 'S', html: '<p>x</p>', reason: 'platform-jobs' },
})

describe('cloudflarePlatform: jobs', () => {
  it('is the JOBS_QUEUE binding itself, so a send reaches the queue the binding names', async () => {
    const env = createTestEnv()
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.jobs).toBe(env.JOBS_QUEUE)
    await enqueueJob(platform.jobs, ping(1), { delaySeconds: 30 })
    expect(stubs(env).queue.messages).toMatchObject([
      { body: { type: 'email.send' }, options: { delaySeconds: 30 } },
    ])
  })

  it('is null without the binding, and an enqueue through it throws the configuration error', async () => {
    const env = createTestEnv({ JOBS_QUEUE: undefined })
    const platform = cloudflarePlatform(env, loadConfig(env))
    expect(platform.jobs).toBeNull()
    expect(cloudflareJobs({})).toBeNull()
    expect(() => requireJobsQueue(platform.jobs)).toThrow(JobsQueueNotConfiguredError)
    await expect(enqueueJob(platform.jobs, ping(1))).rejects.toThrow(/JOBS_QUEUE/)
  })

  it('leaves the empty platform without a queue', () => {
    expect(EMPTY_PLATFORM.jobs).toBeNull()
  })
})

describe('the producer over a neutral queue', () => {
  it('stamps one envelope per send, with its delay', async () => {
    const queue = new RecordingJobsQueue()
    const job = await enqueueJob(queue, ping(1), { delaySeconds: 60 })
    expect(queue.sent).toEqual([{ body: job, delaySeconds: 60 }])
    expect(job).toMatchObject({ type: 'email.send', id: expect.any(String) })
  })

  it('sends in batches of at most 100, each message carrying the delay', async () => {
    const queue = new RecordingJobsQueue()
    let batches = 0
    const sendBatch = queue.sendBatch.bind(queue)
    queue.sendBatch = async (messages, options) => {
      batches++
      return sendBatch(messages, options)
    }
    const jobs = await enqueueJobs(
      queue,
      Array.from({ length: 150 }, (_, i) => ping(i)),
      { delaySeconds: 5 }
    )
    expect(batches).toBe(2)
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
