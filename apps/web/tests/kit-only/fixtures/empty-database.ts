/**
 * A database whose every query answers no rows: any chain of members and calls ends in a value
 * that awaits to `[]`. Lets the composition tests run a reader that queries (the budget overview,
 * the prompt list, a run's requester) with nothing stored, so what differs is only what the unit
 * list composes.
 */
import type { Database } from '@rocketflare/kit-core/db/client'

export function emptyDatabase(): Database {
  const handler: ProxyHandler<() => void> = {
    get(_target, prop) {
      if (prop === 'then') return (resolve: (rows: unknown[]) => void) => resolve([])
      return new Proxy(() => undefined, handler)
    },
    apply() {
      return new Proxy(() => undefined, handler)
    },
  }
  return new Proxy(() => undefined, handler) as unknown as Database
}
