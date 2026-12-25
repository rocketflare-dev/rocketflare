/**
 * A transaction's handle works while its callback runs and refuses afterwards, on every driver.
 *
 * A statement can outlive its transaction: a missing `await`, or deferred work that closed over
 * `tx`. What a driver does with one differs, and none of it is what the caller meant, so the handle
 * a callback gets is fenced here, by the openers of `../client.ts`: from the moment the callback
 * settles, any statement on it, or on a savepoint opened in it, rejects with
 * {@link EndedTransactionError}, whenever it was built. One started before that still belongs to it.
 */
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'

type AnyDatabase = PgDatabase<PgQueryResultHKT, Record<string, unknown>>
type AnyTransaction = Parameters<Parameters<AnyDatabase['transaction']>[0]>[0]
type Statement = (...args: unknown[]) => Promise<unknown>

/** What drizzle keeps on a transaction and does not declare. */
interface TransactionParts {
  dialect: unknown
  session: { prepareQuery(...args: unknown[]): Record<string, Statement> }
  schema: unknown
  nestedIndex: number
  constructor: new (
    dialect: unknown,
    session: object,
    schema: unknown,
    nestedIndex: number
  ) => AnyTransaction
}

/** Work was asked of a transaction whose callback has already settled. */
export class EndedTransactionError extends Error {
  constructor() {
    super(
      'This transaction has ended: await everything it runs inside its callback, and give work that comes later the database handle, not `tx`.'
    )
    this.name = 'EndedTransactionError'
  }
}

/** The ways a prepared query is run. */
const RUNS = ['execute', 'all', 'values'] as const

/** Every transaction begun on `db`, savepoints included, refuses once its callback has settled. */
export function fenceTransactions<D extends object>(db: D, outerEnded = () => false): D {
  const target = db as unknown as AnyDatabase
  const begin = target.transaction.bind(target)
  target.transaction = (async (fn, config) => {
    if (outerEnded()) throw new EndedTransactionError()
    return begin(async tx => {
      let ended = false
      const isEnded = () => ended || outerEnded()
      try {
        return await fn(fenceTransactions(fenced(tx, isEnded), isEnded))
      } finally {
        ended = true
      }
    }, config)
  }) as AnyDatabase['transaction']
  return db
}

/**
 * The same transaction over a session that asks `isEnded` as each statement is run. A new handle,
 * because drizzle's relational queries keep the session they were built with, and because the
 * driver ends the transaction through the handle it made itself.
 */
function fenced(tx: AnyTransaction, isEnded: () => boolean): AnyTransaction {
  const parts = tx as unknown as TransactionParts
  const { session } = parts
  // Everything a drizzle session runs goes through `prepareQuery` (`$count` and `execute` too).
  const prepareQuery = (...args: unknown[]) => {
    const query = session.prepareQuery(...args)
    for (const how of RUNS) {
      const run = query[how]
      if (!run) continue
      query[how] = (...values) =>
        isEnded() ? Promise.reject(new EndedTransactionError()) : run.apply(query, values)
    }
    return query
  }
  return new parts.constructor(
    parts.dialect,
    Object.create(session, { prepareQuery: { value: prepareQuery } }),
    parts.schema,
    parts.nestedIndex
  )
}
