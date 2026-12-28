/**
 * The pure half of `pnpm db:generate`'s scratch check (`packages/kit-tools/bin/db-generate.ts`): which migration
 * files a generate run added, the throwaway database's URL, and the plain-words report of a
 * migration Postgres refused. Unit-tested in `tests/config/migration-check.test.ts`.
 *
 * Why the check exists: drizzle-kit can write a statement before the one it depends on — a
 * composite FOREIGN KEY ahead of the UNIQUE it references, in the same migration — and the
 * failure only shows when someone applies it. Applying every migration to an EMPTY scratch
 * database right after generating catches it while the file is still unapplied and editable.
 */

import { is } from 'drizzle-orm'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** The `NNNN_*.sql` files in `after` that were not in `before`, sorted. */
export function newMigrationFiles(before: readonly string[], after: readonly string[]): string[] {
  const seen = new Set(before)
  return after.filter(f => /^\d{4}_.+\.sql$/.test(f) && !seen.has(f)).sort()
}

/**
 * Why a `drizzle-kit generate` run that exited 0 still failed, or null. drizzle-kit asks a question
 * when one diff both drops and creates a table or a column (created, or renamed from the dropped
 * one?); with no terminal to ask it on it gives up, writes nothing and exits 0. A run that wrote no
 * migration and did not say the schema is unchanged is that run. `output` is what it printed.
 */
export function unansweredGenerate(run: {
  readonly added: readonly string[]
  readonly output: string
}): string | null {
  if (run.added.length > 0 || /nothing to migrate/i.test(run.output)) return null
  return (
    'drizzle-kit wrote no migration, and did not say the schema is unchanged: it had a question ' +
    '(is a table or column new, or renamed from one this change drops?) and no terminal to ask it ' +
    'on. Run `pnpm db:generate` in a terminal and answer it, or generate the change in two steps: ' +
    'the removal first, then the addition.'
  )
}

/**
 * Where the scratch check may run: a local Postgres only. It creates and drops a database, which
 * a hosted branch (Neon) may refuse and should never be asked to do on a person's behalf.
 */
export function scratchCheckRefusal(databaseUrl: string | undefined): string | null {
  if (!databaseUrl) return 'DATABASE_URL is not set (apps/web/.dev.vars)'
  let host: string
  try {
    host = new URL(databaseUrl).hostname.toLowerCase()
  } catch {
    return 'DATABASE_URL is not a URL'
  }
  if (!LOCAL_HOSTS.has(host)) return `DATABASE_URL points at ${host}, not a local Postgres`
  return null
}

/** What a connection that never reached Postgres reports: Node's codes, postgres.js's, and 57P03 (starting up). */
const NOT_REACHED = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'CONNECT_TIMEOUT',
  'CONNECTION_CLOSED',
  '57P03',
]

/**
 * Why the scratch database could not be created, and what to run when nothing answered. `localhost`
 * is two addresses, so Node reports a refused connection as an `AggregateError` with no message.
 */
export function scratchCreateFailure(error: unknown): string {
  const e = (error ?? {}) as ErrorLike & { errors?: unknown }
  const inner = Array.isArray(e.errors) ? (e.errors as ErrorLike[]) : []
  const said = [e, ...inner].map(x => x.message).find(m => typeof m === 'string' && m !== '')
  const code = [e, ...inner].map(x => x.code).find(c => typeof c === 'string')
  const why = String(said ?? code ?? error)
  return typeof code === 'string' && NOT_REACHED.includes(code)
    ? `the dev database does not answer (${why}): start it with \`pnpm dev:db:up\`, then run \`pnpm db:generate --check\``
    : `could not create a scratch database (${why})`
}

/** A database name nobody else uses: `<dev db>_gencheck_<suffix>`, kept within 63 bytes. */
export function scratchDatabaseName(databaseUrl: string, suffix: string): string {
  const base = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, '')) || 'postgres'
  const clean = base.replace(/[^a-z0-9_]/gi, '_').toLowerCase()
  const tail = `_gencheck_${suffix.replace(/[^a-z0-9]/gi, '').toLowerCase()}`
  return `${clean.slice(0, 63 - tail.length)}${tail}`
}

/** `databaseUrl` with its database swapped for `name`. */
export function withDatabase(databaseUrl: string, name: string): string {
  const url = new URL(databaseUrl)
  url.pathname = `/${name}`
  return url.toString()
}

interface ErrorLike {
  message?: unknown
  code?: unknown
  detail?: unknown
  hint?: unknown
  cause?: unknown
}

/**
 * What to print when the migrations do not apply to an empty database: the new files, what
 * Postgres said (the innermost cause — drizzle wraps it as `Failed query: …`), the statement, and
 * what to do about it.
 */
export function describeMigrationFailure(error: unknown, added: readonly string[]): string[] {
  const chain: ErrorLike[] = []
  let current: unknown = error
  for (let depth = 0; current && typeof current === 'object' && depth < 5; depth++) {
    chain.push(current as ErrorLike)
    current = (current as ErrorLike).cause
  }
  const root = chain.at(-1) ?? { message: String(error) }
  const top = chain[0] ?? root
  const said = typeof root.message === 'string' ? root.message : String(error)
  const failedQuery =
    typeof top.message === 'string'
      ? top.message.match(/^Failed query: ([\s\S]*?)(\nparams:|$)/)
      : null
  const statement = failedQuery?.[1]?.trim()
  const lines = [
    '✖ The migrations do not apply to an empty database — Postgres refused one:',
    `    ${said}${typeof root.code === 'string' ? ` (${root.code})` : ''}`,
  ]
  if (typeof root.detail === 'string') lines.push(`    detail: ${root.detail}`)
  if (typeof root.hint === 'string') lines.push(`    hint: ${root.hint}`)
  if (statement) {
    const short = statement.length > 400 ? `${statement.slice(0, 400)}…` : statement
    lines.push('  The statement:', `    ${short}`)
  }
  if (root.code === '42703') {
    lines.push(
      '  A column that does not exist YET is usually one this migration adds further down:',
      '  drizzle-kit can write a generated column (`GENERATED ALWAYS AS (…)`) or an index that',
      '  reads a new column before the `ADD COLUMN` for it. Move the `ADD COLUMN` statements first.'
    )
  }
  lines.push(
    added.length > 0
      ? `  New in this run: ${added.map(f => `migrations/${f}`).join(', ')} — written, applied nowhere.`
      : '  (Checked every migration; none was new in this run.)',
    '  Fix the SQL by hand before anyone runs `pnpm db:migrate` (.claude/rules/kit/database.md — e.g.',
    '  drizzle-kit can put a composite FOREIGN KEY before the UNIQUE it needs: move it after),',
    '  then check again with `pnpm db:generate --check`.'
  )
  return lines
}

export interface GeneratedColumnOrderIssue {
  table: string
  /** The generated column whose expression reads `column`. */
  generated: string
  column: string
  /** 1-based statement numbers in the file. */
  usedAt: number
  addedAt: number
}

const ALTER_TABLE_RE = /^\s*ALTER TABLE\s+(?:"[^"]+"\.)?"([^"]+)"/i
const ADD_COLUMN_RE = /ADD COLUMN\s+(?:IF NOT EXISTS\s+)?"([^"]+)"/gi
const GENERATED_RE = /ADD COLUMN\s+(?:IF NOT EXISTS\s+)?"([^"]+)"[^;]*?GENERATED ALWAYS AS\s*\(/i

/** The parenthesised expression opening just before `start`, with string literals blanked. */
function expressionAt(sql: string, start: number): string {
  let depth = 1
  let out = ''
  let inString = false
  for (let i = start; i < sql.length; i++) {
    const ch = sql[i]
    if (ch === "'") {
      inString = !inString
      out += ' '
      continue
    }
    if (inString) {
      out += ' '
      continue
    }
    if (ch === '(') depth++
    if (ch === ')') {
      depth--
      if (depth === 0) break
    }
    out += ch
  }
  return out
}

/**
 * A generated column whose expression reads a column the SAME migration adds only later. Postgres
 * refuses it (42703, column does not exist); drizzle-kit writes this order when one generate run
 * carries a generated column's new input together with other schema changes. A static read, so it
 * runs where the scratch check cannot (a Neon `DATABASE_URL`). Statements split on drizzle's
 * `--> statement-breakpoint`; a word inside a string literal is not a reference.
 */
export function generatedColumnOrderIssues(sql: string): GeneratedColumnOrderIssue[] {
  const statements = sql.split(/-->\s*statement-breakpoint/)
  const added: { table: string; column: string; index: number }[] = []
  statements.forEach((statement, index) => {
    const table = ALTER_TABLE_RE.exec(statement)?.[1]
    if (!table) return
    for (const m of statement.matchAll(ADD_COLUMN_RE)) {
      const column = m[1] ?? ''
      if (!added.some(a => a.table === table && a.column === column)) {
        added.push({ table, column, index })
      }
    }
  })
  const issues: GeneratedColumnOrderIssue[] = []
  statements.forEach((statement, index) => {
    const table = ALTER_TABLE_RE.exec(statement)?.[1]
    const generated = GENERATED_RE.exec(statement)
    if (!table || !generated) return
    const expression = expressionAt(statement, generated.index + generated[0].length)
    for (const a of added) {
      if (a.table !== table || a.index <= index) continue
      const escaped = a.column.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (new RegExp(`(^|[^A-Za-z0-9_"])"?${escaped}"?(?![A-Za-z0-9_])`).test(expression)) {
        issues.push({
          table,
          generated: generated[1] ?? '',
          column: a.column,
          usedAt: index + 1,
          addedAt: a.index + 1,
        })
      }
    }
  })
  return issues
}

/** The part of a drizzle-kit snapshot (`migrations/meta/<NNNN>_snapshot.json`) this check reads. */
export interface SnapshotIndexes {
  tables?: Record<
    string,
    {
      name?: string
      indexes?: Record<
        string,
        {
          name: string
          columns: { expression: string; isExpression?: boolean; asc?: boolean; nulls?: string }[]
          isUnique?: boolean
          method?: string
        }
      >
    }
  >
}

export interface DroppedIndexIssue {
  table: string
  column: string
  index: string
  /** 1-based statement number of the DROP COLUMN in the file. */
  droppedAt: number
  /** The statement that puts the index back, as drizzle-kit would have written it. */
  recreate: string
}

const DROP_COLUMN_RE =
  /^\s*ALTER TABLE\s+(?:"[^"]+"\.)?"([^"]+)"\s+DROP COLUMN\s+(?:IF EXISTS\s+)?"([^"]+)"/i

/** `"col"` with drizzle-kit's ordering suffix: `DESC`, and NULLS only where it is not the default. */
function indexColumn(c: {
  expression: string
  isExpression?: boolean
  asc?: boolean
  nulls?: string
}) {
  const expr = c.isExpression ? c.expression : `"${c.expression}"`
  const desc = c.asc === false
  const nulls = c.nulls ? c.nulls.toLowerCase() : desc ? 'first' : 'last'
  const defaultNulls = desc ? 'first' : 'last'
  return `${expr}${desc ? ' DESC' : ''}${nulls !== defaultNulls || desc ? ` NULLS ${nulls.toUpperCase()}` : ''}`
}

/**
 * An index the migration silently loses. Dropping a column drops every index on it; when the same
 * generate run re-adds the column (a generated column whose expression changed is DROP + ADD), the
 * snapshot still lists the index, so drizzle-kit never writes its CREATE INDEX and the database ends
 * up without it — with no error anywhere. `snapshot` is the one written for this migration (its
 * state AFTER it); `laterSql` is every migration after it, where a later fix may already re-create it.
 */
export function droppedIndexIssues(
  sql: string,
  snapshot: SnapshotIndexes,
  laterSql = ''
): DroppedIndexIssue[] {
  const statements = sql.split(/-->\s*statement-breakpoint/)
  const created = (name: string) =>
    new RegExp(
      `CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:CONCURRENTLY\\s+)?(?:IF NOT EXISTS\\s+)?"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`,
      'i'
    ).test(`${sql}\n${laterSql}`)
  const issues: DroppedIndexIssue[] = []
  statements.forEach((statement, i) => {
    const m = DROP_COLUMN_RE.exec(statement)
    if (!m) return
    const [, table = '', column = ''] = m
    const entry = Object.entries(snapshot.tables ?? {}).find(
      ([key, t]) => (t.name ?? key.replace(/^[^.]+\./, '')) === table
    )?.[1]
    for (const index of Object.values(entry?.indexes ?? {})) {
      const onColumn = index.columns.some(c =>
        c.isExpression
          ? new RegExp(`(^|[^A-Za-z0-9_])"?${column}"?(?![A-Za-z0-9_])`).test(c.expression)
          : c.expression === column
      )
      if (!onColumn || created(index.name)) continue
      issues.push({
        table,
        column,
        index: index.name,
        droppedAt: i + 1,
        recreate:
          `CREATE ${index.isUnique ? 'UNIQUE ' : ''}INDEX "${index.name}" ON "${table}" ` +
          `USING ${index.method ?? 'btree'} (${index.columns.map(indexColumn).join(',')});`,
      })
    }
  })
  return issues
}

/** One SQL table name two schema objects declare, with the names each is exported as. */
export interface DuplicateTable {
  /** `schema.name`, the key drizzle-kit's snapshot uses (`public.users`). */
  readonly table: string
  readonly exports: string[]
}

/**
 * Tables two distinct schema objects declare under one SQL name, read from the schema barrel's
 * evaluated exports (one object re-exported under two names is one table, not two).
 *
 * drizzle-kit keys its snapshot by the SQL name and keeps one object per name, without a word: a
 * plugin that renames its table onto another unit's makes the next migration DROP its old table,
 * data and all, while both units' code goes on reading the one table left. Refused before
 * drizzle-kit runs, so that migration is never written; `pnpm plugin check` names the owners.
 */
export function duplicateTableNames(schema: Readonly<Record<string, unknown>>): DuplicateTable[] {
  const byName = new Map<string, Map<object, string[]>>()
  for (const [exportName, value] of Object.entries(schema)) {
    if (!is(value, PgTable)) continue
    const config = getTableConfig(value)
    const key = `${config.schema ?? 'public'}.${config.name}`
    const objects = byName.get(key) ?? new Map<object, string[]>()
    objects.set(value, [...(objects.get(value) ?? []), exportName])
    byName.set(key, objects)
  }
  return [...byName]
    .filter(([, objects]) => objects.size > 1)
    .map(([table, objects]) => ({ table, exports: [...objects.values()].flat().sort() }))
    .sort((a, b) => a.table.localeCompare(b.table))
}
