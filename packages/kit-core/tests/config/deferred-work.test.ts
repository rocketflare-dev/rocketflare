/**
 * `trackDeferred` (`src/platform/deferred.ts`): an invocation's database handle closes only after
 * every promise it deferred has SETTLED — a pending one first, a rejected one too — and exactly once.
 * The request, cron and email entry points all close through it (`packages/kit-platform-cloudflare/tests/api/deferred-close.test.ts`
 * drives them against Postgres).
 */

import { describe, expect, it, vi } from 'vitest'
import { trackDeferred } from '../../src/platform/internal/deferred'
import type { WaitUntil } from '../../src/platform/types'

/** A promise the test settles by hand. */
function gate<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A runtime whose `waitUntil` collects, like the test ExecutionContext. */
function runtime() {
  const handed: Promise<unknown>[] = []
  const ctx: WaitUntil = { waitUntil: p => void handed.push(p) }
  const drain = async () => {
    for (let i = 0; i < handed.length; i++) await Promise.allSettled([handed[i]])
  }
  return { ctx, handed, drain }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

describe.each([
  ['with a runtime', true],
  ['without one', false],
])('trackDeferred, %s', (_label, withRuntime) => {
  it('closes after its limit when something never settles, and at once when all has', async () => {
    const rt = runtime()
    const never = trackDeferred(withRuntime ? rt.ctx : null)
    never.waitUntil(new Promise(() => {}))
    const close = vi.fn(async () => {})
    const closing = never.closeWhenSettled(close, 20)
    await tick()
    expect(close).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
    await closing

    const quick = trackDeferred(null)
    quick.waitUntil(tick())
    await quick.closeWhenSettled(close, 60_000)
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('closes only after a deferred promise still pending when the handler returned', async () => {
    const rt = runtime()
    const deferred = trackDeferred(withRuntime ? rt.ctx : null)
    const order: string[] = []
    const slow = gate()
    deferred.waitUntil(slow.promise.then(() => void order.push('query')))
    const closing = deferred.closeWhenSettled(async () => void order.push('close'))
    await tick()
    expect(order).toEqual([])
    slow.resolve()
    await closing
    await rt.drain()
    expect(order).toEqual(['query', 'close'])
  })

  it('a promise deferred while the close waits is waited for too', async () => {
    const rt = runtime()
    const deferred = trackDeferred(withRuntime ? rt.ctx : null)
    const order: string[] = []
    const first = gate()
    const second = gate()
    deferred.waitUntil(
      first.promise.then(() => {
        deferred.waitUntil(second.promise.then(() => void order.push('second')))
        order.push('first')
      })
    )
    const closing = deferred.closeWhenSettled(async () => void order.push('close'))
    first.resolve()
    await tick()
    expect(order).toEqual(['first'])
    second.resolve()
    await closing
    await rt.drain()
    expect(order).toEqual(['first', 'second', 'close'])
  })

  it('a rejected deferred promise still closes, and is not an unhandled rejection', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const rt = runtime()
      const deferred = trackDeferred(withRuntime ? rt.ctx : null)
      const close = vi.fn(async () => {})
      const failing = gate()
      // The caller's own promise is handled, as `makeDefer` and the runtime handle theirs: what
      // this asserts is that the TRACKER's wait adds no unhandled copy and does not skip the close.
      const work = failing.promise
      work.catch(() => {})
      deferred.waitUntil(work)
      const closing = deferred.closeWhenSettled(close)
      failing.reject(new Error('deferred write failed'))
      await closing
      await rt.drain()
      await tick()
      expect(close).toHaveBeenCalledTimes(1)
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('closes exactly once, however often it is asked', async () => {
    const rt = runtime()
    const deferred = trackDeferred(withRuntime ? rt.ctx : null)
    const close = vi.fn(async () => {})
    deferred.waitUntil(Promise.resolve())
    const a = deferred.closeWhenSettled(close)
    const b = deferred.closeWhenSettled(close)
    expect(b).toBe(a)
    await Promise.all([a, b])
    await rt.drain()
    expect(close).toHaveBeenCalledTimes(1)
  })
})

describe('trackDeferred and the runtime', () => {
  it('hands every deferred promise, and the close, to the runtime', async () => {
    const rt = runtime()
    const deferred = trackDeferred(rt.ctx)
    const work = Promise.resolve('x')
    deferred.waitUntil(work)
    expect(rt.handed).toEqual([work])
    const close = vi.fn(async () => {})
    // With a runtime the close is the runtime's to wait for: this resolves before it has run.
    await deferred.closeWhenSettled(close)
    expect(rt.handed).toHaveLength(2)
    await rt.drain()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('without a runtime the close has run when it resolves', async () => {
    const deferred = trackDeferred(null)
    const close = vi.fn(async () => {})
    await deferred.closeWhenSettled(close)
    expect(close).toHaveBeenCalledTimes(1)
  })
})
