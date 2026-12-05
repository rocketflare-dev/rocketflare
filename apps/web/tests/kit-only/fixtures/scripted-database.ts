/**
 * A database that answers each `select … from(<table>)` chain with the rows scripted for that
 * table, and `[]` for any other: enough to run the readers that build a member's grant off a
 * request (`runRequester`, `memberAbility`) over a membership the test chooses, with no database.
 * Rows are returned as given, so a script names the columns the reader selects.
 */

import type { Database } from '@rocketflare/kit-core/db/client'
import { getTableName, type Table } from 'drizzle-orm'

export function scriptedDatabase(rows: Readonly<Record<string, readonly unknown[]>>): Database {
  const chain = (): unknown => {
    let table: string | undefined
    const handler: ProxyHandler<() => void> = {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (value: unknown[]) => void) =>
            resolve([...((table && rows[table]) ?? [])])
        }
        if (prop === 'from') {
          return (t: Table) => {
            table = getTableName(t)
            return proxy
          }
        }
        return () => proxy
      },
    }
    const proxy: unknown = new Proxy(() => undefined, handler)
    return proxy
  }
  return new Proxy({} as Database, {
    get(_target, prop) {
      if (prop === 'select') return () => chain()
      throw new Error(`scriptedDatabase: ${String(prop)} is not scripted`)
    },
  })
}
