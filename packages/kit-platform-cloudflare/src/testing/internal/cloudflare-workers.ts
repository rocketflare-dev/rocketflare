/**
 * Stub for the `cloudflare:workers` module. Tests run under Node, not workerd;
 * vitest.config.ts aliases the module here so files that `extends DurableObject` or
 * `extends WorkflowEntrypoint` still import.
 */
import {
  durationMs,
  type RunInvocation,
  withinTimeout,
} from '@rocketflare/kit-core/testing/internal/runs'

export class DurableObject<Env = unknown> {
  protected ctx: unknown
  protected env: Env
  constructor(ctx: unknown, env: Env) {
    this.ctx = ctx
    this.env = env
  }
}

export class WorkflowEntrypoint<Env = unknown, Params = unknown> {
  protected ctx: unknown
  protected env: Env
  constructor(ctx: unknown, env: Env) {
    this.ctx = ctx
    this.env = env
  }
  run(_event: WorkflowEvent<Params>, _step: WorkflowStep): Promise<unknown> {
    return Promise.resolve()
  }
}

export interface WorkflowEvent<P = unknown> {
  payload: P
  timestamp: Date
  instanceId: string
}

export interface WorkflowStep {
  do<T>(name: string, fn: () => Promise<T>): Promise<T>
  do<T>(name: string, config: Record<string, unknown>, fn: () => Promise<T>): Promise<T>
  sleep(name: string, duration: string | number): Promise<void>
  sleepUntil(name: string, timestamp: Date | number): Promise<void>
  waitForEvent<T>(name: string, options: { type: string; timeout?: string | number }): Promise<T>
}

/** `env` from cloudflare:workers — tests pass env explicitly instead. */
export const env = {} as Record<string, unknown>

export interface RecordedStep {
  name: string
  config?: Record<string, unknown>
}

/** One `step.waitForEvent(name, { type, timeout })` the class asked for. */
export interface RecordedWait {
  name: string
  type: string
  timeout?: string | number
}

export interface FakeWorkflowStepOptions {
  /**
   * Payloads handed to successive `waitForEvent` calls, in order. When the queue is empty and no
   * {@link FakeWorkflowStepOptions.onWait} supplies one, the wait REJECTS the way the platform's
   * own timeout does — which is how a test drives the expiry path.
   */
  events?: unknown[]
  /**
   * Called before each wait resolves — the test's stand-in for the resolve route, whose job in the
   * real system is to flip `awaiting_input → running` BEFORE it wakes the instance.
   * Return a value to use it as the event payload; return nothing to fall through to the queue.
   */
  onWait?: (wait: RecordedWait) => unknown | Promise<unknown>
}

/** What the platform raises when `waitForEvent` reaches its timeout with nothing delivered. */
export class FakeWorkflowTimeoutError extends Error {
  constructor(name: string) {
    super(`workflow.wait_for_event_timeout: no event delivered to "${name}"`)
    this.name = 'FakeWorkflowTimeoutError'
  }
}

/**
 * A `WorkflowStep` that just runs the callback inline and records what was asked for — no retries,
 * no timeouts, no checkpoints — for unit-testing a `WorkflowEntrypoint` subclass under Node.
 * A callback that throws propagates to the caller exactly as the platform would after its retries.
 *
 * `waitForEvent` is a RECORDER rather than a throw, because the suspend/resume loop is
 * the interesting thing about this class. The one property no fake can check is the step NAME —
 * the platform treats it as the step's identity and replays a repeated name's earlier result — so
 * `names` is exposed in call order for the test that asserts they are distinct per round.
 */
/**
 * The real `WorkflowStep` is an RPC stub: each member is a remote-method proxy that can be CALLED
 * on the stub but has no `bind` / `call` / `apply` ("The RPC receiver does not implement the
 * method \"bind\""). The fake behaves the same, so an adapter that detaches a method fails here
 * rather than on the first run under `wrangler dev`.
 */
function rpcStub<T extends object>(target: T): T {
  const detached = new Set<PropertyKey>(['bind', 'call', 'apply'])
  return new Proxy(target, {
    get(obj, key, receiver) {
      const value = Reflect.get(obj, key, receiver)
      if (typeof value !== 'function') return value
      return new Proxy(value, {
        get(fn, member) {
          if (detached.has(member)) {
            throw new TypeError(
              `The RPC receiver does not implement the method "${String(member)}".`
            )
          }
          return Reflect.get(fn, member)
        },
      })
    },
  })
}

export function createFakeWorkflowStep(options: FakeWorkflowStepOptions = {}) {
  const calls: RecordedStep[] = []
  const waits: RecordedWait[] = []
  /** Every recorded step name — `do` and `waitForEvent` alike — in the order they were asked for. */
  const names: string[] = []
  const queue: unknown[] = [...(options.events ?? [])]
  const step: WorkflowStep = {
    async do<T>(
      name: string,
      configOrFn: Record<string, unknown> | (() => Promise<T>),
      maybeFn?: () => Promise<T>
    ): Promise<T> {
      const fn = typeof configOrFn === 'function' ? configOrFn : (maybeFn as () => Promise<T>)
      calls.push(typeof configOrFn === 'function' ? { name } : { name, config: configOrFn })
      names.push(name)
      return fn()
    },
    async sleep() {},
    async sleepUntil() {},
    async waitForEvent<T>(
      name: string,
      waitOptions: { type: string; timeout?: string | number }
    ): Promise<T> {
      const wait: RecordedWait = { name, type: waitOptions.type, timeout: waitOptions.timeout }
      waits.push(wait)
      names.push(name)
      const supplied = await options.onWait?.(wait)
      if (supplied !== undefined) return supplied as T
      if (queue.length > 0) return queue.shift() as T
      throw new FakeWorkflowTimeoutError(name)
    },
  }
  return {
    step: rpcStub(step),
    calls,
    waits,
    names,
    /** Queue one more payload for a later wait. */
    queueEvent(payload: unknown) {
      queue.push(payload)
    },
  }
}

// ---- The WorkflowStep a durable engine hands its Workflow ----------------------------------

/** What Workflows applies to a step without a config of its own (its documented defaults). */
export const WORKFLOW_STEP_DEFAULTS = {
  retries: { limit: 5, delay: 10_000, backoff: 'exponential' },
  timeout: '10 minutes',
} as const

/** How long Workflows waits for an event when the wait names no timeout. */
export const WORKFLOW_WAIT_DEFAULT_TIMEOUT = '24 hours'

/**
 * The `WorkflowStep` Workflows hands `run()`, over one invocation of a served `RecordingRunEngine`
 * instance (`./runs`): its journal replays a completed step; a step makes `1 + retries.limit`
 * attempts (Workflows' defaults when the config gives none; the delay is not waited), each bounded
 * by the config's `timeout`; a wait parks until its event or its timeout (24 hours by default). An
 * RPC stub, as the real one is. The Cloudflare side of the runs conformance suite runs the kit's
 * adapter (`cloudflareStep`) over it.
 */
export function workflowStepOf(invocation: RunInvocation): WorkflowStep {
  const step: WorkflowStep = {
    async do<T>(
      name: string,
      configOrFn: Record<string, unknown> | (() => Promise<T>),
      maybeFn?: () => Promise<T>
    ): Promise<T> {
      const fn = typeof configOrFn === 'function' ? configOrFn : (maybeFn as () => Promise<T>)
      const config = (typeof configOrFn === 'function' ? {} : configOrFn) as {
        retries?: { limit?: number }
        timeout?: string | number
      }
      const limit = config.retries?.limit ?? WORKFLOW_STEP_DEFAULTS.retries.limit
      const timeoutMs = durationMs(config.timeout ?? WORKFLOW_STEP_DEFAULTS.timeout)
      return invocation.step(name, async () => {
        let failure: unknown
        for (let attempt = 0; attempt <= limit; attempt++) {
          if (!invocation.live) return new Promise<T>(() => {})
          try {
            return await withinTimeout(fn(), timeoutMs, name)
          } catch (err) {
            failure = err
          }
        }
        throw failure
      })
    },
    async sleep(name: string) {
      await invocation.step(name, async () => null)
    },
    async sleepUntil(name: string) {
      await invocation.step(name, async () => null)
    },
    async waitForEvent<T>(
      name: string,
      options: { type: string; timeout?: string | number }
    ): Promise<T> {
      return (await invocation.wait(
        name,
        options.type,
        durationMs(options.timeout ?? WORKFLOW_WAIT_DEFAULT_TIMEOUT)
      )) as T
    },
  }
  return rpcStub(step)
}
