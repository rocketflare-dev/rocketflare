/** Hand-written types for `schema-reach.mjs` (the workspace has no `allowJs`). */
export const SCHEMA_BARREL: string
export function specifiersOf(code: string): string[]
export function schemaReach(root: string): Set<string> | null
export function conflictsInSchema(root: string, conflicted: readonly string[]): string[]
