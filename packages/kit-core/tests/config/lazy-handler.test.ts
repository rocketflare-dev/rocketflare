/**
 * `lazyHandler` (`units/lazy-handler.ts`, docs/plans/worker-startup.md §2.4 "Behaviour"): a slot's
 * function whose module loads on its first call. The helper itself (one load, shared by concurrent
 * first calls, retried after a failure; the export's name, `this`, arguments, result and errors
 * kept), then the readers: a unit whose every behaviour slot is lazy is read by the kit's dispatch
 * tables without loading anything, and the queue consumer runs, retries and acknowledges a lazy
 * job handler exactly as an eager one.
 */
import { buildJobSchemas } from '@rocketflare/kit-contracts/registry/jobs'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { type EmailHandler, resolveEmailHandler } from '../../src/email/internal/inbound'
import type { EventHandler } from '../../src/events/internal/types'
import {
  dispatchJobMessage,
  type JobHandlers,
  type JobsDispatchHost,
  jobDispatchOf,
  type QueueMessage,
} from '../../src/jobs/internal/consumer'
import { scheduledTasksOf } from '../../src/jobs/internal/scheduled'
import type { Logger } from '../../src/observability/logger'
import { lazyHandler } from '../../src/units/lazy-handler'
import type { CoreUnit } from '../../src/units/units'

/** A module as `import()` would hand it back, with a count of how often it was "loaded". */
function fakeModule<M extends object>(exports: M) {
  const load = vi.fn(async () => exports)
  return { load, exports }
}

describe('lazyHandler', () => {
  it('loads nothing until the first call, then once, whatever the number of calls', async () => {
    const { load } = fakeModule({ handle: async (n: number) => n * 2 })
    const handle = lazyHandler(load, 'handle')
    expect(load).not.toHaveBeenCalled()
    expect(await handle(2)).toBe(4)
    expect(await handle(3)).toBe(6)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('shares one load among concurrent first calls', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const load = vi.fn(async () => {
      await gate
      return { handle: async (n: number) => n + 1 }
    })
    const handle = lazyHandler(load, 'handle')
    const results = Promise.all([handle(1), handle(2), handle(3), handle(4), handle(5)])
    release()
    expect(await results).toEqual([2, 3, 4, 5, 6])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('tries the load again after it failed, a synchronous throw included', async () => {
    const handle = async () => 'ran'
    const load = vi
      .fn<() => Promise<{ handle: typeof handle }>>()
      .mockRejectedValueOnce(new Error('chunk failed to load'))
      .mockImplementationOnce(() => {
        throw new Error('threw before a promise')
      })
      .mockResolvedValue({ handle })
    const lazy = lazyHandler(load, 'handle')
    await expect(lazy()).rejects.toThrow('chunk failed to load')
    await expect(lazy()).rejects.toThrow('threw before a promise')
    expect(await lazy()).toBe('ran')
    expect(await lazy()).toBe('ran')
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('refuses a module without the function, and tries again on the next call', async () => {
    const exports: Record<string, unknown> = {}
    const load = vi.fn(async () => exports as { handle: () => Promise<string> })
    const lazy = lazyHandler(load, 'handle')
    await expect(lazy()).rejects.toThrow(
      "lazyHandler: the loaded module exports no function named 'handle'"
    )
    exports.handle = async () => 'now'
    expect(await lazy()).toBe('now')
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("carries the export's name, so a table read by name reads the same", () => {
    const lazy = lazyHandler(async () => ({ handleSync: async () => {} }), 'handleSync')
    expect(lazy.name).toBe('handleSync')
  })

  it('passes `this` and every argument through, and returns what the function returns', async () => {
    const seen: unknown[] = []
    const mod = {
      async handle(this: unknown, a: string, b: { n: number }, ...rest: number[]) {
        seen.push(this, a, b, rest)
        return { a, n: b.n }
      },
    }
    const holder = { name: 'holder', handle: lazyHandler(async () => mod, 'handle') }
    const arg = { n: 7 }
    expect(await holder.handle('x', arg, 1, 2)).toEqual({ a: 'x', n: 7 })
    expect(seen[0]).toBe(holder)
    expect(seen[1]).toBe('x')
    expect(seen[2]).toBe(arg)
    expect(seen[3]).toEqual([1, 2])
  })

  it('rejects with the very error the function threw, on every call', async () => {
    const boom = new Error('boom')
    const lazy = lazyHandler(
      async () => ({
        handle: async () => {
          throw boom
        },
      }),
      'handle'
    )
    await expect(lazy()).rejects.toBe(boom)
    await expect(lazy()).rejects.toBe(boom)
  })

  it('takes only an export that returns a promise (a type check)', () => {
    const load = async () => ({ sync: (n: number) => n, value: 1, ok: async () => {} })
    // @ts-expect-error a synchronous function cannot answer before its module has loaded
    lazyHandler(load, 'sync')
    // @ts-expect-error not a function
    lazyHandler(load, 'value')
    // @ts-expect-error not an export
    lazyHandler(load, 'missing')
    const ok: () => Promise<void> = lazyHandler(load, 'ok')
    expect(typeof ok).toBe('function')
  })
})

function fakeLogger(): Logger & { lines: string[] } {
  const lines: string[] = []
  const logger = {
    lines,
    info: (a: unknown, b?: string) => lines.push(`info ${b ?? a}`),
    warn: (_: unknown, b?: string) => lines.push(`warn ${b}`),
    error: (_: unknown, b?: string) => lines.push(`error ${b}`),
    child: () => logger,
  }
  return logger as unknown as Logger & { lines: string[] }
}

describe('a unit whose behaviour is lazy', () => {
  /** One loader per slot, so "nothing loaded" is a count of zero for each. */
  function lazyUnit() {
    const loads = {
      job: vi.fn(async () => ({ handleSync: vi.fn(async () => {}) })),
      task: vi.fn(async () => ({ runNightly: vi.fn(async () => {}) })),
      email: vi.fn(async () => ({ handleReceipt: vi.fn(async () => {}) })),
      event: vi.fn(async () => ({ handleCreated: vi.fn(async () => {}) })),
      hook: vi.fn(async () => ({ onTenantCreated: vi.fn(async () => {}) })),
    }
    const emailHandler: EmailHandler = {
      localPart: 'receipts',
      name: 'orders-receipts',
      handle: lazyHandler(loads.email, 'handleReceipt'),
    }
    const eventHandler = {
      event: 'orders.created',
      name: 'notify',
      handle: lazyHandler(loads.event, 'handleCreated'),
    } as unknown as EventHandler
    const unit: CoreUnit = {
      id: 'orders',
      kind: 'plugin',
      jobHandlers: { 'orders.sync': lazyHandler(loads.job, 'handleSync') },
      scheduledTasks: {
        '0 3 * * *': [
          { name: 'ordersNightly', allTenants: true, run: lazyHandler(loads.task, 'runNightly') },
        ],
      },
      emailHandlers: [emailHandler],
      eventHandlers: [eventHandler],
      hooks: { onTenantCreated: lazyHandler(loads.hook, 'onTenantCreated') },
    }
    return { unit, loads }
  }

  it('is read by the dispatch tables without loading a module', () => {
    const { unit, loads } = lazyUnit()
    const dispatch = jobDispatchOf([unit])
    expect(Object.keys(dispatch.handlers)).toEqual(['orders.sync'])
    expect(dispatch.handlers['orders.sync']?.name).toBe('handleSync')
    expect(dispatch.unitOf('orders.sync')?.id).toBe('orders')
    expect(
      Object.entries(scheduledTasksOf([unit])).map(([cron, ts]) => [cron, ts.map(t => t.name)])
    ).toEqual([['0 3 * * *', ['ordersNightly']]])
    expect(resolveEmailHandler('receipts+x@example.test', unit.emailHandlers ?? [])?.name).toBe(
      'orders-receipts'
    )
    expect(unit.eventHandlers?.map(h => [h.event, h.name])).toEqual([['orders.created', 'notify']])
    for (const load of Object.values(loads)) expect(load).not.toHaveBeenCalled()
  })

  it('loads a hook on its first call', async () => {
    const { unit, loads } = lazyUnit()
    await unit.hooks?.onTenantCreated?.({} as never, {} as never, 'u', [], { units: [] } as never)
    expect(loads.hook).toHaveBeenCalledTimes(1)
    expect(loads.job).not.toHaveBeenCalled()
  })

  /** The consumer's own loop over a schema with the fixture unit's job type. */
  function host(handler: (...args: never[]) => Promise<void>) {
    const { jobEnvelopeSchema } = buildJobSchemas([
      {
        id: 'orders',
        jobs: [z.object({ type: z.literal('orders.sync'), payload: z.object({ id: z.string() }) })],
      },
    ] as const)
    const logger = fakeLogger()
    // The app's envelope type is the registered union; the fixture's is cast once, as in
    // `jobs-dispatch.test.ts`: the point is the runtime path.
    const h = {
      jobEnvelopeSchema,
      handlers: { 'orders.sync': handler } as unknown as JobHandlers<object>,
      logger,
      openSession: () => ({
        ctx: {},
        dropReason: async () => null,
        finish: async () => {},
      }),
    } as unknown as JobsDispatchHost<object>
    return { h, logger }
  }

  function message() {
    const body = {
      type: 'orders.sync',
      payload: { id: 'o1' },
      id: crypto.randomUUID(),
      enqueuedAt: new Date().toISOString(),
    }
    return {
      id: 'm1',
      body,
      attempts: 1,
      ack: vi.fn<() => void>(),
      retry: vi.fn<(options?: { delaySeconds?: number }) => void>(),
    } satisfies QueueMessage
  }

  it('runs a lazy job handler through the consumer: loaded, run with the job, acknowledged', async () => {
    const run = vi.fn(async (_job: { payload: { id: string } }, _ctx: object) => {})
    const load = vi.fn(async () => ({ handleSync: run }))
    const { h } = host(lazyHandler(load, 'handleSync'))
    const m = message()
    await dispatchJobMessage(m, h)
    expect(load).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]?.[0].payload).toEqual({ id: 'o1' })
    expect(m.ack).toHaveBeenCalled()
    expect(m.retry).not.toHaveBeenCalled()
  })

  it("retries a job whose handler's load failed, and loads it on the next delivery", async () => {
    const run = vi.fn(async () => {})
    const load = vi
      .fn<() => Promise<{ handleSync: typeof run }>>()
      .mockRejectedValueOnce(new Error('chunk failed to load'))
      .mockResolvedValue({ handleSync: run })
    const { h, logger } = host(lazyHandler(load, 'handleSync'))
    const first = message()
    await dispatchJobMessage(first, h)
    expect(first.retry).toHaveBeenCalled()
    expect(first.ack).not.toHaveBeenCalled()
    expect(logger.lines).toContain('warn jobs: handler failed, retrying')
    const second = message()
    await dispatchJobMessage(second, h)
    expect(second.ack).toHaveBeenCalled()
    expect(run).toHaveBeenCalledTimes(1)
  })

  it("retries a job whose lazy handler threw, with the handler's own error", async () => {
    const boom = new Error('boom')
    const { h } = host(
      lazyHandler(
        async () => ({
          handleSync: async () => {
            throw boom
          },
        }),
        'handleSync'
      )
    )
    const errors: unknown[] = []
    h.logger.warn = ((obj: { err?: unknown }) => {
      errors.push(obj.err)
    }) as Logger['warn']
    const m = message()
    await dispatchJobMessage(m, h)
    expect(m.retry).toHaveBeenCalled()
    expect(errors).toContain(boom)
  })
})
