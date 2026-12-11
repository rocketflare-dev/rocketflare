/**
 * A unit's handler whose module loads on its first call, so the handler's body, and everything
 * only it imports, leaves the Worker's startup graph (docs/plans/worker-startup.md §2.4,
 * "Behaviour"). It goes wherever a slot takes an async function: a `jobHandlers` value, an agent's
 * `run`, an event or email handler's `handle`, a scheduled task's `run` (or `perTenantTask`'s
 * function), a hook, `tools` / `agentTools` / `knowledgeSources`, `onJobDropped`.
 *
 * ```ts
 * jobHandlers: { [SYNC_JOB]: lazyHandler(() => import('./jobs/sync'), 'handleSync') },
 * ```
 *
 * What the kit reads without calling the handler stays where it is, eager: the slot's keys (job
 * types, agent keys), an agent's `meta` and `triggers`, an event handler's `event` and `name`, an
 * email handler's `localPart`, a task's `name`, a cron expression. Only the function body moves.
 *
 * The returned function has the export's type and its NAME (the second argument), so a table read
 * by name reads the same; it passes `this` and every argument through, and returns, or rejects
 * with, exactly what the loaded function does. The module loads once per isolate: concurrent first
 * calls share one load, and a load that failed (a chunk that did not load, or a module without that
 * function) is forgotten, so the next call tries again.
 *
 * Only a function that returns a promise qualifies: the lazy one cannot answer before its module
 * has loaded. A slot that is already a function of its context (`tools(ctx)`) may instead
 * `await import()` inside its own body.
 */
import { loadOnce } from '../http/load-once'

/** The names of `M`'s exports that are functions returning a promise. */
export type AsyncExportName<M> = {
  // biome-ignore lint/suspicious/noExplicitAny: any parameter list; the export keeps its own type.
  [K in keyof M]: M[K] extends (...args: any[]) => Promise<unknown> ? K : never
}[keyof M] &
  string

/**
 * `load()`'s export `name`, loaded on the first call: `lazyHandler(() => import('./jobs/sync'),
 * 'handleSync')` in place of `handleSync`.
 */
export function lazyHandler<M, K extends AsyncExportName<M>>(
  load: () => Promise<M>,
  name: K
): M[K] {
  type Fn = (...args: unknown[]) => Promise<unknown>
  let loaded: Fn | undefined
  const loadFn = loadOnce(async () => {
    const fn = (await load())[name]
    if (typeof fn !== 'function') {
      throw new TypeError(`lazyHandler: the loaded module exports no function named '${name}'`)
    }
    loaded = fn as unknown as Fn
    return loaded
  })
  const handler = async function (this: unknown, ...args: unknown[]): Promise<unknown> {
    const fn = loaded ?? (await loadFn())
    return fn.apply(this, args)
  }
  Object.defineProperty(handler, 'name', { value: name })
  return handler as M[K]
}
