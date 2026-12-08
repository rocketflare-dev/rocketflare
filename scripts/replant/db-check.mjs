#!/usr/bin/env node
/**
 * `node scripts/replant/db-check.mjs [<worktree>] <migration.sql> [--remove-superseded]` (kit-only): the
 * replant's destructive-SQL check over the migration `pnpm db:generate` wrote in the replant
 * worktree (`./destructive-sql.mjs` says what passes and why). Given the worktree first (as `next`
 * prints it, run from the workbench), the migration's path is read inside it.
 *
 *   --remove-superseded   first take out the drops a 1.0 SQL supplement undoes (SUPERSEDED_DROPS),
 *                         rewriting the file, and list each one taken
 *
 * Every other statement that is not plainly additive must be explained in
 * `<migration>.explained.json` beside it, a file committed with the migration so the explanation
 * is reviewed with it. The command prints each one with its line, what it does, and either the
 * explanation or the entry to add.
 *
 * Exit 0: nothing unexplained · 1: refused (a statement unexplained, an entry that matches nothing,
 * or a reason too thin) · 2: the file cannot be read as SQL, or a usage error.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isEntry } from './common.mjs'
import {
  checkMigration,
  EXPLAINED_SUFFIX,
  readExplanations,
  removeSupersededDrops,
} from './destructive-sql.mjs'
import { SqlLexError } from './sql-lexer.mjs'

/** The explanations file for a migration path. */
export function explanationsFor(file) {
  return file.replace(/\.sql$/, EXPLAINED_SUFFIX)
}

/**
 * Run the check; returns `{ code, lines }` (the lines are what the command prints).
 * @param {string[]} argv
 */
export function dbCheck(argv) {
  const positional = argv.filter(a => !a.startsWith('--'))
  const remove = argv.includes('--remove-superseded')
  const unknown = argv.filter(a => a.startsWith('--') && a !== '--remove-superseded')
  // `[<worktree>] <migration.sql>`: a worktree given first is where a relative path is read.
  const [where, named] =
    positional.length === 2 && !positional[0].endsWith('.sql')
      ? positional
      : [null, positional.length === 1 ? positional[0] : null]
  const file = named && where && !path.isAbsolute(named) ? path.join(where, named) : named
  if (!file?.endsWith('.sql') || unknown.length > 0) {
    return {
      code: 2,
      lines: [
        'usage: node scripts/replant.mjs db-check [<worktree>] <migration.sql> [--remove-superseded]',
      ],
    }
  }
  if (!existsSync(file)) return { code: 2, lines: [`✖ ${file} does not exist`] }
  const lines = []
  let sql = readFileSync(file, 'utf8')
  try {
    if (remove) {
      const out = removeSupersededDrops(sql)
      for (const r of out.removed) lines.push(`• taken out (${r.by} recreates it): ${r.text}`)
      if (out.removed.length > 0) {
        writeFileSync(file, out.text)
        sql = out.text
      }
    }
    const record = explanationsFor(file)
    const result = checkMigration({ sql, explanations: readExplanations(record) })
    const name = path.basename(file)
    for (const f of result.explained) {
      lines.push(`• ${name}:${f.line} ${f.kind}: ${f.why} — explained: ${f.reason}`)
    }
    for (const f of result.unexplained)
      lines.push(`✖ ${name}:${f.line} ${f.kind}: ${f.why}\n    ${f.text}`)
    for (const e of result.stale)
      lines.push(
        `✖ ${path.basename(record)}: explains a statement the migration does not have: ${e.statement}`
      )
    for (const p of result.problems) lines.push(`✖ ${p}`)
    if (result.ok) {
      lines.push(
        result.flagged.length === 0
          ? `✔ ${name}: every statement is additive`
          : `✔ ${name}: ${result.flagged.length} statement(s) not additive, each explained in ${path.basename(record)}`
      )
      return { code: 0, lines }
    }
    if (result.unexplained.length > 0) {
      const skeleton = {
        statements: [
          ...result.explained.map(f => ({ statement: f.text, reason: f.reason })),
          ...result.unexplained.map(f => ({
            statement: f.text,
            reason: '<what this removes, and why that is intended>',
          })),
        ],
      }
      lines.push(
        `Refused: explain each statement above in ${path.relative(process.cwd(), record) || record} (commit it with the migration), or change the schema so the statement is not generated. The file, in full:`,
        JSON.stringify(skeleton, null, 2)
      )
    } else lines.push(`Refused: fix ${path.basename(record)} as above.`)
    return { code: 1, lines }
  } catch (error) {
    if (error instanceof SqlLexError)
      return { code: 2, lines: [`✖ ${file} cannot be read as SQL: ${error.message}`] }
    throw error
  }
}

/** The entry point's form (`node scripts/replant.mjs db-check …`): prints the lines, returns the exit code. */
export function main(argv) {
  const { code, lines } = dbCheck(argv)
  // Asked for the usage, it is an answer, not an error.
  const asked = argv.includes('--help') || argv.includes('-h')
  for (const line of lines) (code === 0 || asked ? console.log : console.error)(line)
  return asked ? 0 : code
}

if (isEntry(import.meta.url)) {
  const { code, lines } = dbCheck(process.argv.slice(2))
  for (const line of lines) (code === 0 ? console.log : console.error)(line)
  process.exit(code)
}
