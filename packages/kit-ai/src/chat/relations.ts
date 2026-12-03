/**
 * The chat unit's relation parts: the `many()` fields it adds to the shell's `relations()` calls
 * on `users` and `tenants` (`db/schema/relations.ts`), spread there while the unit is registered.
 * `../relations.ts` says why a package exports parts.
 */

import type { TableRelationsHelpers } from 'drizzle-orm'
import { conversations } from './tables/conversations'

/** The chat unit's `many()` fields on `users`. */
export const chatUserRelations = ({ many }: TableRelationsHelpers<'users'>) => ({
  conversations: many(conversations),
})

/** The chat unit's `many()` fields on `tenants`. */
export const chatTenantRelations = ({ many }: TableRelationsHelpers<'tenants'>) => ({
  conversations: many(conversations),
})
