/**
 * The migration `pnpm examples remove --apply` writes for a removed surface's feature flags
 * (`flagCleanupSql`): run against the database, it deletes those flags' platform rows and every
 * organisation's override of them, and leaves every other flag's rows alone.
 */

import { featureFlags, tenantFeatureOverrides } from '@kit-app/db/schema'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { eq, inArray, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { flagCleanupSql } from '../../src/plugins/internal/examples-lib.mjs'

const db = setupTestDatabase()
// This file's own keys: written straight to the tables, so no registry entry is needed.
const GONE = ['examples-flags-test-a', 'examples-flags-test-b']
const KEPT = 'examples-flags-test-kept'

describe('the examples flag-cleanup migration', () => {
  it('deletes the removed flags and their overrides, and nothing else', async () => {
    const one = await createTestTenantWithUser(db)
    const two = await createTestTenantWithUser(db)
    await db
      .insert(featureFlags)
      .values([...GONE, KEPT].map(key => ({ key })))
      .onConflictDoNothing()
    await db
      .insert(tenantFeatureOverrides)
      .values([
        { tenantId: one.tenant.id, flagKey: GONE[0] as string, enabled: true },
        { tenantId: two.tenant.id, flagKey: GONE[1] as string, enabled: false },
        { tenantId: one.tenant.id, flagKey: KEPT, enabled: true },
      ])
      .onConflictDoNothing()

    // As the migrator runs it: one statement per breakpoint.
    for (const statement of flagCleanupSql(GONE).split('--> statement-breakpoint')) {
      await db.execute(sql.raw(statement))
    }

    const flags = await db
      .select({ key: featureFlags.key })
      .from(featureFlags)
      .where(inArray(featureFlags.key, [...GONE, KEPT]))
    expect(flags.map(f => f.key)).toEqual([KEPT])
    const overrides = await db
      .select({ key: tenantFeatureOverrides.flagKey })
      .from(tenantFeatureOverrides)
      .where(inArray(tenantFeatureOverrides.flagKey, [...GONE, KEPT]))
    expect(overrides.map(o => o.key)).toEqual([KEPT])

    await db.delete(featureFlags).where(eq(featureFlags.key, KEPT))
  })
})
