/**
 * The knowledge unit's relation parts: the `many()` fields it adds to the shell's `relations()`
 * calls on `users` and `tenants` (`db/schema/relations.ts`), spread there while the unit is
 * registered. `../relations.ts` says why a package exports parts.
 */

import type { TableRelationsHelpers } from 'drizzle-orm'
import { chunks } from './tables/chunks'
import { documents } from './tables/documents'

/** The knowledge unit's `many()` fields on `users`. */
export const knowledgeUserRelations = ({ many }: TableRelationsHelpers<'users'>) => ({
  documents: many(documents),
})

/** The knowledge unit's `many()` fields on `tenants`. */
export const knowledgeTenantRelations = ({ many }: TableRelationsHelpers<'tenants'>) => ({
  documents: many(documents),
  chunks: many(chunks),
})
