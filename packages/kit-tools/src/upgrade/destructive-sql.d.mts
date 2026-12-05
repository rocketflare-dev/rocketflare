/** Hand-written types for `destructive-sql.mjs` (the workspace has no `allowJs`). */
import type { Statement } from './sql-lexer.mjs'

export interface Flagged {
  index: number
  line: number
  text: string
  kind: string
  why: string
}

export function classifyStatement(statement: Statement): { kind: string; why: string } | null
export function destructiveStatements(sql: string): Flagged[]
export function reviewStatement(statement: Statement): { kind: string; why: string } | null
export function reviewStatements(sql: string): Flagged[]
