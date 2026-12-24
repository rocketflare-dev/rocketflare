/**
 * `users.external_only`: an account that exists because its owner used a public site's link, and has
 * never been staff anywhere. An account is otherwise the record that somebody was let in, which is
 * what a returning sign-in (`./admission.ts`) and founding an organisation (`org/tenants.ts`) go by.
 * Whatever writes a staff membership calls `markLetIn` in the same breath. Private to kit-core.
 */
import { and, eq } from 'drizzle-orm'
import type { KitDatabase } from '../db/client'
import { users } from './tables/users'

/** The person is staff now, and from here on somebody who was. */
export async function markLetIn(db: KitDatabase, userId: string): Promise<void> {
  await db
    .update(users)
    .set({ externalOnly: false })
    .where(and(eq(users.id, userId), eq(users.externalOnly, true)))
}
