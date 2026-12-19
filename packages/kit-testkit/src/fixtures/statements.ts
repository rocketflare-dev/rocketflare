/**
 * Every statement a database handle sends, as text: a `DatabaseInstrumentation` that wraps each
 * driver's client (postgres.js, neon-http, the Neon pool) and notes each query. Hand `instrument`
 * to the opener (`cloudflareDatabase(env, config, schema, { instrument })`, `openDatabase`) and
 * read `statements` after: how a test counts what an invocation reads, deterministically.
 *
 * `roundTrips(timeline)` counts how many of them the invocation waited for one after another:
 * reads started together count once, whatever order their answers arrive in (statements started
 * in one burst of microtasks all start before any answer, which needs I/O), so a test proves that
 * independent reads start together by a count, never by a clock.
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

/** When one statement started and settled, on one counter of starts and settlements. */
export interface StatementTiming {
  text: string
  started: number
  /** Unset while it is in flight. */
  settled?: number
}

/**
 * The longest chain of `timeline`'s statements each started after the one before it settled: how
 * many round trips the invocation waited for in a row. `filter` keeps only some statements (the
 * ones before the stream opened, a table's).
 */
export function roundTrips(
  timeline: readonly StatementTiming[],
  filter: (s: StatementTiming) => boolean = () => true
): number {
  const kept = timeline.filter(filter)
  const depth: number[] = []
  kept.forEach((statement, i) => {
    let before = 0
    for (let j = 0; j < i; j++) {
      const earlier = kept[j] as StatementTiming
      if (earlier.settled !== undefined && earlier.settled < statement.started) {
        before = Math.max(before, depth[j] ?? 0)
      }
    }
    depth.push(before + 1)
  })
  return Math.max(0, ...depth)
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
  /** Each statement's start and settlement, in the order they started. */
  timeline: StatementTiming[]
} {
  const statements: string[] = []
  const timeline: StatementTiming[] = []
  let clock = 0
  const note = (query: unknown): StatementTiming => {
    const text =
      typeof query === 'object' && query !== null && 'text' in query
        ? String((query as { text: unknown }).text)
        : String(query)
    statements.push(text)
    const timing: StatementTiming = { text, started: clock++ }
    timeline.push(timing)
    return timing
  }
  type Wrappable = { [name: string]: unknown }
  const wrap = (target: Wrappable, name: string) => {
    const original = target[name] as (...args: unknown[]) => unknown
    target[name] = (query: unknown, ...rest: unknown[]) => {
      const timing = note(query)
      const result = original.call(target, query, ...rest)
      // Settled when its answer (or its failure) arrives; a derived promise, so a failure is
      // still the caller's to handle and never reported here.
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        const settle = () => {
          timing.settled = clock++
        }
        ;(result as PromiseLike<unknown>).then(settle, settle)
      }
      return result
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
  return { instrument, statements, timeline }
}
