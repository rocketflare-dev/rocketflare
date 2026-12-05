/**
 * The CONFORMANCE suite for the jobs capability (`Platform.jobs`, a `ValidatedJobs`, and the
 * `JobBatch` its consumer is handed): one body, run against every implementation a runtime hands
 * in (`JobsImplementation`) — the Cloudflare one over its binding fakes, the in-memory recorder the
 * test kit hands tests, and any other runtime's. It imports no runtime and no app: the contracts
 * are its own, built from the kit's job variants and one probe unit.
 *
 * The contract, each rule one sentence. PROMISED rules are asserted below (their ids head the
 * tests); the rest are a runtime's detail, tested where that runtime is.
 *
 * Producer (`ValidatedJobs`):
 * - J1 PROMISED: `contracts` is the job contracts the producer was built with.
 * - J2 PROMISED: `send` parses its envelope against those contracts; one outside them (an
 *   unknown type, a known type with a bad payload, a missing envelope field) rejects with the
 *   schema's `ZodError` and nothing reaches the queue.
 * - J3 PROMISED: only the given contracts count: a variant another unit declares, absent from
 *   them, is refused.
 * - J4 PROMISED: `send` resolves to the PARSED envelope (unknown fields stripped), and the queue
 *   holds exactly that envelope.
 * - J5 PROMISED: `send`'s `delaySeconds` is the delay the message waits; none asked, none waited.
 * - J6 PROMISED: `sendBatch` parses every message before it sends any: one bad message rejects
 *   the call with a `ZodError` and nothing of the batch reaches the queue.
 * - J7 PROMISED: `sendBatch` resolves to the parsed envelopes in input order, and the queue holds
 *   exactly those (in no promised order).
 * - J8 PROMISED: in a batch each message keeps its own delay; the call's `delaySeconds` is the
 *   delay of a message without one, and a message's own delay wins over it.
 * - J9 PROMISED: a batch of any size is sent whole (250 here, past any transport's batch limit).
 * - J10 PROMISED: an empty batch resolves to `[]` and sends nothing.
 * - J11 PROMISED: a send is fixed when it resolves: mutating the envelope it answered changes
 *   neither what is queued nor what is delivered (a runtime serialises at send).
 * - J12 PROMISED: an envelope's `actor` stamp (who it is enqueued as: a person or a unit's system
 *   actor) is part of the envelope: the answer and the queue carry it as sent, and a malformed
 *   one is refused like any other field. The transport never writes or reads one; the kit's
 *   contexts stamp it, and its consumer resolves it.
 * - NOT PROMISED either way: deduplication. The envelope's `id` is the consumer's idempotency key;
 *   the same envelope sent twice may run twice.
 * - NOT PROMISED: delivery order (Cloudflare Queues has none), the `0–43200` delay range beyond
 *   being the caller's limit.
 *
 * Consumer (`JobBatch`, `JobMessage`), as the runtime hands what was sent to the consumer:
 * - D1 PROMISED: a delivered message's `body` deep-equals the envelope sent; its `id` is a
 *   non-empty string unique in the batch; `attempts` is 1 on the first delivery.
 * - D2 PROMISED: `ack()` settles a message as done, `retry({ delaySeconds })` as to be delivered
 *   again after that delay; each reaches the runtime.
 * - D3 PROMISED: `ackAll()` settles every message of the batch as done.
 * - D4 PROMISED: `queue` names the queue the batch came from (a non-empty string).
 * - D5 PROMISED: a delivered body carries the `actor` stamp it was sent with, and none when it was
 *   sent with none.
 * - PROMISED, NOT CHECKED HERE: delivery is at-least-once and a retried message comes back with
 *   `attempts` one higher. Neither fake redelivers; only a live runtime can show it.
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-jobs.test.ts`, "Cloudflare: …"): `platform.jobs` is
 * the `JOBS_QUEUE` binding itself, `null` without it; the validated producer hands the transport
 * chunks of at most 100 (Queues' `sendBatch` limit); the consumer is routed by the queue name's
 * `<slug>-jobs` prefix; retries stop after the toml's `max_retries` (then the dead-letter queue the
 * toml names); bodies are V8-serialised. The validated producer's own detail (kit-core): a producer
 * already holding the same contracts is not wrapped twice, so nothing is parsed twice.
 */
import { buildJobSchemas, type JobEnvelope } from '@rocketflare/kit-contracts/registry/jobs'
import type { JobBatch, ValidatedJobs } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { ZodError, z } from 'zod'
import { conformance } from '../index'

/** The contracts a producer validates against, as the interface names them. */
export type JobsContracts = ValidatedJobs['contracts']

/** One message as it waits on the runtime's queue. */
export interface QueuedJob {
  body: unknown
  /** The delay the runtime will hold it for; `0` when none was asked. */
  delaySeconds: number
}

/** How the consumer settled one delivered message, as the runtime recorded it. */
export type JobOutcome = { kind: 'ack' } | { kind: 'retry'; delaySeconds?: number }

/** What was sent, handed to a consumer as this runtime delivers it (the first delivery). */
export interface JobsDelivery {
  readonly batch: JobBatch
  /** How the consumer settled the message with this id; `undefined` while it has not. */
  outcome(messageId: string): JobOutcome | undefined
}

/** A fresh producer over an empty queue, and the probes the interface does not expose. */
export interface JobsInstance {
  readonly jobs: ValidatedJobs
  /** Every message on the queue (any order). */
  queued(): readonly QueuedJob[]
  /** Everything queued so far as one batch, delivered to a consumer. */
  deliver(): JobsDelivery
}

/** What a runtime hands the jobs suite. */
export interface JobsImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  /** A fresh producer validating against `contracts`, over an empty queue. */
  create(contracts: JobsContracts): JobsInstance
}

// ---- The suite's own contracts --------------------------------------------------------------

/** A unit declaring one job, so a producer built without it has something to refuse. */
const PROBE_UNIT = {
  id: 'probe',
  jobs: [
    z.object({
      type: z.literal('probe.ping'),
      payload: z.object({ n: z.number().int(), note: z.string().optional() }),
    }),
  ],
} as const

/** The kit's variants and the probe unit's; and the kit's alone. */
const WITH_PROBE = buildJobSchemas([PROBE_UNIT]) as unknown as JobsContracts
const KIT_ONLY = buildJobSchemas([]) as unknown as JobsContracts

/** A `probe.ping` envelope, stamped as a producer stamps one. */
function ping(n: number, extra: Record<string, unknown> = {}): JobEnvelope {
  return {
    type: 'probe.ping',
    payload: { n },
    id: crypto.randomUUID(),
    enqueuedAt: new Date().toISOString(),
    ...extra,
  } as unknown as JobEnvelope
}

const byId = (a: { id?: unknown }, b: { id?: unknown }) => String(a.id).localeCompare(String(b.id))
const bodies = (queued: readonly QueuedJob[]) => queued.map(m => m.body as JobEnvelope).sort(byId)

export const describeJobs = conformance(
  'platform:jobs',
  (implementation: JobsImplementation) => `jobs: ${implementation.name}`,
  implementation => {
    const create = (contracts: JobsContracts = WITH_PROBE) => implementation.create(contracts)

    // ---- Producer ----

    it('J1 holds the contracts it was built with', () => {
      expect(create(WITH_PROBE).jobs.contracts).toBe(WITH_PROBE)
      expect(create(KIT_ONLY).jobs.contracts).toBe(KIT_ONLY)
    })

    it('J2 refuses an envelope outside its contracts, and queues nothing', async () => {
      const { jobs, queued } = create()
      const refused = [
        { ...ping(1), type: 'nobody.declares-this' },
        { ...ping(1), payload: { n: 'one' } },
        { type: 'probe.ping', payload: { n: 1 }, enqueuedAt: new Date().toISOString() },
      ]
      for (const body of refused) {
        await expect(jobs.send(body as unknown as JobEnvelope)).rejects.toBeInstanceOf(ZodError)
      }
      expect(queued()).toEqual([])
    })

    it('J3 counts only the contracts it was given', async () => {
      const { jobs, queued } = create(KIT_ONLY)
      await expect(jobs.send(ping(1))).rejects.toBeInstanceOf(ZodError)
      expect(queued()).toEqual([])
    })

    it('J4 answers the parsed envelope, and queues exactly it', async () => {
      const { jobs, queued } = create()
      const sent = await jobs.send(ping(1, { stray: true }))
      expect(sent).not.toHaveProperty('stray')
      expect(sent).toMatchObject({ type: 'probe.ping', payload: { n: 1 } })
      expect(bodies(queued())).toEqual([sent])
    })

    it('J5 holds a sent message for the delay asked, and none without one', async () => {
      const { jobs, queued } = create()
      const late = await jobs.send(ping(1), { delaySeconds: 30 })
      const now = await jobs.send(ping(2))
      const delays = new Map(queued().map(m => [(m.body as JobEnvelope).id, m.delaySeconds]))
      expect(delays.get(late.id)).toBe(30)
      expect(delays.get(now.id)).toBe(0)
    })

    it('J6 parses a whole batch before sending any of it', async () => {
      const { jobs, queued } = create()
      const batch = [{ body: ping(1) }, { body: ping(2) }, { body: ping(3, { type: 'nope' }) }]
      await expect(jobs.sendBatch(batch)).rejects.toBeInstanceOf(ZodError)
      expect(queued()).toEqual([])
    })

    it('J7 answers a batch’s parsed envelopes in input order, and queues exactly those', async () => {
      const { jobs, queued } = create()
      const input = [ping(1, { stray: 1 }), ping(2), ping(3)]
      const sent = await jobs.sendBatch(input.map(body => ({ body })))
      expect(sent.map(e => e.id)).toEqual(input.map(e => e.id))
      expect(sent.every(e => !('stray' in e))).toBe(true)
      expect(bodies(queued())).toEqual([...sent].sort(byId))
    })

    it('J8 keeps each batch message’s own delay, the call’s for one without', async () => {
      const { jobs, queued } = create()
      const [own, defaulted, zero] = await jobs.sendBatch(
        [{ body: ping(1), delaySeconds: 7 }, { body: ping(2) }, { body: ping(3), delaySeconds: 0 }],
        { delaySeconds: 60 }
      )
      const plain = await jobs.sendBatch([{ body: ping(4) }])
      const delays = new Map(queued().map(m => [(m.body as JobEnvelope).id, m.delaySeconds]))
      expect(delays.get(own?.id as string)).toBe(7)
      expect(delays.get(defaulted?.id as string)).toBe(60)
      expect(delays.get(zero?.id as string)).toBe(0)
      expect(delays.get(plain[0]?.id as string)).toBe(0)
    })

    it('J9 sends a batch of any size whole', async () => {
      const { jobs, queued } = create()
      const sent = await jobs.sendBatch(Array.from({ length: 250 }, (_, i) => ({ body: ping(i) })))
      expect(sent).toHaveLength(250)
      expect(bodies(queued())).toEqual([...sent].sort(byId))
    })

    it('J10 sends nothing for an empty batch', async () => {
      const { jobs, queued } = create()
      expect(await jobs.sendBatch([])).toEqual([])
      expect(queued()).toEqual([])
    })

    it('J11 fixes a message when its send resolves', async () => {
      const { jobs, queued, deliver } = create()
      const one = await jobs.send(ping(1))
      const [two] = await jobs.sendBatch([{ body: ping(2) }])
      const before = structuredClone([one, two])
      ;(one.payload as unknown as { n: number }).n = 99
      ;(two?.payload as unknown as { n: number }).n = 99
      expect(bodies(queued())).toEqual([...before].sort(byId))
      expect(
        deliver()
          .batch.messages.map(m => m.body as JobEnvelope)
          .sort(byId)
      ).toEqual([...before].sort(byId))
    })

    it('J12 keeps an envelope’s actor stamp, and refuses a malformed one', async () => {
      const { jobs, queued } = create()
      const person = {
        kind: 'person',
        userId: crypto.randomUUID(),
        via: 'session',
        tenantId: crypto.randomUUID(),
      }
      const system = { kind: 'system', unit: 'probe' }
      const one = await jobs.send(ping(1, { actor: person }))
      const [two] = await jobs.sendBatch([{ body: ping(2, { actor: system }) }])
      expect(one.actor).toEqual(person)
      expect(two?.actor).toEqual(system)
      expect(bodies(queued())).toEqual([one, two].sort(byId))
      const malformed = ping(3, { actor: { kind: 'person', userId: 'nobody' } })
      await expect(jobs.send(malformed)).rejects.toBeInstanceOf(ZodError)
      expect(queued()).toHaveLength(2)
    })

    // ---- Consumer ----

    it('D1 delivers each envelope sent, once, with an id and attempts 1', async () => {
      const { jobs, deliver } = create()
      const sent = await jobs.sendBatch([{ body: ping(1) }, { body: ping(2) }])
      const { messages } = deliver().batch
      expect(messages.map(m => m.body as JobEnvelope).sort(byId)).toEqual([...sent].sort(byId))
      const ids = messages.map(m => m.id)
      expect(ids.every(id => typeof id === 'string' && id.length > 0)).toBe(true)
      expect(new Set(ids).size).toBe(ids.length)
      expect(messages.map(m => m.attempts)).toEqual([1, 1])
    })

    it('D2 settles a message by ack or by retry with its delay', async () => {
      const { jobs, deliver } = create()
      await jobs.sendBatch([{ body: ping(1) }, { body: ping(2) }, { body: ping(3) }])
      const delivery = deliver()
      const [acked, retried, plain] = delivery.batch.messages
      expect(delivery.outcome(acked?.id as string)).toBeUndefined()
      acked?.ack()
      retried?.retry({ delaySeconds: 120 })
      plain?.retry()
      expect(delivery.outcome(acked?.id as string)).toEqual({ kind: 'ack' })
      expect(delivery.outcome(retried?.id as string)).toEqual({ kind: 'retry', delaySeconds: 120 })
      expect(delivery.outcome(plain?.id as string)).toMatchObject({ kind: 'retry' })
      expect(delivery.outcome(plain?.id as string)).not.toHaveProperty('delaySeconds', 120)
    })

    it('D3 settles every message of the batch with ackAll', async () => {
      const { jobs, deliver } = create()
      await jobs.sendBatch([{ body: ping(1) }, { body: ping(2) }])
      const delivery = deliver()
      delivery.batch.ackAll()
      for (const message of delivery.batch.messages) {
        expect(delivery.outcome(message.id)).toEqual({ kind: 'ack' })
      }
    })

    it('D4 names the queue a batch came from', async () => {
      const { jobs, deliver } = create()
      await jobs.send(ping(1))
      const { queue } = deliver().batch
      expect(typeof queue).toBe('string')
      expect(queue.length).toBeGreaterThan(0)
    })

    it('D5 delivers each body with the stamp it was sent with, and none without one', async () => {
      const { jobs, deliver } = create()
      const stamp = { kind: 'system', unit: 'probe' }
      const [stamped, plain] = await jobs.sendBatch([
        { body: ping(1, { actor: stamp }) },
        { body: ping(2) },
      ])
      const byBody = new Map(
        deliver().batch.messages.map(m => [(m.body as JobEnvelope).id, m.body])
      )
      expect(byBody.get(stamped?.id as string)).toMatchObject({ actor: stamp })
      expect(byBody.get(plain?.id as string)).not.toHaveProperty('actor')
    })
  }
)
