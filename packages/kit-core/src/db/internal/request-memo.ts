/**
 * Facts remembered for ONE request, keyed on the request's database client.
 *
 * `databaseMiddleware` opens a new client for every request under both drivers and begins its memo
 * here (`beginRequestMemo`); the memo is a `WeakMap` entry on that client, so it lives exactly as
 * long as the request's handle and nothing is ever kept across requests. A client that never began
 * one (a job's or a cron's handle, a script's, a test's shared handle, a second `openDatabase`, a
 * plain `db.transaction`'s `tx`) remembers nothing: `rememberForRequest` runs the load every time.
 *
 * The one client that joins a request's memo is `withTenantScope`'s transaction
 * (`TENANT_SCOPE_MODE=enforce`, `shareRequestMemo`): it IS the request's work, on the request's
 * tenant, and the scope clears the whole memo if the transaction rolls back, so a value read from
 * an uncommitted write never outlives it.
 *
 * What may be remembered: a fact that does not change within one request apart from a write the
 * same request makes, which then calls `forgetForRequest` for the keys it touched. A key names
 * everything the value depends on, the tenant first (`unit-off:<tenantId>:<unitId>`). The
 * in-flight promise is shared, so parallel callers wait on one statement; a rejected load is
 * dropped, never kept, and the next caller reads again.
 */

type Memo = Map<string, Promise<unknown>>

const memos = new WeakMap<object, Memo>()

/** Start a request's memo on its own client (`databaseMiddleware`, once per request). */
export function beginRequestMemo(db: object): void {
  memos.set(db, new Map())
}

/**
 * Let `to` (a transaction on the request's client: `withTenantScope`'s) read and fill the memo
 * `from` began. Nothing happens when `from` began none.
 */
export function shareRequestMemo(from: object, to: object): void {
  const memo = memos.get(from)
  if (memo) memos.set(to, memo)
}

/**
 * `load()`, remembered under `key` for the rest of the request `db` belongs to. On a client that
 * began no request memo, `load()` every time. A rejected load is forgotten, so it is never served.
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
