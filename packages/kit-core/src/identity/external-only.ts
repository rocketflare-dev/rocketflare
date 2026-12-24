/**
 * `users.external_only`: an account that exists because its owner used a public site's link, and has
 * never been staff anywhere. An account is otherwise the record that somebody was let in, which is
 * what a returning sign-in (`./admission.ts`) and founding an organisation (`org/tenants.ts`) go by.
 * Whatever writes a staff membership or the platform role calls `markLetIn` (or clears the column) in
 * the same breath, and so does whatever ends one, for a membership that an app's own code wrote. The
 * deletion of an account goes by it (`./internal/former-external.ts`). Private to kit-core.
 */
import { and, eq } from 'drizzle-orm'
import type { KitDatabase } from '../db/client'
import { roleMatrixIfAny } from '../permissions/internal/abilities'
import { staffRoles } from '../permissions/roles'
import type { CoreUnit } from '../units/units'
import { users } from './tables/users'

/** Whether whoever holds `role` is the organisation's own; not for a role the app no longer declares. */
export function isStaffRole(units: readonly CoreUnit[], role: string): boolean {
  const matrix = roleMatrixIfAny(units)
  return !matrix || staffRoles(matrix).includes(role)
}

/** The person is staff now, and from here on somebody who was. */
export async function markLetIn(db: KitDatabase, userId: string): Promise<void> {
  await db
    .update(users)
    .set({ externalOnly: false })
    .where(and(eq(users.id, userId), eq(users.externalOnly, true)))
}
