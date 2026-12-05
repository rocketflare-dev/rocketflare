/**
 * Which items of a live list arrived while the reader watched, so a list can animate only those:
 * nothing on the first render, then the ids not in the list as last committed.
 */
import { useEffect, useRef } from 'react'

/** The ids in `current` that `previous` did not have; nothing on the first render. Pure. */
export function arrivedIds(
  previous: ReadonlySet<string> | null,
  current: readonly string[]
): Set<string> {
  if (previous === null) return new Set()
  return new Set(current.filter(id => !previous.has(id)))
}

/** Which ids are new since the list was last committed. */
export function useArrivals(ids: readonly string[], loaded: boolean): Set<string> {
  const seen = useRef<Set<string> | null>(null)
  const arrived = arrivedIds(seen.current, ids)
  const key = ids.join(',')
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is `ids` by value
  useEffect(() => {
    if (loaded) seen.current = new Set(ids)
  }, [key, loaded])
  return arrived
}
