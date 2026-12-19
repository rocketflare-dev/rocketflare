/**
 * Every statement a database handle sends, as text: a `DatabaseInstrumentation` that wraps each
 * driver's client (postgres.js, neon-http, the Neon pool) and notes each query. Hand `instrument`
 * to the opener (`cloudflareDatabase(env, config, schema, { instrument })`, `openDatabase`) and
 * read `statements` after: how a test counts what an invocation reads, deterministically.
 */
import type { DatabaseInstrumentation } from '@rocketflare/kit-core/db/client'

/**
 * How many of `statements` name `table`, or with `clause` (`'from'`, `'join'`, `'update'`) only
 * those that name it there: `from "tenants"` is a read of the table, a join on it is not.
 */
export function statementsOn(
  statements: readonly string[],
  table: string,
  clause?: string
): number {
  const name = `"${table}"`
  return statements.filter(s =>
    clause ? s.toLowerCase().includes(`${clause} ${name}`) : s.includes(name)
  ).length
}

/**
 * A tracing library's SQL instrumentation, reduced to a list: each driver's client wrapped at its
 * query function, the client a transaction runs on included (postgres.js `begin`'s callback, the
 * Neon pool's `connect`), noting each statement's text. Each hook is one driver's; a test hands in
 * all three and never asks which ran.
 */
export function statementRecorder(): {
  instrument: DatabaseInstrumentation
  statements: string[]
} {
  const statements: string[] = []
  const note = (query: unknown) =>
    statements.push(
      typeof query === 'object' && query !== null && 'text' in query
        ? String((query as { text: unknown }).text)
        : String(query)
    )
  type Wrappable = { [name: string]: unknown }
  const wrap = (target: Wrappable, name: string) => {
    const original = target[name] as (...args: unknown[]) => unknown
    target[name] = (query: unknown, ...rest: unknown[]) => {
      note(query)
      return original.call(target, query, ...rest)
    }
  }
  const wrapped = new WeakSet<object>()
  const instrument: DatabaseInstrumentation = {
    postgres(client) {
      const sqlClient = client as unknown as Wrappable
      wrap(sqlClient, 'unsafe')
      const begin = sqlClient.begin as (...args: unknown[]) => unknown
      sqlClient.begin = (...args: unknown[]) => {
        const body = args.at(-1) as (tx: Wrappable) => unknown
        return begin.call(client, ...args.slice(0, -1), (tx: Wrappable) => {
          wrap(tx, 'unsafe')
          return body(tx)
        })
      }
    },
    neonHttp(query) {
      wrap(query as unknown as Wrappable, 'query')
    },
    neonPool(pool) {
      const connect = pool.connect.bind(pool) as () => Promise<object>
      ;(pool as unknown as Wrappable).connect = async () => {
        const client = await connect()
        if (!wrapped.has(client)) {
          wrapped.add(client)
          wrap(client as Wrappable, 'query')
        }
        return client
      }
    },
  }
  return { instrument, statements }
}
