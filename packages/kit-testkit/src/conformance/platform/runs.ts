/**
 * The CONFORMANCE suite for the durable-runs capability (`Platform.runs`, a `RunEngine`, and the
 * `Step` its body is handed): one body, run against every implementation a runtime hands in
 * (`RunsImplementation`) — the Cloudflare one (the Workflow binding, and the kit's step adapter
 * over the `WorkflowStep` Workflows hands a body) over its fakes, the in-memory engine the test kit
 * hands tests, and any other runtime's. It imports no runtime and no app: every body it runs is its
 * own, handed to the implementation's `create`.
 *
 * The contract, each rule one sentence, read from the interface and from what its callers rely
 * on: the run services (`enqueueRun`, `enqueueRunBatch`, `nudgeOrRestartInstance`, `reconcileRun`,
 * the cancel), the run's body (`claim` → `execute#N` → `resume#N` → `finish`) and a plugin's
 * workflow. PROMISED rules are asserted below (their ids head the tests); the rest are stated so
 * nobody adds them, or are a runtime's detail, tested where that runtime is.
 *
 * Engine (`RunEngine`, `RunInstance`):
 * - R1 PROMISED: `create({ id, params })` answers `{ id }` with that id, and the body runs with the
 *   params as they were at the call (mutating the object afterwards changes nothing it sees).
 * - R2 PROMISED: a second `create` with an id that exists rejects and leaves the instance as it
 *   was: its body is not started again (the restart walk `<runId>-r<n>` relies on it).
 * - R3 PROMISED: an id never created is not found: `get`, or the first call on the handle it
 *   answers, rejects with an Error whose message says so (`not_found`, `not found`, `does not
 *   exist`, `no such instance`), which `reconcileRun` reads as "nothing is running".
 * - R4 PROMISED: a handle addresses its own instance: an event sent to one wakes no other.
 * - R5 PROMISED: `status()` answers `complete` once the body returned, `errored` with the thrown
 *   error's `message` once it threw, `waiting` while it is parked on `waitForEvent`, `terminated`
 *   after `terminate()`; any other answer means still active (`queued`, `running`, …).
 * - R6 PROMISED: `sendEvent({ type, payload })` wakes an instance parked on a wait of that type:
 *   the wait answers the payload as it was at the send, and the body goes on. An event of another
 *   type wakes nothing.
 * - R7 PROMISED: `terminate()` stops the instance: it reads `terminated` and its body takes no
 *   further step, an event sent afterwards included.
 * - R8 PROMISED where `createBatch` exists (kit-only, optional): it answers `{ id }` per entry in
 *   input order and runs each body with its params; one id that exists fails the whole call and
 *   creates none of it.
 * - NOT PROMISED: an event sent before its wait (Cloudflare buffers it; OpenWorkflow drops it, and
 *   the body passes `arrived` for that engine, which a buffering one ignores); whether the body has
 *   begun when `create` resolves; `sendEvent` or `terminate` on an ended instance (callers ignore
 *   their failure); an id twice in one batch; a batch over 100; how long an ended instance stays
 *   addressable (Cloudflare: 3 or 30 days, then `not_found`, which the restart path absorbs); the
 *   error's `name`.
 * - PROMISED, NOT CHECKED HERE: an instance outlives the process that started it (a deploy, an
 *   eviction, another machine). The fakes live in one process; `evict` loses the invocation, never
 *   the record.
 *
 * Steps (`Step`), as a body sees them:
 * - T1 PROMISED: `do(name, fn)` answers what `fn` resolved to (a JSON value, deep-equal).
 * - T2 PROMISED (the replay rule): a step that completed is not run again when the body is
 *   replayed, after a wake or a lost invocation: its recorded result is answered instead, so every
 *   pass of the body sees the same value and `fn` ran once.
 * - T3 PROMISED: a step the invocation lost before it completed runs again (at least once): its
 *   second run's result is the one recorded, and the lost attempt's result reaches nothing.
 * - T4 PROMISED: a wait that returned is recorded like a step: a replay answers the same payload
 *   without a second event.
 * - T5 PROMISED: with `retries: { limit: n }` a throwing `fn` runs at most `n + 1` times; the first
 *   success is the answer; after `n + 1` failures the step rejects with an Error carrying the last
 *   failure's message.
 * - T6 PROMISED: with `timeout`, an attempt still pending when it passes fails as a throw does, and
 *   is retried within the limit.
 * - T7 PROMISED: `waitForEvent` with a `timeout` and no event rejects with an Error once it passes;
 *   a body that catches it goes on and can complete.
 * - NOT PROMISED: `sleep` (the neutral `Step` has none: a body that must pause waits for an event
 *   with a timeout); `isControlFlow` (an engine that parks by throwing defines it, and the body
 *   rethrows what it marks); a step without `retries` being retried or not (Cloudflare retries it 5
 *   times); a failed step being recorded; values beyond JSON (a `Date`, a `Map`) surviving a step;
 *   the same name twice in one run (Cloudflare answers the first call's result — every name in a
 *   loop carries its round); code OUTSIDE a step running once (a replay runs it again: a body keeps
 *   nothing but a step's result across a park).
 * - NOT PROMISED: what a deploy does to a parked instance beyond resuming it (Cloudflare resumes it
 *   on the newly deployed code); `Platform.versionId` is only the deployed version's id, which the
 *   kit records on a run.
 *
 * Cloudflare details (`packages/kit-platform-cloudflare/tests/config/platform-runs.test.ts`, "Cloudflare: …"): `platform.runs` is
 * the `AGENT_RUN_WORKFLOW` binding itself, `null` without it; `versionId` comes from
 * `CF_VERSION_METADATA`; the adapter (`cloudflareStep`) calls `do` as a method of the RPC stub;
 * Workflows' defaults (5 retries, 10 s exponential, a 10-minute attempt, a 24-hour wait);
 * `AGENT_RESUME_EVENT` matches Workflows' event-type pattern (`config/agent-interrupts.test.ts`).
 */

import type { RunEngine, Step } from '@rocketflare/kit-core/platform/types'
import { expect, it } from 'vitest'
import { conformance } from '../index'

/** A durable run's body, as the suite writes them: its params and its steps. */
export type RunBody = (params: unknown, step: Step) => Promise<unknown>

/** A fresh engine whose every instance runs one body, and the probes the interface hides. */
export interface RunsInstance {
  readonly runs: RunEngine
  /** Resolves once the instance has nothing in flight: parked on a wait, or ended. */
  settled(id: string): Promise<void>
  /**
   * The runtime loses the instance's current invocation (an eviction, a crash) and resumes it from
   * what it recorded: the body runs again from the top. Nothing on an ended instance.
   */
  evict(id: string): Promise<void>
}

/** What a runtime hands the runs suite. */
export interface RunsImplementation {
  /** The runtime's name, in the suite's title. */
  readonly name: string
  /** A fresh engine (no instances) running `body` for every instance it creates. */
  create(body: RunBody): RunsInstance
  /** Kit-only, optional: the same, its engine carrying `createBatch`. */
  createBatching?(body: RunBody): RunsInstance
}

/** What `isMissingInstanceError` (the run services) reads as "nothing is running". */
const NOT_FOUND = /not_found|not found|does not exist|no such instance/i

/** A promise and the function that settles it: what a test waits on instead of a time budget. */
function signal<T = void>() {
  let fire: (value: T) => void = () => {}
  const fired = new Promise<T>(resolve => {
    fire = resolve
  })
  return { fired, fire }
}

const statusOf = async (runs: RunEngine, id: string) => (await (await runs.get(id)).status()).status

export const describeRuns = conformance(
  'platform:runs',
  (implementation: RunsImplementation) => `runs: ${implementation.name}`,
  implementation => {
    const create = (body: RunBody) => implementation.create(body)

    // ---- Engine ----

    it('R1 starts an instance with the id given, its body handed the params as they were', async () => {
      const seen: unknown[] = []
      const { runs, settled } = create(async params => {
        seen.push(params)
      })
      const params = { runId: 'r1', tags: ['a'], n: 1 }
      const started = await runs.create({ id: 'r1', params })
      params.n = 2
      params.tags.push('b')
      expect(started.id).toBe('r1')
      await settled('r1')
      expect(seen).toEqual([{ runId: 'r1', tags: ['a'], n: 1 }])
    })

    it('R2 refuses a second instance with an id that exists, and leaves the first alone', async () => {
      let bodies = 0
      const { runs, settled } = create(async () => {
        bodies++
      })
      await runs.create({ id: 'r2', params: { n: 1 } })
      await settled('r2')
      await expect(runs.create({ id: 'r2', params: { n: 2 } })).rejects.toThrow()
      await settled('r2')
      expect(bodies).toBe(1)
      expect(await statusOf(runs, 'r2')).toBe('complete')
    })

    it('R3 does not find an id never created', async () => {
      const { runs } = create(async () => {})
      await expect(statusOf(runs, 'nobody')).rejects.toThrow(NOT_FOUND)
      const wake = async () => (await runs.get('nobody')).sendEvent({ type: 'go' })
      await expect(wake()).rejects.toThrow(NOT_FOUND)
    })

    it('R4 addresses each instance by its own handle', async () => {
      const woke: unknown[] = []
      const { runs, settled } = create(async (params, step) => {
        await step.waitForEvent('w', { type: 'go' })
        woke.push((params as { n: number }).n)
      })
      await runs.create({ id: 'r4a', params: { n: 1 } })
      await runs.create({ id: 'r4b', params: { n: 2 } })
      await Promise.all([settled('r4a'), settled('r4b')])
      await (await runs.get('r4a')).sendEvent({ type: 'go' })
      await settled('r4a')
      expect(woke).toEqual([1])
      expect(await statusOf(runs, 'r4a')).toBe('complete')
      expect(await statusOf(runs, 'r4b')).toBe('waiting')
    })

    it('R5 reads complete once the body returned', async () => {
      const { runs, settled } = create(async () => 'done')
      await runs.create({ id: 'r5', params: {} })
      await settled('r5')
      expect(await statusOf(runs, 'r5')).toBe('complete')
    })

    it('R5 reads errored, with the message, once the body threw', async () => {
      const { runs, settled } = create(async () => {
        throw new Error('the body broke')
      })
      await runs.create({ id: 'r5e', params: {} })
      await settled('r5e')
      const status = await (await runs.get('r5e')).status()
      expect(status.status).toBe('errored')
      expect(status.error?.message).toContain('the body broke')
    })

    it('R5 reads waiting while parked on a wait', async () => {
      const { runs, settled } = create(async (_, step) => {
        await step.waitForEvent('w', { type: 'go' })
      })
      await runs.create({ id: 'r5w', params: {} })
      await settled('r5w')
      expect(await statusOf(runs, 'r5w')).toBe('waiting')
    })

    it('R6 wakes a parked wait with the event of its type, and its payload as sent', async () => {
      const seen: unknown[] = []
      const { runs, settled } = create(async (_, step) => {
        seen.push(await step.waitForEvent('w', { type: 'go' }))
      })
      await runs.create({ id: 'r6', params: {} })
      await settled('r6')
      const handle = await runs.get('r6')
      await handle.sendEvent({ type: 'other', payload: { wrong: true } })
      await settled('r6')
      expect(await statusOf(runs, 'r6')).toBe('waiting')
      expect(seen).toEqual([])
      const payload = { interruptId: 'i1', list: [1] }
      await handle.sendEvent({ type: 'go', payload })
      payload.list.push(2)
      await settled('r6')
      expect(await statusOf(runs, 'r6')).toBe('complete')
      expect(seen.at(-1)).toEqual({ interruptId: 'i1', list: [1] })
    })

    it('R7 stops a terminated instance: terminated, and no further step', async () => {
      const after: string[] = []
      const { runs, settled } = create(async (_, step) => {
        await step.waitForEvent('w', { type: 'go' })
        after.push(await step.do('next', async () => 'ran'))
      })
      await runs.create({ id: 'r7', params: {} })
      await settled('r7')
      const handle = await runs.get('r7')
      await handle.terminate()
      expect(await statusOf(runs, 'r7')).toBe('terminated')
      await handle.sendEvent({ type: 'go' }).catch(() => {})
      await settled('r7')
      expect(after).toEqual([])
      expect(await statusOf(runs, 'r7')).toBe('terminated')
    })

    if (implementation.createBatching) {
      const createBatching = implementation.createBatching.bind(implementation)

      it('R8 starts a batch in order, each with its params; an existing id fails all of it', async () => {
        const seen: unknown[] = []
        const { runs, settled } = createBatching(async params => {
          seen.push(params)
        })
        expect(runs.createBatch).toBeTypeOf('function')
        const batch = (ids: string[]) =>
          runs.createBatch?.(ids.map(id => ({ id, params: { id } }))) ?? Promise.resolve([])
        const started = await batch(['b1', 'b2', 'b3'])
        expect(started.map(s => s.id)).toEqual(['b1', 'b2', 'b3'])
        await Promise.all(['b1', 'b2', 'b3'].map(id => settled(id)))
        expect(seen).toEqual(expect.arrayContaining([{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }]))
        expect(seen).toHaveLength(3)

        await expect(batch(['b4', 'b2', 'b5'])).rejects.toThrow()
        await expect(statusOf(runs, 'b4')).rejects.toThrow(NOT_FOUND)
        await expect(statusOf(runs, 'b5')).rejects.toThrow(NOT_FOUND)
        expect(seen).toHaveLength(3)
        expect((await batch(['b4', 'b5'])).map(s => s.id)).toEqual(['b4', 'b5'])
      })
    }

    // ---- Steps ----

    it('T1 answers what the step resolved to', async () => {
      const seen: unknown[] = []
      const value = { n: 1, list: [1, 'two', null], nested: { ok: true }, text: 'é' }
      const { runs, settled } = create(async (_, step) => {
        seen.push(await step.do('a', async () => value))
        seen.push(await step.do('b', { retries: { limit: 1, delay: 1 } }, async () => 2))
      })
      await runs.create({ id: 't1', params: {} })
      await settled('t1')
      expect(seen).toEqual([value, 2])
    })

    it('T2 replays a completed step’s result, and never runs it again', async () => {
      let ranA = 0
      let ranB = 0
      const seenA: unknown[] = []
      const seenB: unknown[] = []
      const { runs, settled, evict } = create(async (_, step) => {
        const a = await step.do('a', async () => ({ run: ++ranA }))
        seenA.push(a)
        await step.waitForEvent('w', { type: 'go' })
        seenB.push(await step.do('b', async () => a.run + 10 + ranB++))
      })
      await runs.create({ id: 't2', params: {} })
      await settled('t2')
      await evict('t2')
      await settled('t2')
      expect(await statusOf(runs, 't2')).toBe('waiting')
      await (await runs.get('t2')).sendEvent({ type: 'go' })
      await settled('t2')
      expect(await statusOf(runs, 't2')).toBe('complete')
      expect(ranA).toBe(1)
      expect(ranB).toBe(1)
      expect(seenA.length).toBeGreaterThanOrEqual(2)
      expect(new Set(seenA.map(a => JSON.stringify(a)))).toEqual(new Set(['{"run":1}']))
      expect(seenB).toEqual([11])
    })

    it('T3 runs a step the invocation lost before it completed again, and keeps that run', async () => {
      const entered = signal()
      const release = signal()
      let calls = 0
      const seen: unknown[] = []
      const done = signal()
      const { runs, settled, evict } = create(async (_, step) => {
        seen.push(
          await step.do('a', async () => {
            calls++
            if (calls === 1) {
              entered.fire()
              await release.fired
              return 'lost'
            }
            return 'kept'
          })
        )
        done.fire()
      })
      await runs.create({ id: 't3', params: {} })
      await entered.fired
      await evict('t3')
      await done.fired
      await settled('t3')
      release.fire()
      await new Promise(resolve => setImmediate(resolve))
      expect(calls).toBe(2)
      expect(seen).toEqual(['kept'])
      expect(await statusOf(runs, 't3')).toBe('complete')
    })

    it('T4 replays a wait that returned, with no second event', async () => {
      const seen: unknown[] = []
      const { runs, settled, evict } = create(async (_, step) => {
        seen.push(await step.waitForEvent('w', { type: 'go' }))
        await step.waitForEvent('w2', { type: 'end' })
      })
      await runs.create({ id: 't4', params: {} })
      await settled('t4')
      await (await runs.get('t4')).sendEvent({ type: 'go', payload: { x: 1 } })
      await settled('t4')
      await evict('t4')
      await settled('t4')
      expect(await statusOf(runs, 't4')).toBe('waiting')
      expect(seen.length).toBeGreaterThanOrEqual(2)
      expect(seen.every(p => JSON.stringify(p) === '{"x":1}')).toBe(true)
    })

    it('T5 retries a throwing step up to its limit, then rejects with its last failure', async () => {
      let calls = 0
      const caught: string[] = []
      const { runs, settled } = create(async (_, step) => {
        try {
          await step.do('a', { retries: { limit: 2, delay: 1 } }, async () => {
            calls++
            throw new Error(`failure ${calls}`)
          })
        } catch (err) {
          caught.push((err as Error).message)
        }
      })
      await runs.create({ id: 't5', params: {} })
      await settled('t5')
      expect(calls).toBe(3)
      expect(caught).toHaveLength(1)
      expect(caught[0]).toContain('failure 3')
      expect(await statusOf(runs, 't5')).toBe('complete')
    })

    it('T5 answers the first attempt that succeeds', async () => {
      let calls = 0
      const seen: unknown[] = []
      const { runs, settled } = create(async (_, step) => {
        seen.push(
          await step.do('a', { retries: { limit: 3, delay: 1 } }, async () => {
            calls++
            if (calls < 2) throw new Error('not yet')
            return `attempt ${calls}`
          })
        )
      })
      await runs.create({ id: 't5s', params: {} })
      await settled('t5s')
      expect(calls).toBe(2)
      expect(seen).toEqual(['attempt 2'])
    })

    it('T6 fails an attempt still pending past its timeout, and retries it', async () => {
      let calls = 0
      const seen: unknown[] = []
      const { runs, settled } = create(async (_, step) => {
        seen.push(
          await step.do('a', { retries: { limit: 1, delay: 1 }, timeout: 10 }, async () => {
            calls++
            if (calls === 1) return new Promise<string>(() => {})
            return 'second'
          })
        )
      })
      await runs.create({ id: 't6', params: {} })
      await settled('t6')
      expect(calls).toBe(2)
      expect(seen).toEqual(['second'])
    })

    it('T7 rejects a wait whose timeout passes with no event; the body may go on', async () => {
      const caught: boolean[] = []
      const done = signal()
      const { runs, settled } = create(async (_, step) => {
        try {
          await step.waitForEvent('w', { type: 'go', timeout: 10 })
        } catch (err) {
          caught.push(err instanceof Error)
        }
        await step.do('after', async () => 'x')
        done.fire()
      })
      await runs.create({ id: 't7', params: {} })
      await done.fired
      await settled('t7')
      expect(caught).toEqual([true])
      expect(await statusOf(runs, 't7')).toBe('complete')
    })
  }
)
