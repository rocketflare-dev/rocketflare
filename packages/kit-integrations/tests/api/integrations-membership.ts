/** Removes a membership the way the app does (the cascade is the database's own). */
import { tenantUsers } from '@kit-app/db/schema'
import type { setupTestDatabase } from '@rocketflare/kit-testkit/fixtures/db'
import { and, eq } from 'drizzle-orm'

export async function unlinkUserFromTenant(
  tx: ReturnType<typeof setupTestDatabase>,
  userId: string,
  tenantId: string
) {
  await tx
    .delete(tenantUsers)
    .where(and(eq(tenantUsers.userId, userId), eq(tenantUsers.tenantId, tenantId)))
}
