/**
 * Hand-written types for `migrations-carry.mjs` (the workspace has no `allowJs`). Keep in step with
 * the module; `apps/web/tests/kit-only/replant-database.test.ts` typechecks against this.
 */

export interface Refusal {
  file?: string
  line?: number
  path?: string
  what: string
}

export function rewriteSqlRole(
  sql: string,
  legacy: string,
  role: string
): { text: string; replaced: number; refused: Refusal[] }
export function rewriteSnapshotRole(
  snapshot: unknown,
  legacy: string,
  role: string
): { snapshot: unknown; replaced: number; refused: Refusal[] }
export function carryMigrations(
  dir: string,
  legacy: string,
  options?: { write?: boolean; role?: string }
): {
  files: { path: string; replaced: number }[]
  replaced: number
  refused: Refusal[]
  written: boolean
}
