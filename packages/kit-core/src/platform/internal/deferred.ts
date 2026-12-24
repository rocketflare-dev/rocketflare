/**
 * The work an invocation defers, recorded so its database handle closes only after all of it has
 * settled. One per request, cron tick or inbound message: the entry point makes it, hands its
 * `waitUntil` to whatever defers work, and closes the invocation's handle through
 * `closeWhenSettled` instead of closing it directly.
 *
 * Why: deferred work (an activity write, a session touch, a span flush) runs AFTER the response or
 * the task returns, and usually queries the invocation's handle. Closed first, the handle is either
 * dead under the query (an error in the log) or — postgres.js 3.x — reconnected by it and never
 * ended again: one leaked connection per request. Waiting for every deferred promise to SETTLE
 * (fulfil or reject) before the close removes both. A rejection never skips the close, and the
 * tracker's own wait never turns one into an unhandled rejection.
 *
 * Work deferred AFTER the close has run (a streaming body calling `defer` once the handler returned)
 * is still handed to the runtime but nothing waits for it: such work uses the stream's own handle
 * (`streamDatabase`), never the request's.
 */
import type { WaitUntil } from '../types'

export interface DeferredWork extends WaitUntil {
  /**
   * Run `close` once every promise handed to `waitUntil` — including any handed over while waiting
   * — has settled. With a runtime the wait itself is handed to its `waitUntil` and this resolves at
   * once; without one (Node tooling, a test with no execution context) it resolves after the close.
   * The first call wins: a second returns the same promise and never closes twice. `withinMs` closes
   * after that long whatever has not settled.
   */
  closeWhenSettled(close: () => Promise<void>, withinMs?: number): Promise<void>
}

const ignore = () => {}

/** `work`, or `ms` if that is sooner. */
async function within(work: Promise<void>, ms: number | undefined): Promise<void> {
  if (ms === undefined) return work
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>(resolve => {
    timer = setTimeout(resolve, ms)
  })
  await Promise.race([work, limit])
  clearTimeout(timer)
}

/** A tracker over the runtime's `waitUntil`, or over nothing (`null`): the work still runs. */
export function trackDeferred(runtime: WaitUntil | null): DeferredWork {
  const pending = new Set<Promise<void>>()
  let closing: Promise<void> | undefined

  const settled = async () => {
    // A promise deferred while we wait joins the set, so loop until a pass finds it empty.
    while (pending.size > 0) await Promise.all(pending)
  }

  return {
    waitUntil(promise) {
      const tracked: Promise<void> = promise.then(ignore, ignore).then(() => {
        pending.delete(tracked)
      })
      pending.add(tracked)
      runtime?.waitUntil(promise)
    },
    closeWhenSettled(close, withinMs) {
      if (closing) return closing
      const done = within(settled(), withinMs).then(() => close())
      if (runtime) {
        runtime.waitUntil(done)
        closing = Promise.resolve()
      } else {
        closing = done
      }
      return closing
    },
  }
}
