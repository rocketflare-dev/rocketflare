/**
 * The two cross-tenant reads of the receiving webhook route (`./webhooks-receive.ts`), and nothing
 * else. A vendor's delivery arrives with no session, so before it the route knows no organisation:
 *
 * - `endpointOwner` — an `endpoint` delivery names its endpoint by id, a random uuid that is the
 *   URL itself; the row's organisation is read by that id alone;
 * - `accountOwner` — an `app` delivery names the vendor's account once its signature has verified
 *   with the operator's app secret; the organisation is read through the unique index on
 *   `integration_installations (integration_id, external_tenant_id)`.
 *
 * Each answers **only the organisation's id**, or null: never a secret, a setting or a row. The
 * route then reads everything else under that id (`where tenant_id = <owner>`), as every other
 * service does. Both are in `CORE_UNSCOPED_ALLOWLIST` (`kit-tools/checks/unscoped`) with this reason.
 *
 * The selected column is named outside the functions (`OWNER_OF`), so the unscoped scanner reads
 * these queries for what they are, with no tenant predicate, and the allow-list entry holds them.
 */
import { and, eq } from 'drizzle-orm'
import type { IntegrationsDatabase } from './internal/database'
import { integrationInstallations, integrationWebhookEndpoints } from './schema'

const OWNER_OF = {
  endpoint: integrationWebhookEndpoints.tenantId,
  installation: integrationInstallations.tenantId,
} as const

/** The organisation an endpoint belongs to, by its id alone; null when there is none. */
export async function endpointOwner(
  db: IntegrationsDatabase,
  endpointId: string
): Promise<string | null> {
  const [row] = await db
    .select({ owner: OWNER_OF.endpoint })
    .from(integrationWebhookEndpoints)
    .where(eq(integrationWebhookEndpoints.id, endpointId))
    .limit(1)
  return row?.owner ?? null
}

/**
 * The organisation whose installation of `integrationId` is bound to the vendor's `account`; null
 * when none is. The unique index makes it at most one.
 */
export async function accountOwner(
  db: IntegrationsDatabase,
  integrationId: string,
  account: string
): Promise<string | null> {
  const [row] = await db
    .select({ owner: OWNER_OF.installation })
    .from(integrationInstallations)
    .where(
      and(
        eq(integrationInstallations.integrationId, integrationId),
        eq(integrationInstallations.externalTenantId, account)
      )
    )
    .limit(1)
  return row?.owner ?? null
}
