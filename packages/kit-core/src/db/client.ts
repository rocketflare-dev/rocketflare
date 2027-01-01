/**
 * Drizzle over one of two drivers, picked by `DATABASE_DRIVER`:
 *
 * - `postgres` (a missing var means this): postgres.js. In the Worker, Hyperdrive is the real pool,
 *   so `max: 1` and `prepare: false` (transaction-mode pooler). Locally, TCP to the compose Postgres.
 * - `neon`: the Neon serverless driver. Queries go over HTTP (one round trip each); `transaction`
 *   opens a WebSocket `Pool` on first use, because neon-http cannot run interactive transactions.
 *   `NEON_LOCAL_PROXY` points both at a local proxy in front of the compose Postgres.
 *
 * A client is created per request/invocation and closed with the handle (middleware/database.ts).
 * Code outside this file sees `Database` — the base both drivers share — and reads raw `execute()`
 * results through `rows()` / `affected()`, never a driver's own shape.
 *
 * **The schema is the caller's.** Every opener takes it as an argument (the app's barrel, handed in
 * by the shell: `kit.database`, the seed and replay scripts, the test harness), so this file imports
 * no table and knows nothing of the app's domains or plugins. Its TYPE reaches the kit through
 * `DatabaseRegistry`, which the app fills (`src/env.ts`): `Database` is drizzle's database over the
 * app's whole schema, exactly as before. Package code that wants only the tables its package can
 * see types against `KitDatabase<S>`, and the app's `Database` is assignable to it with no cast.
 *
 * **This file is the driver seam** (`db/README.md`, "The driver seam"): the ONLY place the two
 * drivers differ. Every divergence is either normalised here — a raw result's shape (`rows()`,
 * `affected()`), a raw array's value (`ARRAY_PARSERS`), a driver error's code (`pgErrorCode()`) —
 * or banned outside it by `packages/kit-testkit/checks/config/driver-results.test.ts`, and the driver kit check
 * (`packages/kit-testkit/checks/driver/`) proves the result: under `postgres` in every gate, under `neon` on a
 * Neon branch (`db/README.md`).
 *
 * **Tenant isolation** (`db/README.md`, "Row-level security"). A handle is one of two kinds:
 *
 * - the OWNER's, what every opener returns: it owns the tables, so row-level security does not
 *   apply to it. Pre-tenant work (sign-in), platform administration, sweeps and scripts use it;
 * - an ORGANISATION's (`tenantDatabase`), derived from it over the same client: every statement
 *   runs in a transaction of its own that first switches to the app role and names the tenant
 *   (`SCOPE_PRELUDE`), so Postgres answers with that tenant's rows only, whatever the query forgot.
 *
 * The scope belongs to the statement, not to a connection: nothing is held open across a model
 * call or a stream, and nothing survives into the pooler's next borrower. Under
 * `TENANT_SCOPE_MODE=off` the two kinds are the same handle.
 *
 * **Instrumentation** (`options.instrument`, `DatabaseInstrumentation`): each driver's own client
 * is handed to the app's hook before drizzle wraps it — postgres.js, neon-http, the Neon `Pool` —
 * so a tracing library wraps it at its query function. Absent, nothing is wrapped. It is the one
 * place app code meets a driver's own type, and it meets it here, through the hook's parameters.
 */
import {
  Pool as NeonPool,
  type NeonQueryFunction,
  neon,
  neonConfig,
  types as neonTypes,
  type PoolClient,
} from '@neondatabase/serverless'
import { is, sql } from 'drizzle-orm'
import { drizzle as drizzleNeonHttp } from 'drizzle-orm/neon-http'
import { drizzle as drizzleNeonPool } from 'drizzle-orm/neon-serverless'
import { PgDatabase, type PgQueryResultHKT, type PgTransactionConfig } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { fenceTransactions } from './internal/ended-transactions'
import { borrowClient, closeLentClients, LENT_CONNECTIONS } from './internal/lent-clients'
import { readOnlyAs, readOnlySource, readOnlyStatements } from './internal/read-only'
import { shareRequestMemo } from './internal/request-memo'
import { APP_ROLE } from './internal/rls'

/** A schema module's namespace: tables, relations, and whatever else the module exports. */
export type DatabaseSchema = Record<string, unknown>

/** The tables kit-core owns (its slice), and the floor every package's schema builds on. */
export type CoreSchema = typeof import('../schema')

/** Drizzle's database over `S`: what both drivers return, and the base they share. */
export type SchemaDatabase<S extends DatabaseSchema> = PgDatabase<PgQueryResultHKT, S>

/**
 * A database handle carrying AT LEAST the tables of `S`, for package code typed against the tables
 * its package can see. drizzle's own type over a narrower schema is not assignable from the app's
 * (the app's `users` and `tenants` carry `many()` fields the narrow schema types as `never`, and
 * that difference reaches the type through `_.schema` and `transaction`'s callback), so this is
 * drizzle's type without `_`, with `query` picked down to `S`'s tables and `transaction` declared
 * again over the narrow type. The app's `Database`, and a transaction's `tx`, are assignable to it
 * with no cast (`tests/config/kit-database.test.ts`). Schema maps are type aliases, never
 * interfaces. A `with:` over a relation only the shell declares does not type-check here: compose
 * the relation in a part instead (each package's `relations.ts`).
 */
export type KitDatabase<S extends DatabaseSchema = CoreSchema> = Omit<
  SchemaDatabase<S>,
  '_' | 'query' | 'transaction'
> & {
  query: Pick<SchemaDatabase<S>['query'], keyof SchemaDatabase<S>['query']>
  transaction<T>(fn: (tx: KitDatabase<S>) => Promise<T>, config?: PgTransactionConfig): Promise<T>
}

/**
 * The app's schema, by module augmentation: the app's `src/env.ts` fills `schema` with its barrel's
 * type (`typeof import('./db/schema')`). Types only; the value is handed to the openers.
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled by module augmentation in the app
export interface DatabaseRegistry {}

/** The app's whole schema, or kit-core's slice in a program that registers none. */
export type RegisteredSchema = DatabaseRegistry extends { schema: infer S extends DatabaseSchema }
  ? S
  : CoreSchema

/** The app's database: drizzle's, over every table the app has (the kit's, its domains', plugins'). */
export type Database = SchemaDatabase<RegisteredSchema>

/**
 * The one widening in kit code: a package's view handed OUTWARD to code typed against the app's
 * whole schema — a unit hook (`onMembershipEnded`), a visibility resource's `setGroups`, an event
 * handler — which an app or a plugin writes against its own tables. Sound because a view is only
 * ever a narrower TYPE of the app's own handle (or a transaction on it): the kit never opens a
 * database over a smaller schema at run time. An identity function, so a package names the one
 * place it widens instead of casting at each site.
 */
export function asAppDatabase<S extends DatabaseSchema>(db: KitDatabase<S>): Database {
  return db as unknown as Database
}

export type DatabaseDriver = 'neon' | 'postgres'
export const DATABASE_DRIVERS = ['neon', 'postgres'] as const

export interface DatabaseHandle<S extends DatabaseSchema = RegisteredSchema> {
  db: SchemaDatabase<S>
  /** Ends the underlying client (and, under `neon`, the transaction pool). Idempotent. */
  close(): Promise<void>
}

export interface CreateDatabaseOptions {
  /**
   * Connections per client: 1 by default, and 5 for `postgres` behind a pooler, which opens one only
   * when reads start together (Hyperdrive's own advice for a Worker). 5 for scripts and tests.
   */
  max?: number
  /** The app's driver hooks (a tracing library's SQL instrumentation); absent = nothing wrapped. */
  instrument?: DatabaseInstrumentation
  /**
   * What `tenantDatabase` does on this handle: `enforce` scopes every statement, `off` (the default
   * of a raw opener: scripts, fixtures) answers the same handle. `openDatabase` reads it from `env`.
   */
  tenantScope?: TenantScopeMode
  /**
   * `postgres` only. False waits for each statement (each transaction, when scoped) to be answered
   * before the next is sent. Hyperdrive stalls on overlapping ones, so `openDatabase` turns it off
   * behind a pooler; true (the default) sends reads started together in one trip.
   */
  pipeline?: boolean
}

/**
 * Hooks that receive each driver's own client, with the connection URL, before drizzle wraps it:
 * `postgres` the postgres.js client (`DATABASE_DRIVER=postgres`), `neonHttp` the neon-http query
 * function and `neonPool` the WebSocket pool behind `transaction` (`neon`; the pool is made on the
 * first transaction). A hook wraps its client IN PLACE: its return value is ignored. Statements
 * inside a transaction run on the client the driver hands out for it (postgres.js `begin`'s
 * callback, the pool's `connect`), which is the hook's to reach. The URL carries credentials: a
 * hook reads its host, never records it whole.
 */
export interface DatabaseInstrumentation {
  /**
   * Called again with each organisation-scoped client a handle gives out: the statements it is
   * asked for, not the transaction that scopes them.
   */
  postgres?(client: postgres.Sql, url: string): void
  neonHttp?(sql: NeonQueryFunction<false, false>, url: string): void
  neonPool?(pool: NeonPool, url: string): void
}

/**
 * What `openDatabase` reads — structural, so `AppConfig` plus the bindings, a script's
 * `process.env` and a test's plain object all fit.
 */
export interface DatabaseEnv {
  /** `neon | postgres`; missing or empty means `postgres`, so a copy that never set it is unchanged. */
  DATABASE_DRIVER?: string
  /**
   * The runtime's connection pooler in front of Postgres, when it has one: on Cloudflare,
   * Hyperdrive's connection string (`@rocketflare/kit-platform-cloudflare/database` fills it from
   * the binding). Lower case on purpose: it is never an environment variable a script's
   * `process.env` carries.
   */
  poolerUrl?: string
  PREVIEW_DATABASE_URL?: string
  DATABASE_URL?: string
  /** Local only: the Neon proxy in front of the compose Postgres (`http://localhost:4444`). */
  NEON_LOCAL_PROXY?: string
  /** `off | enforce`; missing means {@link tenantScopeMode}'s default for `TENANCY_MODE`. */
  TENANT_SCOPE_MODE?: string
  TENANCY_MODE?: string
}

export type TenantScopeMode = 'off' | 'enforce'

/**
 * Whether row-level security is enforced: `TENANT_SCOPE_MODE` when it is set; otherwise `enforce`
 * for an app with many organisations and `off` for `TENANCY_MODE=single`, where there is no other
 * organisation to keep out. Throws on any other value, rather than guessing.
 */
export function tenantScopeMode(
  env: Pick<DatabaseEnv, 'TENANT_SCOPE_MODE' | 'TENANCY_MODE'>
): TenantScopeMode {
  const value = env.TENANT_SCOPE_MODE?.trim()
  if (!value) return env.TENANCY_MODE === 'single' ? 'off' : 'enforce'
  if (value === 'off' || value === 'enforce') return value
  throw new Error(`TENANT_SCOPE_MODE must be off or enforce, got "${value}"`)
}

/** The driver `env` selects. Throws on a value that is neither, rather than guessing. */
export function databaseDriver(env: Pick<DatabaseEnv, 'DATABASE_DRIVER'>): DatabaseDriver {
  const value = env.DATABASE_DRIVER?.trim()
  if (!value) return 'postgres'
  if (value === 'neon' || value === 'postgres') return value
  throw new Error(`DATABASE_DRIVER must be neon or postgres, got "${value}"`)
}

/**
 * The connection string for the selected driver:
 *
 * - `postgres`: `PREVIEW_DATABASE_URL ?? poolerUrl ?? DATABASE_URL`. Preview deployments (a per-PR
 *   Neon branch) bypass the shared pooler; on Cloudflare `wrangler dev` supplies Hyperdrive's
 *   `localConnectionString` when the toml has the block.
 * - `neon`: `PREVIEW_DATABASE_URL ?? DATABASE_URL` (the pooled Neon URI). `poolerUrl` is ignored.
 */
export function resolveDatabaseUrl(env: DatabaseEnv): string {
  const driver = databaseDriver(env)
  const url =
    driver === 'neon'
      ? env.PREVIEW_DATABASE_URL || env.DATABASE_URL
      : env.PREVIEW_DATABASE_URL || env.poolerUrl || env.DATABASE_URL
  if (!url) {
    throw new Error(
      driver === 'neon'
        ? 'No database connection available: DATABASE_DRIVER=neon needs the DATABASE_URL secret'
        : 'No database connection available: set the HYPERDRIVE binding or DATABASE_URL secret'
    )
  }
  return url
}

/**
 * Open a handle for one request/invocation with the driver and URL `env` selects, over `schema`
 * (the app's barrel: what `db.query` reaches).
 */
export function openDatabase<S extends DatabaseSchema>(
  env: DatabaseEnv,
  schema: S,
  options: Omit<CreateNeonDatabaseOptions, 'localProxy'> = {}
): DatabaseHandle<S> {
  const url = resolveDatabaseUrl(env)
  const opened = { ...options, tenantScope: options.tenantScope ?? tenantScopeMode(env) }
  return databaseDriver(env) === 'neon'
    ? createNeonDatabase(url, schema, { ...opened, localProxy: env.NEON_LOCAL_PROXY })
    : createDatabase(url, schema, {
        ...opened,
        ...(url === env.poolerUrl
          ? { max: opened.max ?? POOLER_CONNECTIONS, pipeline: false }
          : {}),
      })
}

/** What one invocation may open to Hyperdrive, so reads that start together are answered together. */
const POOLER_CONNECTIONS = 5

/**
 * A postgres.js handle. postgres.js connects lazily, so a handle that never runs a query costs
 * nothing and `close()` returns immediately.
 */
export function createDatabase<S extends DatabaseSchema>(
  url: string,
  schema: S,
  options: CreateDatabaseOptions = {}
): DatabaseHandle<S> {
  const pipeline = options.pipeline ?? true
  const open = (max: number) =>
    postgres(url, {
      max,
      ...(pipeline ? {} : { max_pipeline: 1 }),
      // Unnamed statements. Named ones save nothing on a client that lives for one request, and they
      // turn on Hyperdrive's read cache, which would answer a session or role read after it changed.
      // What that costs, and where it is avoided: `untypedAsUnknown`.
      prepare: false,
      // Skips the startup round-trip that lists custom types; the app only uses builtins
      // (pgvector's `vector` is sent/received as text by drizzle).
      fetch_types: false,
      onnotice: () => {},
    })
  const client =
    (pipeline ? undefined : borrowClient(url, () => open(LENT_CONNECTIONS))) ??
    open(options.max ?? 1)
  const instrument = options.instrument?.postgres
  // Before the hook wraps them: it is given the scoped client itself (below), never what that
  // client sends inside, so nothing a hook does can part a statement from its scope.
  // postgres.js 4 (`stats`); 3.4, which an app may pin, is left as it is.
  if ('stats' in client) typeTransactions(client)
  const raw = { reserve: client.reserve.bind(client), begin: client.begin.bind(client) }
  instrument?.(client, url)
  const db = fenceTransactions(drizzlePostgres(client, { schema }) as unknown as SchemaDatabase<S>)
  // After drizzle, which installs its own transparent parsers for the date types on the same map.
  Object.assign(client.options.parsers, ARRAY_PARSERS)
  const PRELUDED = true
  registerOwner(
    db,
    options.tenantScope,
    tenantId => {
      const scoped = scopedPostgres(client, raw, tenantId, pipeline ? MAX_SHARED : 1)
      instrument?.(scoped, url)
      return fenceTransactions(drizzlePostgres(scoped, { schema }))
    },
    PRELUDED
  )
  let closed: Promise<void> | undefined
  return {
    db,
    close: () => {
      closed ??= client.end({ timeout: 5 }).catch(() => {})
      return closed
    },
  }
}

/**
 * Raw Postgres arrays, parsed the way the Neon driver parses them — with Neon's OWN parsers, so the
 * two cannot drift. postgres.js runs with `fetch_types: false` (no startup round trip per
 * request), which skips its array-type lookup, so without this a raw `text[]` arrived as the
 * literal `"{x,y}"` under `postgres` and as `['x','y']` under `neon`. The date and interval arrays
 * (1115, 1182, 1185, 1187) and `numeric[]` (1231) are absent on purpose: drizzle keeps those as
 * strings under BOTH drivers, and its column mappers expect that.
 */
const ARRAY_OIDS = [
  199, // json[]
  1000, // bool[]
  1001, // bytea[]
  1005, // int2[]
  1007, // int4[]
  1009, // text[]
  1014, // bpchar[]
  1015, // varchar[]
  1016, // int8[] (strings, like a scalar bigint)
  1021, // float4[]
  1022, // float8[]
  1028, // oid[]
  1040, // macaddr[]
  1041, // inet[]
  1183, // time[]
  1270, // timetz[]
  2951, // uuid[]
  3807, // jsonb[]
] as const
const ARRAY_PARSERS: Record<number, (value: string) => unknown> = Object.fromEntries(
  ARRAY_OIDS.map(oid => [oid, neonTypes.getTypeParser(oid, 'text')])
)

export interface CreateNeonDatabaseOptions extends CreateDatabaseOptions {
  /** `NEON_LOCAL_PROXY`: route HTTP and WebSocket through a local proxy instead of Neon. */
  localProxy?: string
  /**
   * Every query over the WebSocket pool, none over HTTP. For long-lived Node handles (scripts,
   * test fixtures) that run thousands of queries: one held connection beats a connection per
   * query, which the local proxy pays in full (~75 ms each). The Worker never sets it.
   */
  poolOnly?: boolean
}

/**
 * A Neon WebSocket `Pool` whose dropped connections cannot crash the process. pg-pool emits
 * `error` on the POOL when an IDLE client's connection drops, and a CHECKED-OUT client (an
 * interactive transaction's) emits `error` on ITSELF; with no listener either is an uncaught
 * exception — the process dies under Node (a script, or a whole vitest run on a Neon gate branch,
 * where `getScriptDatabase` runs every query over this pool), an uncaught error in the isolate
 * under workerd. The query in flight still REJECTS, so nothing is swallowed: the listeners only
 * stop the second, unhandled copy of the same error. Every Neon pool in the app is made here.
 */
export function createNeonPool(url: string, max = 1): NeonPool {
  const pool = new NeonPool({ connectionString: url, max })
  pool.on('error', () => {})
  pool.on('connect', (client: PoolClient) => {
    client.on('error', () => {})
  })
  return pool
}

/**
 * A Neon handle: neon-http for every query, and a WebSocket `Pool` for `transaction`, created on
 * first use and ended by `close()`. The HTTP side holds no connection, so an idle handle costs
 * nothing.
 */
export function createNeonDatabase<S extends DatabaseSchema>(
  url: string,
  schema: S,
  options: CreateNeonDatabaseOptions = {}
): DatabaseHandle<S> {
  type Db = SchemaDatabase<S>
  if (options.localProxy) routeNeonThroughProxy(options.localProxy)
  let pool: NeonPool | undefined
  let poolDb: Db | undefined
  const transactional = (): Db => {
    if (!poolDb) {
      pool = createNeonPool(url, options.max ?? 1)
      options.instrument?.neonPool?.(pool, url)
      poolDb = fenceTransactions(drizzleNeonPool(pool, { schema }) as unknown as Db)
    }
    return poolDb
  }
  let closed: Promise<void> | undefined
  const close = () => {
    closed ??= pool ? pool.end().catch(() => {}) : Promise.resolve()
    return closed
  }
  if (options.poolOnly) {
    const db = transactional()
    registerOwner(db, options.tenantScope, tenantId =>
      fenceTransactions(drizzleNeonPool(scopedNeonPool(pool as NeonPool, tenantId), { schema }))
    )
    return { db, close }
  }

  const http = neon(url)
  // Before the hook wraps `query`: a wrapped one may send the statement by itself, outside the
  // transaction that scopes it. The scoped query function is shown to the hook instead.
  const raw = { query: http.query, transaction: http.transaction }
  // Before drizzle, which reads the function's `query` once, when it is made.
  options.instrument?.neonHttp?.(http, url)
  const db = drizzleNeonHttp(http, { schema }) as unknown as Db
  // neon-http's own `transaction` throws; the pool's is a real interactive transaction.
  db.transaction = ((...args: Parameters<Db['transaction']>) =>
    transactional().transaction(...args)) as Db['transaction']
  const preluded = (prelude: () => string, params: string[]) => {
    const query = preludedNeonHttp(raw, prelude, params)
    options.instrument?.neonHttp?.(query, url)
    return drizzleNeonHttp(query, { schema })
  }
  // A read-only handle's single statements stay on HTTP, so they never wait for the pool's one
  // connection while a transaction holds it.
  readOnlyStatements(db, settings => preluded(() => `select ${settings()}`, []))
  registerOwner(db, options.tenantScope, tenantId => {
    const scoped = preluded(() => SCOPE_PRELUDE, [tenantId])
    readOnlyStatements(scoped, settings =>
      preluded(() => `${SCOPE_PRELUDE}, ${settings()}`, [tenantId])
    )
    scoped.transaction = db.transaction as unknown as typeof scoped.transaction
    return scoped
  })
  return { db, close }
}

// ---- Tenant isolation ----------------------------------------------------------------------

/** Switches to the app role and names the tenant, for the enclosing transaction only. */
const SCOPE_PRELUDE = `select set_config('role', '${APP_ROLE}', true), set_config('app.tenant_id', $1, true)`

/**
 * The same for `postgres`, as text with no parameter: one costs a round trip of its own, to ask the
 * server for its type. `SET`, not a query, so `SET TRANSACTION` (an isolation level) may follow it.
 */
function scopeCommands(tenantId: string): string {
  assertTenantId(tenantId)
  return `set local role ${APP_ROLE}; set local app.tenant_id = '${tenantId}'`
}

/** A tenant id is written into SQL text, so nothing but a UUID gets this far. */
function assertTenantId(tenantId: string): void {
  if (!UUID_RE.test(tenantId)) throw new Error(`tenantDatabase: '${tenantId}' is not a UUID`)
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Work for one organisation was handed another's handle. Refused rather than served: the statements
 * would run under the first organisation's scope and quietly find nothing.
 */
export class TenantScopeConflictError extends Error {
  constructor(outer: string, inner: string) {
    super(`tenant scope for '${inner}' asked of a handle scoped to '${outer}'`)
    this.name = 'TenantScopeConflictError'
  }
}

interface OwnerState {
  readonly mode: TenantScopeMode
  readonly scope: (tenantId: string) => object
  /** The scoped client sends each transaction's prelude itself (`postgres`). */
  readonly preluded: boolean
  /** One scoped handle per tenant, for the life of this client. */
  readonly scoped: Map<string, object>
}

/** A handle over whatever schema it was opened with: what scoping one needs to know of it. */
type AnyDatabase = SchemaDatabase<DatabaseSchema>

/**
 * Where an opener of this file leaves a handle's {@link OwnerState}. On the handle, so what stands
 * for one (the test kit's shared handle is a proxy) is scoped as the handle itself is.
 */
const OWNER_STATE = Symbol('rocketflare.db.owner')
const ownerStateOf = (db: object) => (db as { [OWNER_STATE]?: OwnerState })[OWNER_STATE]
/** Every scoped handle → its tenant, and the owner's handle it came from (none for a transaction). */
const scopes = new WeakMap<object, { tenantId: string; owner?: object }>()
/** Every transaction opened on an owner's handle, savepoints included → the handle's mode. */
const ownerTransactions = new WeakMap<object, TenantScopeMode>()
/** Every scoped transaction now stepped back to the owner, and how many calls hold it there. */
const stepped = new WeakMap<object, { scope: { tenantId: string }; count: number }>()

function registerOwner(
  db: object,
  mode: TenantScopeMode = 'off',
  scope: OwnerState['scope'],
  preluded = false
): void {
  const state: OwnerState = { mode, scope, preluded, scoped: new Map() }
  Object.defineProperty(db, OWNER_STATE, { value: state })
  markOwnerTransactions(db as AnyDatabase, mode)
}

/** Remembers the transactions of an owner's handle, so {@link tenantDatabase} can refuse one. */
function markOwnerTransactions(db: AnyDatabase, mode: TenantScopeMode): void {
  const begin = db.transaction.bind(db)
  db.transaction = ((fn, config) =>
    begin(async tx => {
      ownerTransactions.set(tx, mode)
      markOwnerTransactions(tx as unknown as AnyDatabase, mode)
      // A savepoint opened while its transaction is one organisation's ({@link asTenant}) is too.
      const within = scopes.get(db)
      if (within && !within.owner) markScoped(tx as unknown as AnyDatabase, within.tenantId)
      return fn(tx)
    }, config)) as AnyDatabase['transaction']
}

/** The tenant `db` is scoped to; undefined for the owner's handle. */
export function scopedTenantOf(db: object): string | undefined {
  return scopes.get(readOnlySource(db) ?? db)?.tenantId
}

/**
 * `db` scoped to one organisation: over the same client, a handle whose every statement Postgres
 * answers with that organisation's rows only. Asked of a handle already scoped to it, the same
 * handle; to another one, {@link TenantScopeConflictError}. Under `off`, `db` itself. `mode`
 * overrides the opener's (a test's raw handle).
 *
 * A handle it cannot scope is refused, never handed back as the owner's: a transaction already
 * begun on the owner's handle (scope the handle, then begin), or one no opener here returned.
 */
export function tenantDatabase<D extends object>(
  db: D,
  tenantId: string,
  mode?: TenantScopeMode
): D {
  const source = readOnlySource(db)
  if (source) return readOnlyAs(db, tenantDatabase(source, tenantId, mode))
  const outer = scopes.get(db)
  if (outer) {
    if (outer.tenantId !== tenantId) throw new TenantScopeConflictError(outer.tenantId, tenantId)
    return db
  }
  const state = ownerStateOf(db)
  // Not a database at all (a unit test's stand-in): there is nothing to scope.
  if (!state && mode === undefined && !is(db, PgDatabase)) return db
  if ((mode ?? state?.mode ?? ownerTransactions.get(db)) === 'off') return db
  assertTenantId(tenantId)
  if (!state) {
    throw new Error(
      'tenantDatabase: not a handle an opener returned (inside a transaction, scope the handle it began on)'
    )
  }
  let scoped = state.scoped.get(tenantId)
  if (!scoped) {
    scoped = state.scope(tenantId)
    scopeTransactions(scoped as AnyDatabase, tenantId, state.preluded)
    scopes.set(scoped, { tenantId, owner: db })
    shareRequestMemo(db, scoped)
    state.scoped.set(tenantId, scoped)
  }
  return scoped as D
}

/**
 * `db.transaction` on a scoped handle: the prelude first, then `fn` on a handle that knows it.
 * `preluded` when the driver's client has sent the prelude itself (`scopedPostgres`).
 */
function scopeTransactions(db: AnyDatabase, tenantId: string, preluded: boolean): void {
  const begin = db.transaction.bind(db)
  db.transaction = ((fn, config) =>
    begin(async tx => {
      if (!preluded) {
        await tx.execute(
          sql`select set_config('role', ${APP_ROLE}, true), set_config('app.tenant_id', ${tenantId}, true)`
        )
      }
      markScoped(tx, tenantId)
      return fn(tx)
    }, config)) as AnyDatabase['transaction']
}

/** A scoped transaction, and every savepoint opened in it. */
function markScoped(tx: AnyDatabase, tenantId: string): void {
  scopes.set(tx, { tenantId })
  const nested = tx.transaction.bind(tx)
  tx.transaction = ((fn, config) =>
    nested(async inner => {
      // Not while it is stepped back to the owner: a savepoint has the role it was opened under.
      if (scopes.has(tx)) markScoped(inner, tenantId)
      return fn(inner)
    }, config)) as AnyDatabase['transaction']
}

/**
 * The owner's handle a scoped one came from, or `db` itself when it is the owner's: for a request
 * whose work is a person's account rather than one organisation (`withAccountAuth`). Inside a
 * scoped transaction there is no other handle to give, so it throws: use {@link asDatabaseOwner}.
 */
export function ownerDatabase<D extends object>(db: D): D {
  const source = readOnlySource(db)
  if (source) return readOnlyAs(db, ownerDatabase(source))
  const scope = scopes.get(db)
  if (!scope) return db
  if (!scope.owner) throw new Error('ownerDatabase: inside a transaction, use asDatabaseOwner')
  return scope.owner as D
}

/**
 * Run `fn` as the tables' owner, past row-level security: for the few statements that cross
 * organisations or touch a table the app role may not (`RLS_REVOKED_TABLES`) in the middle of an
 * organisation's work. Every caller is on the cross-tenant allow-list with its reason.
 *
 * On a scoped handle `fn` gets the owner's handle it came from. Inside a scoped transaction it gets
 * the SAME transaction, stepped back to the owner until `fn` ends, so the work stays atomic; await
 * everything `fn` starts, and start nothing beside it. On the owner's own handle, that handle.
 */
export async function asDatabaseOwner<D extends object, T>(
  db: D,
  fn: (db: D) => Promise<T>
): Promise<T> {
  const source = readOnlySource(db)
  if (source) return asDatabaseOwner(source, owner => fn(readOnlyAs(db, owner)))
  const tx = db as unknown as AnyDatabase
  const already = stepped.get(db)
  const scope = scopes.get(db)
  if (!already && !scope) return fn(db)
  if (scope?.owner) return fn(scope.owner as D)
  // Calls that overlap or nest share one step: the last to end steps back down.
  const step = already ?? { scope: scope as { tenantId: string }, count: 0 }
  step.count++
  if (!already) {
    stepped.set(db, step)
    scopes.delete(db)
  }
  const stepDown = async () => {
    step.count--
    if (step.count > 0) return
    stepped.delete(db)
    scopes.set(db, step.scope)
    await tx.execute(sql.raw(`set local role ${APP_ROLE}`))
  }
  let result: T
  try {
    if (!already) await tx.execute(sql.raw('set local role none'))
    result = await fn(db)
  } catch (err) {
    // A caller may catch this and carry on in the transaction, so it must be the organisation's
    // again. Refused only when the transaction is already aborted, which runs nothing more.
    await stepDown().catch(() => {})
    throw err
  }
  await stepDown()
  return result
}

/**
 * The other way: run `fn` for one organisation in the middle of the OWNER's transaction, for work
 * that crosses organisations and then hands a unit's own code a handle. `fn` gets the SAME
 * transaction, stepped down to the app role and `tenantId` until it ends, so the work stays atomic;
 * then, a throw included, the transaction is the owner's again. As with {@link asDatabaseOwner},
 * await everything `fn` starts, and start nothing beside it.
 *
 * On anything but an owner's transaction it is {@link tenantDatabase}. Under `off`, the handle as it
 * is: no policy answers there, so what `fn` runs must name the organisation itself.
 */
export async function asTenant<D extends object, T>(
  db: D,
  tenantId: string,
  fn: (db: D) => Promise<T>,
  mode?: TenantScopeMode
): Promise<T> {
  const begun = ownerTransactions.get(db)
  if (begun === undefined || scopes.has(db)) return fn(tenantDatabase(db, tenantId, mode))
  if ((mode ?? begun) === 'off') return fn(db)
  assertTenantId(tenantId)
  const tx = db as unknown as AnyDatabase
  const become = (role: string, tenant: string) =>
    tx.execute(
      sql`select set_config('role', ${role}, true), set_config('app.tenant_id', ${tenant}, true)`
    )
  await become(APP_ROLE, tenantId)
  scopes.set(db, { tenantId })
  let result: T
  try {
    result = await fn(db)
  } catch (err) {
    scopes.delete(db)
    // Refused only when the transaction is already aborted, which runs nothing more.
    await become('none', '').catch(() => {})
    throw err
  }
  scopes.delete(db)
  await become('none', '')
  return result
}

/** Postgres's `unknown`: the server works the type out from the query, as it does when told nothing. */
const UNKNOWN_OID = 705

/**
 * `params` marked `unknown`, so the statement is sent whole. Given a parameter with no type,
 * postgres.js first asks the server for it and waits: a round trip for each statement, during which
 * Hyperdrive keeps a pooled connection.
 *
 * **Only for a statement inside a transaction.** Sent whole outside one, a statement is something
 * Hyperdrive's read cache answers (on unless its config turns it off), and a session or a role read
 * after it changed comes back old. The two-step form is never cached, so the others keep it.
 *
 * Text means the same under either form for these values. Any other (an array, bytes) is left alone,
 * and its statement takes the two steps.
 */
function untypedAsUnknown(client: Pick<postgres.Sql, 'typed'>, params: unknown[] | undefined) {
  return params?.map(value =>
    value === null || ['string', 'number', 'bigint', 'boolean'].includes(typeof value)
      ? client.typed((value === null ? null : String(value)) as never, UNKNOWN_OID)
      : value
  )
}

/** Every statement of `client`'s transactions, savepoints included, through {@link untypedAsUnknown}. */
function typeTransactions(client: postgres.Sql): void {
  type Nested = (...args: unknown[]) => unknown
  const within = (target: { unsafe: unknown; savepoint?: unknown }) => {
    const send = (target.unsafe as Nested).bind(target)
    target.unsafe = (query: string, params?: unknown[], ...rest: unknown[]) =>
      send(query, untypedAsUnknown(client, params), ...rest)
    if (target.savepoint) target.savepoint = around((target.savepoint as Nested).bind(target))
    return target
  }
  const around =
    (open: Nested): Nested =>
    (...args) => {
      const body = args.at(-1) as (tx: unknown) => unknown
      return open(...args.slice(0, -1), (tx: { unsafe: unknown }) => body(within(tx)))
    }
  client.begin = around(client.begin.bind(client) as Nested) as unknown as typeof client.begin
}

/** How many scoped statements may share one hold on the connection. */
const MAX_SHARED = 100

/**
 * The members of a postgres.js client drizzle calls. Calling anything else is refused by name, so a drizzle
 * upgrade that starts calling another fails the driver check instead of running unscoped.
 */
function scopedPostgres(
  client: postgres.Sql,
  raw: Pick<postgres.Sql, 'reserve' | 'begin'>,
  tenantId: string,
  maxShared: number
): postgres.Sql {
  const scope = scopeCommands(tenantId)
  // Statements in flight together share one hold on the connection where they may be
  // (`pipeline`), so reads started together still travel together. A held connection sends in strict order, so each
  // block below stays whole; the last one out lets go.
  let held: { lease: Promise<postgres.ReservedSql>; using: number; taken: number } | undefined
  // postgres.js 3.4 (an app may pin it) never answers `reserve()` on a connection it has to open while
  // `fetch_types` is off. Its `begin` works, for one more round trip. `stats` came with 4.
  const canReserve = 'stats' in client
  const run = async (query: string, params: unknown[] | undefined, values: boolean) => {
    if (!canReserve) {
      return begin(async tx => {
        const statement = tx.unsafe(query, params as never)
        return await (values ? statement.values() : statement)
      })
    }
    // Handed on after `maxShared` statements, so whatever else waits for the connection gets a turn.
    if (!held || held.taken >= maxShared) held = { lease: raw.reserve(), using: 0, taken: 0 }
    const hold = held
    hold.using++
    hold.taken++
    try {
      const connection = await hold.lease
      // Sent together, answered in order: no round trip beyond the statement's own. A failure aborts the rest, and COMMIT of
      // an aborted transaction is a ROLLBACK.
      const statement = connection.unsafe(query, untypedAsUnknown(client, params) as never)
      const sent = [
        connection.unsafe(`begin; ${scope}`),
        values ? statement.values() : statement,
        connection.unsafe('commit'),
      ]
      const settled = await Promise.allSettled(sent)
      const failed = settled.find(r => r.status === 'rejected')
      if (failed) throw failed.reason
      return (settled.at(-2) as PromiseFulfilledResult<unknown>).value
    } finally {
      hold.using--
      if (hold.using === 0) {
        if (held === hold) held = undefined
        // A hold that never opened has nothing to let go of; its statements have already failed.
        await hold.lease.then(
          connection => connection.release(),
          () => {}
        )
      }
    }
  }
  // The prelude leaves with the body's first statement, never after it: a transaction sends in
  // the order it is asked, and `execute()` asks now (a query is otherwise sent when awaited). If it fails the transaction is aborted, so
  // nothing in the body can run unscoped.
  const begin = (body: (tx: postgres.TransactionSql) => Promise<unknown>) =>
    raw.begin(async tx => {
      const prelude = tx
        .unsafe(scope)
        .execute()
        .then(
          () => null,
          (err: unknown) => ({ err })
        )
      const outcome = await body(tx).then(
        value => ({ value }),
        (err: unknown) => ({ err })
      )
      const failed = await prelude
      if (failed) throw failed.err
      if ('err' in outcome) throw outcome.err
      return outcome.value
    })
  const members: Record<string, unknown> = {
    options: client.options,
    begin,
    unsafe: (query: string, params?: unknown[]) => {
      // postgres.js's `unsafe()` in the two ways drizzle and a hook use it: lazy, sent once however
      // often it is awaited, and `.values()` settles the row shape if called in the same tick.
      let raws = false
      let rows: Promise<unknown> | undefined
      const statement = {
        values: () => {
          raws = true
          return statement
        },
        // biome-ignore lint/suspicious/noThenProperty: it is a lazy thenable on purpose, as postgres.js's own is
        then: (ok?: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
          rows ??= Promise.resolve().then(() => run(query, params, raws))
          return rows.then(ok, bad)
        },
      }
      return statement
    },
  }
  return new Proxy(members, {
    get(target, member) {
      if (typeof member === 'string' && member !== 'then' && !(member in target)) {
        return () => {
          throw new Error(`the scoped postgres.js client has no '${member}' (db/client.ts)`)
        }
      }
      return target[member as string]
    },
  }) as unknown as postgres.Sql
}

/** neon-http: the prelude and the statement in one non-interactive transaction, one HTTP request. */
function preludedNeonHttp(
  http: Pick<NeonQueryFunction<false, false>, 'query' | 'transaction'>,
  /** Asked for each statement: a read-only handle's names the time it has left. */
  prelude: () => string,
  preludeParams: string[]
): NeonQueryFunction<false, false> {
  const query = async (text: string, params?: unknown[], options?: object) => {
    const results = await http.transaction(
      [http.query(prelude(), preludeParams), http.query(text, params)],
      options
    )
    return results[1]
  }
  return Object.assign(query, { query }) as unknown as NeonQueryFunction<false, false>
}

/** The WebSocket pool (scripts, fixtures): one client per statement, inside its own transaction. */
function scopedNeonPool(pool: NeonPool, tenantId: string): NeonPool {
  const query = async (...args: unknown[]) => {
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query(SCOPE_PRELUDE, [tenantId])
      const result = await (client.query as (...a: unknown[]) => Promise<unknown>)(...args)
      await client.query('commit')
      return result
    } catch (err) {
      await client.query('rollback').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }
  return new Proxy(pool, {
    get: (target, member) => (member === 'query' ? query : Reflect.get(target, member, target)),
  })
}

/**
 * Point the Neon driver at a local proxy (`http://localhost:4444`): HTTP queries to `/sql`,
 * WebSockets to `/v2`, both unencrypted. `neonConfig` is per-isolate, and the proxy is one value
 * per process, so setting it globally is safe.
 */
export function routeNeonThroughProxy(proxy: string): void {
  const target = new URL(proxy)
  neonConfig.fetchEndpoint = `${target.origin}/sql`
  neonConfig.wsProxy = () => `${target.host}/v2`
  neonConfig.useSecureWebSocket = target.protocol === 'https:'
  neonConfig.pipelineConnect = false
}

// ---- Reading raw results -------------------------------------------------------------------

type QueryResultLike = { rows?: unknown; rowCount?: unknown; count?: unknown }

/**
 * The rows of a raw `db.execute(sql…)`, whichever driver ran it: postgres.js returns the array
 * itself, Neon a `{ rows }` object. The only way code outside this file reads one (the config
 * guard `driver-results.test.ts` enforces it).
 */
export function rows<T = Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[]
  const candidate = (result as QueryResultLike | null)?.rows
  if (Array.isArray(candidate)) return candidate as T[]
  throw new TypeError('rows(): not a query result')
}

/**
 * The number of rows an `insert` / `update` / `delete` without `.returning()` touched: postgres.js
 * reports `.count`, Neon `.rowCount`.
 */
export function affected(result: unknown): number {
  const r = (result ?? {}) as QueryResultLike
  const value = typeof r.rowCount === 'number' ? r.rowCount : r.count
  return typeof value === 'number' ? value : 0
}

// ---- Reading driver errors -----------------------------------------------------------------

/**
 * The Postgres SQLSTATE (`23505`, `40001`…) of a driver error, wherever it hangs: both drivers put
 * `code` on their own error (postgres.js, Neon's `NeonDbError`) and drizzle wraps that, so the
 * `cause` chain is walked. The only way code outside this file reads one (the config guard
 * `driver-results.test.ts` enforces it).
 */
export function pgErrorCode(err: unknown): string | undefined {
  let current = err
  for (let depth = 0; current && depth < 5; depth++) {
    const code = typeof current === 'object' ? (current as { code?: unknown }).code : undefined
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

/**
 * The constraint a driver error names, wherever it hangs: postgres.js calls it `constraint_name`,
 * Neon's `NeonDbError` and its pool's `pg` error `constraint`, and drizzle wraps either, so the
 * `cause` chain is walked as {@link pgErrorCode} walks it.
 */
function pgConstraintName(err: unknown): string | undefined {
  let current = err
  for (let depth = 0; current && depth < 5; depth++) {
    if (typeof current === 'object') {
      const { constraint_name, constraint } = current as {
        constraint_name?: unknown
        constraint?: unknown
      }
      const name = constraint_name ?? constraint
      if (typeof name === 'string' && name) return name
    }
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

/**
 * A unique / primary-key violation (`23505`), under either driver. With `constraint`, only a
 * violation of THAT constraint (`'tenants_slug_unique'`), so a route can answer a 409 for the one
 * it expects and let any other surface as the bug it is.
 */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  if (pgErrorCode(err) !== '23505') return false
  return constraint === undefined || pgConstraintName(err) === constraint
}

// ---- Node-side (scripts, tests) ------------------------------------------------------------

/**
 * Every handle from `getScriptDatabase`, per schema and then per driver and URL, so
 * `closeAllDatabases()` ends all of them.
 */
const scriptHandles = new Map<DatabaseSchema, Map<string, DatabaseHandle<DatabaseSchema>>>()

/**
 * A pooled handle for scripts and tests (max 5) over `schema` (the app's barrel), memoised per
 * schema, driver and URL. `env` carries the driver vars — a script passes `process.env`, where
 * `.dev.vars` / `.env.test` put them; this file never reads `process` itself. Not for the Worker —
 * the request path must go through `openDatabase` so the client is ended per request.
 */
export function getScriptDatabase<S extends DatabaseSchema>(
  url: string,
  env: { readonly [key: string]: string | undefined },
  schema: S,
  max = 5
): SchemaDatabase<S> {
  const scoped: DatabaseEnv = {
    DATABASE_DRIVER: env.DATABASE_DRIVER,
    NEON_LOCAL_PROXY: env.NEON_LOCAL_PROXY,
    DATABASE_URL: url,
    TENANT_SCOPE_MODE: 'off',
  }
  const key = `${databaseDriver(scoped)} ${url}`
  let bySchema = scriptHandles.get(schema)
  if (!bySchema) {
    bySchema = new Map()
    scriptHandles.set(schema, bySchema)
  }
  let handle = bySchema.get(key) as DatabaseHandle<S> | undefined
  if (!handle) {
    handle = openDatabase(scoped, schema, { max, poolOnly: true })
    bySchema.set(key, handle as DatabaseHandle<DatabaseSchema>)
  }
  return handle.db
}

/** Test teardown: end every script handle and every lent client. Safe to call repeatedly. */
export async function closeAllDatabases(): Promise<void> {
  const handles = [...scriptHandles.values()].flatMap(bySchema => [...bySchema.values()])
  scriptHandles.clear()
  await Promise.all([...handles.map(h => h.close()), closeLentClients()])
}
