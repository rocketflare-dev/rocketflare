/** Hand-written types for `schema-reach.mjs` (the workspace has no `allowJs`). */
export const SCHEMA_BARREL: string
export function stripComments(code: string): string
export function specifiersOf(code: string): string[]
export function resolveExport(exports: unknown, subpath: string): string | null
export function schemaReach(root: string): (Set<string> & { unresolved: string[] }) | null
export function conflictsInSchema(
  root: string,
  conflicted: readonly string[],
  onUnresolved?: (unresolved: string[]) => void
): string[]
