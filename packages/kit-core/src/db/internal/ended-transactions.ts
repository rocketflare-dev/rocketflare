/**
 * A transaction's handle works while its callback runs and refuses afterwards, on every driver.
 *
 * A statement can outlive its transaction: a missing `await`, or deferred work that closed over
 * `tx`. What a driver does with one differs, and none of it is what the caller meant, so the handle
 * a callback gets is fenced here, by the openers of `../client.ts`: from the moment the callback
 * settles, any statement on it, or on a savepoint opened in it, rejects with
 * {@link EndedTransactionError}, whenever it was built. One started before that still belongs to it.
 *
 * The same place knows when a transaction has committed, so {@link afterCommit} is here too: work
 * that must never happen for a row that rolled back.
 */
import { is } from 'drizzle-orm'
import { type PgDatabase, type PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core'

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

/** Every running transaction's handle, savepoints included → what waits for its commit. */
const waiting = new WeakMap<object, (() => void)[]>()

/**
 * Run `work` once what `db` has written is committed: now for a plain handle, and for a
 * transaction's when the OUTERMOST one has committed. A rollback, a savepoint's included, drops it,
 * so a transaction run again leaves only what its last run asked for. `work` hands itself to a
 * `defer` and returns: the commit stands whatever it throws, so a throw is dropped.
 */
export function afterCommit(db: object, work: () => void): void {
  const queue = waiting.get(db)
  if (queue) queue.push(work)
  else if (is(db, PgTransaction)) {
    // Nothing here will see it commit, and running now is what this exists to prevent.
    throw new Error('afterCommit: a transaction that no opener of `db/client.ts` began')
  } else work()
}

/** Every transaction begun on `db`, savepoints included, refuses once its callback has settled. */
export function fenceTransactions<D extends object>(db: D, outerEnded = () => false): D {
  const target = db as unknown as AnyDatabase
  const begin = target.transaction.bind(target)
  target.transaction = (async (fn, config) => {
    if (outerEnded()) throw new EndedTransactionError()
    const queue: (() => void)[] = []
    const result = await begin(async tx => {
      let ended = false
      const isEnded = () => ended || outerEnded()
      const handle = fenceTransactions(fenced(tx, isEnded), isEnded)
      waiting.set(handle, queue)
      try {
        return await fn(handle)
      } finally {
        ended = true
      }
    }, config)
    // Committed. A savepoint's work waits on for the transaction around it.
    const outer = waiting.get(target)
    if (outer) outer.push(...queue)
    else for (const work of queue) runQuietly(work)
    return result
  }) as AnyDatabase['transaction']
  return db
}

function runQuietly(work: () => void): void {
  try {
    work()
  } catch {
    // The transaction has committed: its caller must not be told that it failed.
  }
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
