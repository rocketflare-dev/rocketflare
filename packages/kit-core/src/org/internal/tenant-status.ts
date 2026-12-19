/**
 * An organisation's status, read once per invocation: whether it is `active` or `suspended` (a
 * deleted one reads `null`), and the name a run's prompt shows. Every invocation asks it (a job's
 * tenant check, a run's start and its step, a requester's grant), so it goes through the
 * invocation's memo (`db/internal/request-memo.ts`) under `<tenantId>:kit:tenant`. Every write to
 * the status or the name forgets it on the handle it was given (`forgetTenantStatus`): the
 * suspension, the deletion, a rename, an IdP rename.
 */
import { eq } from 'drizzle-orm'
import type { KitDatabase } from '../../db/client'
import {
  forgetForRequest,
  invocationKey,
  primeForRequest,
  rememberForRequest,
} from '../../db/internal/request-memo'
import { tenants } from '../tables/tenants'

/** What the invocation remembers of an organisation. */
export interface TenantStatus {
  status: 'active' | 'suspended'
  name: string
}

const tenantKey = (tenantId: string) => invocationKey(tenantId, 'tenant')

/** The organisation's status and name, or `null` when it does not exist. */
export function tenantStatusOf(db: KitDatabase, tenantId: string): Promise<TenantStatus | null> {
  return rememberForRequest(db, tenantKey(tenantId), async () => {
    const [row] = await db
      .select({ status: tenants.status, name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
    return row ?? null
  })
}

/** `true` while the organisation exists and is not suspended. */
export async function tenantIsActive(db: KitDatabase, tenantId: string): Promise<boolean> {
  return (await tenantStatusOf(db, tenantId))?.status === 'active'
}

/** What a wider read already answered (the session's one query, an API key's row). */
export function primeTenantStatus(db: object, tenantId: string, tenant: TenantStatus): void {
  primeForRequest(db, tenantKey(tenantId), { status: tenant.status, name: tenant.name })
}

/** Forget the organisation's status and name: called by every write to either. */
export function forgetTenantStatus(db: object, tenantId: string): void {
  forgetForRequest(db, tenantKey(tenantId))
}
