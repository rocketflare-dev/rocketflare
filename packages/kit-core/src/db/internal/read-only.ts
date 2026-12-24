/**
 * A handle that can only read: every statement, and every transaction, runs in one Postgres holds
 * read only, so a write is refused by the server (SQLSTATE 25006, {@link READ_ONLY_VIOLATION}) and
 * not by looking at the SQL. For work done under a credential that may not write: what a tool does
 * for a person whose AI client connected to read only (`ctx.asPerson()` in kit-sdk).
 *
 * It wraps a handle, so it keeps that handle's organisation; `../client.ts` keeps it read only when
 * it is scoped or stepped to the owner. What it does not stop is code that ends the transaction with
 * raw SQL (`commit`). A write costs nothing more here, a read a few round trips.
 */
import { is, sql } from 'drizzle-orm'
import {
  PgDatabase,
  type PgDialect,
  PgPreparedQuery,
  type PgQueryResultHKT,
  PgSession,
  type PreparedQueryConfig,
} from 'drizzle-orm/pg-core'

/** What Postgres answers a write in a read-only transaction with. */
export const READ_ONLY_VIOLATION = '25006'

type AnyDatabase = PgDatabase<PgQueryResultHKT, Record<string, unknown>>
type Session = PgSession<PgQueryResultHKT, Record<string, unknown>, never>
type PrepareArgs = Parameters<Session['prepareQuery']>
type Begin = AnyDatabase['transaction']

const sources = new WeakMap<object, object>()
const wrapped = new WeakMap<object, object>()

/** The handle a read-only one wraps; undefined for any other. */
export function readOnlySource<D extends object>(db: D): D | undefined {
  return sources.get(db) as D | undefined
}

/** `db`, reading only. The same one for the same handle; itself when it already is. */
export function readOnlyDatabase<D extends object>(db: D): D {
  if (sources.has(db)) return db
  const known = wrapped.get(db)
  if (known) return known as D
  if (!is(db, PgDatabase)) throw new Error('readOnlyDatabase: not a database handle')
  const source = db as unknown as AnyDatabase
  const { dialect } = source as unknown as { dialect: PgDialect }
  const begin: Begin = (fn, config) =>
    source.transaction(async tx => {
      // A query, not `SET TRANSACTION`: it takes the snapshot, after which Postgres lets nothing in
      // the transaction turn writing back on.
      await tx.execute(sql`select set_config('transaction_read_only', 'on', true)`)
      return fn(tx)
    }, config)
  const session = new ReadOnlySession(dialect, begin) as unknown as Session
  const { schema, fullSchema, tableNamesMap } = source._
  const readOnly = new PgDatabase(
    dialect,
    session as never,
    schema && ({ schema, fullSchema, tableNamesMap } as never)
  )
  readOnly.transaction = begin as typeof readOnly.transaction
  sources.set(readOnly, db)
  wrapped.set(db, readOnly)
  return readOnly as unknown as D
}

/** Prepares nothing itself: each statement is prepared on the transaction that runs it. */
class ReadOnlySession extends PgSession<PgQueryResultHKT, Record<string, unknown>, never> {
  constructor(
    dialect: PgDialect,
    private readonly begin: Begin
  ) {
    super(dialect)
  }
  prepareQuery<T extends PreparedQueryConfig>(...args: PrepareArgs): PgPreparedQuery<T> {
    return new ReadOnlyQuery(this.begin, args) as unknown as PgPreparedQuery<T>
  }
  transaction: Session['transaction'] = (fn, config) =>
    this.begin(tx => fn(tx as never), config) as never
}

class ReadOnlyQuery extends PgPreparedQuery<PreparedQueryConfig> {
  constructor(
    private readonly begin: Begin,
    private readonly args: PrepareArgs
  ) {
    super(args[0], undefined, undefined, undefined)
  }
  private run(use: (query: PgPreparedQuery<PreparedQueryConfig>) => Promise<unknown>) {
    return this.begin(tx => {
      const { session } = tx as unknown as { session: Session }
      // drizzle's select builder leaves its join facts on the query it was given.
      const { joinsNotNullableMap } = this as { joinsNotNullableMap?: unknown }
      return use(Object.assign(session.prepareQuery(...this.args), { joinsNotNullableMap }))
    })
  }
  execute(placeholders?: Record<string, unknown>) {
    return this.run(query => query.execute(placeholders))
  }
  all(placeholders?: Record<string, unknown>) {
    return this.run(query =>
      (query as unknown as { all(p?: object): Promise<unknown> }).all(placeholders)
    )
  }
  isResponseInArrayMode() {
    return this.args[3]
  }
}
