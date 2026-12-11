/**
 * One load per isolate, for a slot given as a loader (`() => import('./routes').then(m => m.x)`):
 * concurrent first calls share one promise, a value once loaded is returned at once, and a load
 * that rejected is forgotten, so the next call tries again rather than failing forever on a chunk
 * that failed to fetch once. Private to kit-core: `lazy-router.ts`, `public-sites.ts` and
 * `units/lazy-handler.ts` use it.
 */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined
  return () => {
    // `new Promise` so a loader that throws before returning a promise is retried the same way.
    loading ??= new Promise<T>(resolve => resolve(load())).catch((err: unknown) => {
      loading = undefined
      throw err
    })
    return loading
  }
}
