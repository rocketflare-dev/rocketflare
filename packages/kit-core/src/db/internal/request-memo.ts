/**
 * Facts remembered for ONE invocation, keyed on the invocation's database client.
 *
 * Every invocation opens its own client: a request, a queue message, a cron tick, an inbound email
 * and each Workflow step. The platform's opener begins the memo on it (kit-platform-cloudflare's
 * `cloudflareDatabase`; `databaseMiddleware` begins it too, for an opener that does not), and the
 * memo is a `WeakMap` entry on that client, so it lives exactly as long as the invocation's handle
 * and nothing is ever kept across invocations or isolates. A client that never began one (a
 * script's, a test's shared handle, a plain `db.transaction`'s `tx`) remembers nothing:
 * `rememberForRequest` runs the load every time. The names say "request" because kit-sdk's `db`
 * published them before the memo reached the other invocations.
 *
 * The one other client that joins an invocation's memo is its handle scoped to an organisation
 * (`tenantDatabase`, `shareRequestMemo`): it IS the invocation's work. `withTenantScope` clears the
 * whole memo when its work throws, so a value read from a write that was rolled back never outlives it.
 *
 * What may be remembered: a fact that does not change within one invocation apart from a write the
 * same invocation makes, which then calls `forgetForRequest` for the keys it touched. A key starts
 * with the tenant id and names everything else the value depends on, the person included; the kit's own keys are
 * `<tenantId>:kit:<fact>` (`invocationKey`), a unit's `<tenantId>:<unitId>:…`. The in-flight
 * promise is shared, so parallel callers wait on one statement; a rejected load is dropped, never
 * kept, and the next caller reads again.
 */

type Memo = Map<string, Promise<unknown>>

const memos = new WeakMap<object, Memo>()

/**
 * Start an invocation's memo on its own client (the platform's opener, once per client). A client
 * that already began one keeps it.
 */
export function beginRequestMemo(db: object): void {
  if (!memos.has(db)) memos.set(db, new Map())
}

/** The key of a fact the kit remembers about one organisation: `<tenantId>:kit:<fact>`. */
export function invocationKey(tenantId: string, fact: string): string {
  return `${tenantId}:kit:${fact}`
}

/**
 * Remember `value` under `key` as if a load had just answered it: for a fact the invocation already
 * read in a wider statement (the session's one query reads the tenant, its flags and its unit
 * settings). Never replaces a value already held. A no-op on a client with no memo.
 */
export function primeForRequest<T>(db: object, key: string, value: T): void {
  const memo = memos.get(db)
  if (memo && !memo.has(key)) memo.set(key, Promise.resolve(value))
}

/**
 * Let `to` (the request's handle scoped to its organisation: `tenantDatabase`'s) read and fill the memo
 * `from` began. Nothing happens when `from` began none.
 */
export function shareRequestMemo(from: object, to: object): void {
  const memo = memos.get(from)
  if (memo) memos.set(to, memo)
}

/**
 * `load()`, remembered under `key` for the rest of the invocation `db` belongs to. On a client that
 * began no memo, `load()` every time. A rejected load is forgotten, so it is never served.
 */
export function rememberForRequest<T>(db: object, key: string, load: () => Promise<T>): Promise<T> {
  const memo = memos.get(db)
  if (!memo) return load()
  const held = memo.get(key)
  if (held) return held as Promise<T>
  const loading = (async () => load())()
  memo.set(key, loading)
  loading.catch(() => {
    if (memo.get(key) === loading) memo.delete(key)
  })
  return loading
}

/**
 * Forget every key starting `prefix` in the memo `db` belongs to: called by a write after it
 * changes what those keys remember (`''` forgets everything). A no-op on a client with no memo.
 */
export function forgetForRequest(db: object, prefix: string): void {
  const memo = memos.get(db)
  if (!memo) return
  for (const key of [...memo.keys()]) if (key.startsWith(prefix)) memo.delete(key)
}
