/**
 * Hand-written types for `sql-lexer.mjs` (the workspace has no `allowJs`). Keep in step with the
 * module; `apps/web/tests/kit-only/replant-database.test.ts` typechecks against this.
 */

interface Span {
  text: string
  start: number
  end: number
}
export type Token =
  | (Span & { type: 'word'; value: string })
  | (Span & { type: 'ident'; value: string })
  | (Span & { type: 'string' })
  | (Span & { type: 'dollar'; body: string; bodyStart: number })
  | (Span & { type: 'param' | 'number' | 'op' | 'semicolon' })

export interface Statement {
  tokens: Token[]
  start: number
  end: number
  line: number
  /** The statement as one line: its tokens joined by single spaces, comments gone. */
  text: string
}

export class SqlLexError extends Error {
  offset: number
  constructor(message: string, offset: number)
}
export function lineOf(text: string, offset: number): number
export function lex(sql: string): Token[]
export function splitStatements(sql: string): Statement[]
