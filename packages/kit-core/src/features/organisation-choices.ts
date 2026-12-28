/**
 * Every organisation's own choice on a flag, dropped: a global admin's decision is the last word in a
 * single-tenant app, which has no overrides page to show an organisation that turned it off. On its own because it
 * is the one flag write that names no organisation (`CORE_UNSCOPED_ALLOWLIST`).
 */
import type { FeatureName } from '@rocketflare/kit-contracts/registry/features'
import { and, eq } from 'drizzle-orm'
import type { KitDatabase } from '../db/client'
import { tenantFeatureOverrides } from './tables/feature-flags'

export async function clearOrganisationChoices(db: KitDatabase, key: FeatureName): Promise<void> {
  await db
    .delete(tenantFeatureOverrides)
    .where(
      and(
        eq(tenantFeatureOverrides.flagKey, key),
        eq(tenantFeatureOverrides.source, 'organisation')
      )
    )
}
