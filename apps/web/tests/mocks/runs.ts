/**
 * A neutral `RunEngine` (`src/platform/types.ts`) that records what it was asked — the fake for
 * tests of the run services (start, wake, cancel, reconcile), which never need a Workflow binding.
 * `created` holds every instance in call order, `events` every `sendEvent`, `terminated` every
 * forced cancel, `statusCalls` every `status()`.
 */
import type { RunEngine } from '@/platform/types'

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
 * for an id never created unless a status was pre-seeded for it. Nothing runs — tests drive the
 * run body (or the Workflow class) directly with a fake step. It is also the `AGENT_RUN_WORKFLOW`
 * binding fake (`RecordingWorkflow` in `./bindings`): the binding has the `RunEngine` shape, so the
 * platform's `runs` over a test env IS this object.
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

  async create(options: { id?: string; params?: unknown } = {}) {
    const id = options.id ?? crypto.randomUUID()
    if (this.created.some(c => c.id === id)) {
      throw new Error(`instance.already_exists: an instance with id ${id} already exists`)
    }
    if (this.failCreate?.({ id, params: options.params })) {
      throw new Error(`workflow.internal_error: could not create ${id}`)
    }
    this.created.push({ id, params: options.params })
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
    for (const options of batch) this.created.push({ id: options.id, params: options.params })
    this.batches.push(batch.length)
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
        return this.statuses.get(id) ?? this.defaultStatus
      },
      pause: async () => {},
      resume: async () => {},
      terminate: async () => {
        this.terminated.push(id)
        this.statuses.set(id, { status: 'terminated' })
      },
      restart: async () => {},
      sendEvent: async (event: { type: string; payload?: unknown }) => {
        if (this.notFoundOnSendEvent) {
          throw new Error(`instance.not_found: no instance with id ${id}`)
        }
        this.events.push({ instanceId: id, type: event.type, payload: event.payload ?? null })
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
  }
}
