/**
 * Hand-written types for `destructive-sql.mjs` (the workspace has no `allowJs`). Keep in step with
 * the module; `apps/web/tests/kit-only/replant-database.test.ts` typechecks against this.
 */
import type { Statement } from './sql-lexer.mjs'

export const EXPLAINED_SUFFIX: string
export interface SupersededDrop {
  readonly table: string
  readonly constraint: string
  readonly unit: string
  readonly supplement: string
}
export const SUPERSEDED_DROPS: readonly SupersededDrop[]

export interface Flagged {
  index: number
  line: number
  text: string
  kind: string
  why: string
}
export interface Explanation {
  statement: string
  reason: string
}
export interface Explanations {
  entries: Explanation[]
  problems: string[]
}

export function classifyStatement(statement: Statement): { kind: string; why: string } | null
export function destructiveStatements(sql: string): Flagged[]
export function removeSupersededDrops(
  sql: string,
  drops?: readonly SupersededDrop[]
): { text: string; removed: { text: string; by: string }[] }
export function readExplanations(file: string): Explanations
export function checkMigration(input: { sql: string; explanations?: Explanations }): {
  ok: boolean
  flagged: Flagged[]
  explained: (Flagged & { reason: string })[]
  unexplained: Flagged[]
  stale: Explanation[]
  problems: string[]
}
