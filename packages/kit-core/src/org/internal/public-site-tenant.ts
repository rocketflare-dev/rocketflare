/**
 * The organisation a public site host belongs to, from its binding (`http/internal/public-site-hosts.ts`).
 */
import { eq } from 'drizzle-orm'
import type { CoreConfig } from '../../config'
import { asDatabaseOwner, type KitDatabase } from '../../db/client'
import { invocationKey, rememberForRequest } from '../../db/internal/request-memo'
import type { PublicSiteBinding } from '../../http/internal/public-site-hosts'
import { type Tenant, tenants } from '../tables/tenants'
import { resolveOwnerTenant } from './tenant-creation'

/**
 * The tenant `binding` names, or null when it is deleted or not `active`. Null too for a binding
 * that names none (`tenant.by` is `unit`): the caller refuses there, or finds an owner its own way.
 *
 * A tenant bound by id is read once per request. Its key starts with `tenantStatusOf`'s, so every
 * write to the status or the name (`forgetTenantStatus`) forgets both.
 */
export async function resolvePublicSiteTenant(
  db: KitDatabase,
  config: Pick<CoreConfig, 'TENANCY_MODE'>,
  binding: PublicSiteBinding
): Promise<Tenant | null> {
  const { tenant } = binding
  if (tenant.by === 'unit') return null
  if (tenant.by === 'single') {
    return config.TENANCY_MODE === 'single' ? resolveOwnerTenant(db, config) : null
  }
  const { tenantId } = tenant
  const row = await rememberForRequest(db, invocationKey(tenantId, 'tenant-row'), async () => {
    // The host's organisation is not the caller's: a scoped handle would not see it.
    const [found] = await asDatabaseOwner(db, everywhere =>
      everywhere.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1)
    )
    return found ?? null
  })
  return row?.status === 'active' ? row : null
}
