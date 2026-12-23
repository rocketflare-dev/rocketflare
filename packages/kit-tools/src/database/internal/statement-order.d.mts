/**
 * Hand-written types for `statement-order.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `packages/kit-tools/tests/config/statement-order.test.ts` typechecks against this.
 */

export interface ForeignKeyOrderIssue {
  /** The table the foreign key is on. */
  table: string
  constraint: string
  /** The table it references, and the referenced columns (sorted). */
  references: string
  columns: string[]
  /** 1-based statement numbers: the foreign key, and the last statement making its key unique. */
  at: number
  uniqueAt: number
}

export function foreignKeyOrderIssues(sql: string): ForeignKeyOrderIssue[]

export function orderForeignKeys(sql: string): { sql: string; moved: ForeignKeyOrderIssue[] }
