/**
 * The order fault drizzle-kit writes into a generated migration, found and put right: a FOREIGN KEY
 * that references a key the same migration only makes unique further down. drizzle-kit writes every
 * table, then every foreign key, then every index, so a composite foreign key onto a new table's
 * `uniqueIndex(...).on(tenantId, id)` comes first and Postgres refuses it (42830, "there is no unique
 * constraint matching given keys for referenced table"). A `unique()` in the table's own config is
 * written inside its CREATE TABLE and never has the fault.
 *
 * `orderForeignKeys` moves each such foreign key to just after the last statement making that key
 * unique: a foreign key is the last thing anything in a generated migration depends on, so moving
 * one later changes nothing else. `pnpm db:generate` and `kit:upgrade` run it over the migration
 * drizzle-kit just wrote, before it is applied anywhere; `foreignKeyOrderIssues` is the check the
 * app's gate runs over every migration (`packages/kit-testkit/checks/config/migration-order.test.ts`).
 *
 * Statements split on drizzle's `--> statement-breakpoint`. It imports nothing: `kit:upgrade` runs it
 * from a fetched release, which has no `node_modules`.
 */

const BREAKPOINT = '--> statement-breakpoint'
const BREAKPOINT_RE = /-->\s*statement-breakpoint/

const NAME = String.raw`(?:"[^"]+"\.)?"([^"]+)"`
const FOREIGN_KEY_RE = new RegExp(
  String.raw`^\s*ALTER TABLE\s+(?:ONLY\s+)?${NAME}\s+ADD CONSTRAINT\s+"([^"]+)"\s+FOREIGN KEY\s*\([^)]*\)\s*REFERENCES\s+${NAME}\s*\(([^)]*)\)`,
  'i'
)
const UNIQUE_INDEX_RE = new RegExp(
  String.raw`^\s*CREATE UNIQUE INDEX\s+(?:CONCURRENTLY\s+)?(?:IF NOT EXISTS\s+)?"[^"]+"\s+ON\s+(?:ONLY\s+)?${NAME}(?:\s+USING\s+\w+)?\s*\(([^)]*)\)`,
  'i'
)
const UNIQUE_CONSTRAINT_RE = new RegExp(
  String.raw`^\s*ALTER TABLE\s+(?:ONLY\s+)?${NAME}\s+ADD CONSTRAINT\s+"[^"]+"\s+(?:UNIQUE(?:\s+NULLS\s+(?:NOT\s+)?DISTINCT)?|PRIMARY KEY)\s*\(([^)]*)\)`,
  'i'
)

/** A column list as a set key: `"tenant_id", "id"` and `"id","tenant_id"` are one key. */
function columnsKey(list) {
  return list
    .split(',')
    .map(c =>
      c
        .trim()
        .replace(/\s+(?:ASC|DESC)\b.*$/i, '')
        .replace(/^"|"$/g, '')
    )
    .filter(Boolean)
    .sort()
    .join(',')
}

/** The foreign key a statement adds: its table, name, and the key it references. */
function foreignKeyOf(statement) {
  const m = FOREIGN_KEY_RE.exec(statement)
  if (!m) return null
  return { table: m[1], constraint: m[2], references: m[3], key: columnsKey(m[4] ?? '') }
}

/** The unique key a statement makes (a unique index, a UNIQUE or PRIMARY KEY constraint). */
function uniqueKeyOf(statement) {
  const m = UNIQUE_INDEX_RE.exec(statement) ?? UNIQUE_CONSTRAINT_RE.exec(statement)
  if (!m) return null
  return { table: m[1], key: columnsKey(m[2] ?? '') }
}

/** The statements of a migration, each without the newline drizzle puts after a breakpoint. */
function splitStatements(sql) {
  return sql.split(BREAKPOINT_RE).map((s, i) => (i === 0 ? s : s.replace(/^\r?\n/, '')))
}

/**
 * Each foreign key the migration adds before the statement that makes its referenced key unique.
 * `at` and `uniqueAt` are 1-based statement numbers; `uniqueAt` is the last such statement.
 */
export function foreignKeyOrderIssues(sql) {
  const statements = splitStatements(sql)
  const uniques = statements.map(uniqueKeyOf)
  const issues = []
  statements.forEach((statement, index) => {
    const fk = foreignKeyOf(statement)
    if (!fk) return
    let last = -1
    for (let j = index + 1; j < uniques.length; j++) {
      const u = uniques[j]
      if (u && u.table === fk.references && u.key === fk.key) last = j
    }
    if (last >= 0) {
      issues.push({
        table: fk.table,
        constraint: fk.constraint,
        references: fk.references,
        columns: fk.key.split(','),
        at: index + 1,
        uniqueAt: last + 1,
      })
    }
  })
  return issues
}

/**
 * The migration with every foreign key `foreignKeyOrderIssues` names moved to just after the last
 * statement making its key unique, keeping the order of everything else; `moved` lists them (empty,
 * and `sql` unchanged, when there was nothing to move).
 */
export function orderForeignKeys(sql) {
  const issues = foreignKeyOrderIssues(sql)
  if (issues.length === 0) return { sql, moved: [] }
  const trailing = /\s*$/.exec(sql)?.[0] ?? ''
  const statements = splitStatements(sql.slice(0, sql.length - trailing.length))
  const movedFrom = new Map(issues.map(i => [i.at - 1, i]))
  const after = new Map()
  for (const issue of issues) {
    const list = after.get(issue.uniqueAt - 1) ?? []
    list.push(statements[issue.at - 1])
    after.set(issue.uniqueAt - 1, list)
  }
  const out = []
  statements.forEach((statement, index) => {
    if (!movedFrom.has(index)) out.push(statement)
    for (const fk of after.get(index) ?? []) out.push(fk.replace(/\s+$/, ''))
  })
  return { sql: `${out.join(`${BREAKPOINT}\n`)}${trailing}`, moved: issues }
}
