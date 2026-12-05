/**
 * A neutral `RunEngine` (`src/platform/types.ts`) that records what it was asked — the fake for
 * tests of the run services (start, wake, cancel, reconcile), which never need a Workflow binding.
 * `created` holds every instance in call order, `events` every `sendEvent`, `terminated` every
 * forced cancel, `statusCalls` every `status()`. Params and payloads are recorded as copies taken
 * at the call, as a runtime serialises them.
 *
 * It is also a durable engine once a test hands it the run's body (`serve(body)`): every `create`
 * then RUNS the body with a `Step` over a journal, and replays as a durable engine does. A wait with
 * no event parks the instance (`waiting`); the event re-invokes the body FROM THE TOP, each step it
 * completed answering its recorded result without running again; `evict(id)` does the same with no
 * event, as a lost invocation does. `settled(id)` waits until nothing is in flight. The rules it
 * shares with every runtime's engine are the platform conformance suite's
 * (`@testkit/conformance/platform/runs`).
 */
import type { Duration, RunEngine, Step, StepOptions } from '../../platform/types'

export interface RecordedWorkflowInstance {
  id: string
  params: unknown
}

/** What `instance.status()` answers — the shape of the platform's `InstanceStatus`. */
export interface FakeInstanceStatus {
  status:
    | 'queued'
    | 'running'
    | 'paused'
    | 'errored'
    | 'terminated'
    | 'complete'
    | 'waiting'
    | 'waitingForPause'
    | 'unknown'
  error?: { name: string; message: string }
  output?: unknown
}

/** What `instance.sendEvent()` was called with — the resume nudge of a parked run. */
export interface RecordedWorkflowEvent {
  instanceId: string
  type: string
  payload: unknown
}

/**
 * A recording `RunEngine`: `create()` records `{ id, params }` and
 * answers an instance whose `status()` is whatever `setStatus(id, …)` said (default `running`);
 * a second `create` with the same id throws like the platform; `get()` throws `instance.not_found`
 * for an id never created unless a status was pre-seeded for it. Unless the engine was `serve`d a
 * body, nothing runs — tests drive the run body (or the Workflow class) directly with a fake step.
 * It is also the `AGENT_RUN_WORKFLOW` binding fake (`RecordingWorkflow` in
 * `@rocketflare/kit-platform-cloudflare/testing/internal/bindings`): the binding has the
 * `RunEngine` shape, so the platform's `runs` over a test env IS this object.
 *
 * `sendEvent` RECORDS rather than no-ops, because the resume path is a behaviour worth asserting
 * ("the parked instance was woken, with this interrupt id"), and `notFoundOnSendEvent` makes it
 * throw the platform's own error so a test can drive the restart fallback — the branch that stops
 * an answered run hanging forever when its instance is gone (T4/T5).
 */
export class RecordingRunEngine implements RunEngine {
  readonly created: RecordedWorkflowInstance[] = []
  readonly statuses = new Map<string, FakeInstanceStatus>()
  /** Instance ids a forced cancel terminated, in order. */
  readonly terminated: string[] = []
  /** Every `sendEvent` that was delivered, in order. */
  readonly events: RecordedWorkflowEvent[] = []
  /** Instance ids `status()` was asked about, in order — the spy for "reconcile ran exactly once". */
  readonly statusCalls: string[] = []
  /** Make `sendEvent` fail the way a retention-expired or dev-restarted instance does. */
  notFoundOnSendEvent = false
  defaultStatus: FakeInstanceStatus = { status: 'running' }
  /** The size of every `createBatch()` call that landed, in order. */
  readonly batches: number[] = []
  /**
   * Fail one instance's creation — consulted by `create()` AND, for every member, by
   * `createBatch()`, which then fails WHOLE like the platform's (one bad id, nothing created).
   */
  failCreate: ((options: { id: string; params?: unknown }) => boolean) | null = null

  /** The body every created instance runs, once `serve` was called; `null` = nothing runs. */
  private body: ((params: unknown, invocation: RunInvocation) => Promise<unknown>) | null = null
  private readonly served = new Map<string, ServedInstance>()

  /**
   * Make this a durable engine: every instance created from now on RUNS `body`, its `Step` built
   * over the instance's journal by `stepOf` (the neutral {@link invocationStep} by default; a
   * runtime's adapter builds its own step type over the same journal). Answers the engine.
   */
  serve<Params>(
    body: (params: Params, step: Step, instanceId: string) => Promise<unknown>,
    stepOf: (invocation: RunInvocation) => Step = invocationStep
  ): this {
    this.body = (params, invocation) =>
      body(params as Params, stepOf(invocation), invocation.instanceId)
    return this
  }

  /** Resolves once a served instance has nothing in flight: parked on a wait, or ended. */
  async settled(id: string): Promise<void> {
    await this.servedInstance(id).settled()
  }

  /**
   * The runtime loses a served instance's invocation (an eviction, a crash, a deploy) and resumes
   * it: the body runs again from the top, each step it completed answering its recorded result,
   * and whatever the lost invocation was still doing never settles. Nothing on an ended instance.
   */
  async evict(id: string): Promise<void> {
    this.servedInstance(id).resume()
  }

  /** The step names a served instance ran (a replayed step is not run again), in order. */
  stepsRun(id: string): readonly string[] {
    return [...this.servedInstance(id).ran]
  }

  /** How many times a served instance's body was invoked: 1, plus one per replay. */
  invocations(id: string): number {
    return this.servedInstance(id).invocations
  }

  private servedInstance(id: string): ServedInstance {
    const instance = this.served.get(id)
    if (!instance) throw new Error(`RecordingRunEngine: ${id} is not a served instance`)
    return instance
  }

  private start(id: string, params: unknown): void {
    if (!this.body) return
    const instance = new ServedInstance(id, structuredClone(params), this.body)
    this.served.set(id, instance)
    instance.resume()
  }

  async create(options: { id?: string; params?: unknown } = {}) {
    const id = options.id ?? crypto.randomUUID()
    if (this.created.some(c => c.id === id)) {
      throw new Error(`instance.already_exists: an instance with id ${id} already exists`)
    }
    if (this.failCreate?.({ id, params: options.params })) {
      throw new Error(`workflow.internal_error: could not create ${id}`)
    }
    this.created.push({ id, params: structuredClone(options.params) })
    this.start(id, options.params)
    return this.instance(id)
  }

  async createBatch(batch: { id: string; params?: unknown }[]) {
    for (const options of batch) {
      if (this.created.some(c => c.id === options.id)) {
        throw new Error(`instance.already_exists: an instance with id ${options.id} already exists`)
      }
      if (this.failCreate?.(options)) {
        throw new Error(`workflow.internal_error: could not create ${options.id}`)
      }
    }
    for (const options of batch) {
      this.created.push({ id: options.id, params: structuredClone(options.params) })
    }
    this.batches.push(batch.length)
    for (const options of batch) this.start(options.id, options.params)
    return batch.map(options => this.instance(options.id))
  }

  async get(id: string) {
    if (!this.created.some(c => c.id === id) && !this.statuses.has(id)) {
      throw new Error(`instance.not_found: no instance with id ${id}`)
    }
    return this.instance(id)
  }

  /** Make `status()` for `id` answer this (also makes `get(id)` resolve). */
  setStatus(id: string, status: FakeInstanceStatus): void {
    this.statuses.set(id, status)
  }

  private instance(id: string) {
    return {
      id,
      status: async (): Promise<FakeInstanceStatus> => {
        this.statusCalls.push(id)
        return this.statuses.get(id) ?? this.served.get(id)?.snapshot() ?? this.defaultStatus
      },
      pause: async () => {},
      resume: async () => {},
      terminate: async () => {
        this.terminated.push(id)
        this.statuses.set(id, { status: 'terminated' })
        this.served.get(id)?.terminate()
      },
      restart: async () => {},
      sendEvent: async (event: { type: string; payload?: unknown }) => {
        if (this.notFoundOnSendEvent) {
          throw new Error(`instance.not_found: no instance with id ${id}`)
        }
        this.events.push({
          instanceId: id,
          type: event.type,
          payload: structuredClone(event.payload ?? null),
        })
        this.served.get(id)?.deliver(event.type, event.payload ?? null)
      },
    }
  }

  clear(): void {
    this.created.length = 0
    this.batches.length = 0
    this.failCreate = null
    this.terminated.length = 0
    this.events.length = 0
    this.statusCalls.length = 0
    this.notFoundOnSendEvent = false
    this.statuses.clear()
    for (const instance of this.served.values()) instance.terminate()
    this.served.clear()
  }
}

// ---- A served instance: the journal and the replay -----------------------------------------

/** A recorded step: its result, or (a wait that timed out) the error it threw. */
type JournalEntry =
  | { ok: true; value: unknown }
  | { ok: false; error: { name: string; message: string } }

/** What a wait throws when its timeout passes with no event of its type. */
export class RunWaitTimeoutError extends Error {
  constructor(name: string) {
    super(`run: no event delivered to "${name}" before its timeout`)
    this.name = 'RunWaitTimeoutError'
  }
}

/** Never settles: what an abandoned invocation's step answers, so it takes no further step. */
const never = <T>(): Promise<T> => new Promise<T>(() => {})

const UNIT_MS: Record<string, number> = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
}

/** A `Duration` in milliseconds: a number is milliseconds already, `'<n> <unit>'` is converted. */
export function durationMs(duration: Duration | string): number {
  if (typeof duration === 'number') return duration
  const [count, unit = ''] = duration.trim().split(/\s+/)
  const ms = UNIT_MS[unit.replace(/s$/, '')]
  if (ms === undefined || Number.isNaN(Number(count))) {
    throw new Error(`run: not a duration: ${duration}`)
  }
  return Number(count) * ms
}

/** A timer that never holds the process open: a parked wait's 24-hour default must not. */
function timer(ms: number, fire: () => void): ReturnType<typeof setTimeout> {
  const handle = setTimeout(fire, ms)
  ;(handle as { unref?: () => void }).unref?.()
  return handle
}

/** `promise`, or a rejection once `ms` passes first (`undefined` = no limit): one step attempt. */
export async function withinTimeout<T>(
  promise: Promise<T>,
  ms: number | undefined,
  name: string
): Promise<T> {
  if (ms === undefined) return promise
  let handle: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    handle = timer(ms, () => reject(new Error(`run: step "${name}" timed out after ${ms} ms`)))
  })
  try {
    return await Promise.race([promise, expired])
  } finally {
    clearTimeout(handle)
  }
}

const ENDED = new Set<FakeInstanceStatus['status']>(['complete', 'errored', 'terminated'])

class ServedInstance {
  status: FakeInstanceStatus['status'] = 'queued'
  error?: { name: string; message: string }
  /** Bumped by every invocation and by `terminate`: an invocation is live while it matches. */
  generation = 0
  invocations = 0
  readonly journal = new Map<string, JournalEntry>()
  /** Events no wait has taken yet, in arrival order. */
  readonly buffered: { type: string; payload: unknown }[] = []
  /** The step names that ran (never a replay), in order. */
  readonly ran: string[] = []
  waiting: { name: string; type: string } | null = null
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private changed: Promise<void> = Promise.resolve()
  private signal: () => void = () => {}

  constructor(
    readonly id: string,
    private readonly params: unknown,
    private readonly body: (params: unknown, invocation: RunInvocation) => Promise<unknown>
  ) {
    this.arm()
  }

  private arm(): void {
    this.changed = new Promise(resolve => {
      this.signal = resolve
    })
  }

  private notify(): void {
    const signal = this.signal
    this.arm()
    signal()
  }

  snapshot(): FakeInstanceStatus {
    return this.error ? { status: this.status, error: { ...this.error } } : { status: this.status }
  }

  async settled(): Promise<void> {
    while (this.status !== 'waiting' && !ENDED.has(this.status)) await this.changed
  }

  /** Invoke the body from the top; an earlier invocation is abandoned. Nothing once ended. */
  resume(): void {
    if (ENDED.has(this.status)) return
    const invocation = new RunInvocation(this, ++this.generation)
    this.invocations++
    this.status = 'running'
    this.waiting = null
    this.notify()
    void Promise.resolve()
      .then(() => this.body(structuredClone(this.params), invocation))
      .then(
        () => {
          if (invocation.live) this.end('complete')
        },
        err => {
          if (!invocation.live) return
          const error = err instanceof Error ? err : new Error(String(err))
          this.end('errored', { name: error.name, message: error.message })
        }
      )
  }

  private end(status: 'complete' | 'errored', error?: { name: string; message: string }): void {
    this.status = status
    this.error = error
    this.waiting = null
    this.clearTimers()
    this.notify()
  }

  /** Invocation `generation` reached a wait with no event: park until one comes, or the timeout. */
  park(generation: number, name: string, type: string, timeoutMs: number | undefined): void {
    if (generation !== this.generation) return
    this.status = 'waiting'
    this.waiting = { name, type }
    if (timeoutMs !== undefined && !this.timers.has(name)) {
      this.timers.set(
        name,
        timer(timeoutMs, () => {
          this.timers.delete(name)
          if (this.status !== 'waiting' || this.waiting?.name !== name) return
          const error = new RunWaitTimeoutError(name)
          this.journal.set(name, { ok: false, error: { name: error.name, message: error.message } })
          this.resume()
        })
      )
    }
    this.notify()
  }

  deliver(type: string, payload: unknown): void {
    if (ENDED.has(this.status)) return
    this.buffered.push({ type, payload: structuredClone(payload) })
    const waiting = this.waiting
    if (this.status === 'waiting' && waiting?.type === type) {
      clearTimeout(this.timers.get(waiting.name))
      this.timers.delete(waiting.name)
      this.resume()
    }
  }

  terminate(): void {
    if (ENDED.has(this.status)) return
    this.generation++
    this.status = 'terminated'
    this.waiting = null
    this.clearTimers()
    this.notify()
  }

  private clearTimers(): void {
    for (const handle of this.timers.values()) clearTimeout(handle)
    this.timers.clear()
  }
}

/**
 * One invocation of a served instance's body, as a step implementation sees it: the journal it
 * replays from and records into. A step built over it — the neutral {@link invocationStep}, or a
 * runtime's own step type — runs a step's attempts through {@link RunInvocation.step} and a wait
 * through {@link RunInvocation.wait}. Once the engine abandons the invocation (a replay began, or
 * the instance was terminated) nothing it does settles or is recorded.
 */
export class RunInvocation {
  constructor(
    private readonly instance: ServedInstance,
    private readonly generation: number
  ) {}

  get instanceId(): string {
    return this.instance.id
  }

  /** False once the engine has abandoned this invocation. */
  get live(): boolean {
    return this.instance.generation === this.generation && this.instance.status !== 'terminated'
  }

  /**
   * A step: a name the journal holds answers its recorded result (a copy), and `attempt` never
   * runs; otherwise `attempt` runs and its result is recorded and answered as a copy, as a durable
   * engine serialises it. A failure is thrown, not recorded.
   */
  async step<T>(name: string, attempt: () => Promise<T>): Promise<T> {
    if (!this.live) return never()
    const recorded = this.instance.journal.get(name)
    if (recorded) return replay(recorded) as T
    let value: T
    try {
      value = await attempt()
    } catch (err) {
      if (!this.live) return never()
      throw err
    }
    if (!this.live) return never()
    this.instance.journal.set(name, { ok: true, value: structuredClone(value) })
    this.instance.ran.push(name)
    return structuredClone(value)
  }

  /**
   * A wait: a recorded one answers (or throws) as it did; else the first buffered event of `type`
   * is taken and recorded; else the instance parks and this invocation never continues — the
   * event, or the timeout, replays the body.
   */
  async wait(name: string, type: string, timeoutMs: number | undefined): Promise<unknown> {
    if (!this.live) return never()
    const recorded = this.instance.journal.get(name)
    if (recorded) return replay(recorded)
    const index = this.instance.buffered.findIndex(event => event.type === type)
    const event = index >= 0 ? this.instance.buffered.splice(index, 1)[0] : undefined
    if (event) {
      this.instance.journal.set(name, { ok: true, value: event.payload })
      this.instance.ran.push(name)
      return structuredClone(event.payload)
    }
    this.instance.park(this.generation, name, type, timeoutMs)
    return never()
  }
}

function replay(entry: JournalEntry): unknown {
  if (entry.ok) return structuredClone(entry.value)
  const error = new Error(entry.error.message)
  error.name = entry.error.name
  throw error
}

/**
 * The neutral `Step` over one invocation: `do` makes at most `1 + retries.limit` attempts (none
 * repeated unless asked; the delay is not waited), each bounded by `timeout`; `waitForEvent` parks
 * until an event of its type or its `timeout`. It never throws to steer a run, so it has no
 * `isControlFlow`, and the engine buffers events, so `arrived` is never asked.
 */
export function invocationStep(invocation: RunInvocation): Step {
  const doStep = <T>(
    name: string,
    ...rest: [() => Promise<T>] | [StepOptions, () => Promise<T>]
  ): Promise<T> => {
    const [options, fn] = rest.length === 1 ? [{} as StepOptions, rest[0]] : rest
    const tries = 1 + (options.retries?.limit ?? 0)
    const timeoutMs = options.timeout === undefined ? undefined : durationMs(options.timeout)
    return invocation.step(name, async () => {
      let failure: unknown
      for (let attempt = 0; attempt < tries; attempt++) {
        if (!invocation.live) return never<T>()
        try {
          return await withinTimeout(fn(), timeoutMs, name)
        } catch (err) {
          failure = err
        }
      }
      throw failure
    })
  }
  return {
    do: doStep as Step['do'],
    waitForEvent: (name, options) =>
      invocation.wait(
        name,
        options.type,
        options.timeout === undefined ? undefined : durationMs(options.timeout)
      ),
  }
}
