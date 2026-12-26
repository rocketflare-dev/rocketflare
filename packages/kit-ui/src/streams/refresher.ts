/**
 * Invalidation for a stream of events. TanStack cancels a running refetch each time its key is
 * invalidated, so a burst of events faster than the request takes would show nothing until it
 * stopped. Here the refetch under way finishes, then one more runs for all that came during it.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'

/** A refetch that takes longer than this no longer holds back the next. */
const REFRESH_PATIENCE_MS = 5000

export function createRefresher(queryClient: QueryClient): (queryKey: QueryKey) => Promise<void> {
  /** Key → whether another refresh is owed once the one under way ends. */
  const underWay = new Map<string, boolean>()
  return async queryKey => {
    const id = JSON.stringify(queryKey)
    if (underWay.has(id)) {
      underWay.set(id, true)
      return
    }
    do {
      // A first load is joined, not started over, and may have been answered before this event.
      const joins = queryClient
        .getQueryCache()
        .findAll({ queryKey, fetchStatus: 'fetching' })
        .some(query => query.state.data === undefined)
      underWay.set(id, joins)
      const refreshed = queryClient.invalidateQueries({ queryKey })
      // Nothing on screen reads it, or the browser is offline: no refetch to wait for.
      if (queryClient.isFetching({ queryKey }) === 0) break
      let timer: ReturnType<typeof setTimeout> | undefined
      const patience = new Promise<void>(resolve => {
        timer = setTimeout(resolve, REFRESH_PATIENCE_MS)
      })
      await Promise.race([refreshed, patience])
      clearTimeout(timer)
    } while (underWay.get(id))
    underWay.delete(id)
  }
}
