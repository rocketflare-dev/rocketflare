/**
 * Hand-written types for `parity-lib.mjs` (the workspace has no `allowJs`). Keep in step with the
 * module; `apps/web/tests/kit-only/replant-database.test.ts` typechecks against this.
 */

export type Query = (text: string, params?: unknown[]) => Promise<any[]>

export interface ParitySnapshot {
  tables: Record<string, { rows: number; rls: boolean; force: boolean }>
  tenants: Record<string, Record<string, number>>
  policies: string[]
  grants: string[]
  defaults: string[]
  roles: string[]
}

export function collectParity(
  transaction: (fn: (query: Query) => Promise<void>) => Promise<void>
): Promise<ParitySnapshot>
export function diffParity(
  before: ParitySnapshot,
  after: ParitySnapshot,
  options?: { roleMap?: Record<string, string> }
): string[]
export function compareParity(
  before: ParitySnapshot,
  after: ParitySnapshot,
  options?: {
    roleMap?: Record<string, string>
    added?: Set<string>
    /** A table the migration renamed, `{ old: new }`: before's read as the new name. */
    renames?: Record<string, string>
  }
): { differences: string[]; added: string[] }
export function tablesCreatedBy(sql: string): Set<string>
/** The tables a migration's SQL renames, `{ old: new }`. */
export function tablesRenamedBy(sql: string): Record<string, string>
/** A snapshot with each renamed table read under its new name; its policies without their own names. */
export function renameTables(
  snapshot: ParitySnapshot,
  renames: Record<string, string>
): ParitySnapshot
export function summarise(snapshot: ParitySnapshot): string
