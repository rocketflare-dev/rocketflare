/**
 * Run `fn` for one organisation: on `db` scoped to it (`tenantDatabase`, `db/client.ts`) under
 * `enforce`, on `db` as it is under `off` (`mode` undefined: as the handle was opened). No transaction is held around `fn`: each statement
 * carries the scope itself. A throw clears the invocation's memo, which may hold what `fn` read of
 * a write that was then rolled back.
 */
import type { KitDatabase, TenantScopeMode } from '../client'
import { tenantDatabase } from '../client'
import { forgetForRequest } from './request-memo'

export { scopedTenantOf, TenantScopeConflictError, type TenantScopeMode } from '../client'

export async function withTenantScope<D extends KitDatabase, T>(
  db: D,
  tenantId: string,
  mode: TenantScopeMode | undefined,
  fn: (db: D) => Promise<T>
): Promise<T> {
  const scoped = tenantDatabase(db, tenantId, mode)
  if (scoped === db) return fn(db)
  try {
    return await fn(scoped)
  } catch (err) {
    forgetForRequest(db, '')
    throw err
  }
}
