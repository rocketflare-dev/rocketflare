#!/usr/bin/env node
/**
 * `node scripts/replant/parity.mjs` (kit-only): the replant's read-only database parity check
 * (`./parity-lib.mjs` says what a snapshot holds). Run from a kit checkout, against a BRANCH of
 * production data (a Neon branch, or a restored dump), never production itself:
 *
 *   DATABASE_URL=<before> node scripts/replant/parity.mjs snapshot before.json
 *   (migrate the database: the replant's `pnpm db:migrate`)
 *   DATABASE_URL=<after>  node scripts/replant/parity.mjs snapshot after.json
 *   node scripts/replant/parity.mjs compare before.json after.json --role-map <snake>_app=rocketflare_app \
 *     --added-by apps/web/migrations/<n>_replant.sql
 *
 * `--added-by` names the replant's own migration: a table it creates may be only after, with no
 * rows, with its policies and grants (listed as added); anything else only after is a difference.
 * A table it renames (a 0.x table moved to a plugin's name, its rows kept) is declared with
 * `--rename old=new`, or read from the migration's `<n>_replant.explained.json` (an explained
 * `ALTER TABLE … RENAME TO …`): before's table is read as the new name before anything is compared.
 *
 * The connection follows `DATABASE_DRIVER` (`postgres`, or `neon` with `NEON_LOCAL_PROXY` locally),
 * through kit-tools' own script driver. The URL is read from the environment, never an argument,
 * so it does not reach the process list. A snapshot names tables and tenant ids: keep it out of
 * the repository.
 *
 * Exit 0: snapshot written, or the two are equal · 1: they differ (each difference printed) ·
 * 2: a usage error or an unreadable snapshot.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { isEntry } from './common.mjs'
import { EXPLAINED_SUFFIX, readExplanations } from './destructive-sql.mjs'
import {
  collectParity,
  compareParity,
  summarise,
  tablesCreatedBy,
  tablesRenamedBy,
} from './parity-lib.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const USAGE = [
  'usage: DATABASE_URL=… node scripts/replant/parity.mjs snapshot <out.json>',
  '       node scripts/replant/parity.mjs compare <before.json> <after.json> [--role-map old=new] [--rename old=new]… [--added-by <migration.sql>]…',
  '',
  '  --rename old=new   a table the migration renamed (a 0.x table moved to a plugin’s name with its',
  '                     rows): before’s table is read as the new name. A rename the migration’s',
  '                     <n>_replant.explained.json explains is taken from it with --added-by.',
]

/** `old=new` pairs from `flag`'s arguments (`--role-map`, `--rename`), or a string saying what is wrong. */
export function parseRoleMap(argv, flag = '--role-map', what = 'two role names') {
  const map = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== flag) continue
    const pair = argv[i + 1] ?? ''
    const m = /^([a-z_][a-z0-9_$]*)=([a-z_][a-z0-9_$]*)$/.exec(pair)
    if (!m) return `${flag} takes old=new (${what}), got '${pair}'`
    map[/** @type {string} */ (m[1])] = /** @type {string} */ (m[2])
  }
  return map
}

/**
 * The table renames the explanations beside `migration` declare (`<n>_replant.explained.json`,
 * `destructive-sql.mjs`): each explained `ALTER TABLE … RENAME TO …`. Empty when there is none.
 */
export function explainedRenames(migration) {
  const { entries } = readExplanations(migration.replace(/\.sql$/, EXPLAINED_SUFFIX))
  return Object.assign({}, ...entries.map(e => tablesRenamedBy(e.statement)))
}

/** Take a snapshot of `url` over kit-tools' script driver. */
export async function snapshotDatabase(url, env = process.env) {
  const { tsImport } = await import('tsx/esm/api')
  const sqlModule = path.join(ROOT, 'packages/kit-tools/src/database/internal/sql.ts')
  const { openScriptSql } = await tsImport(pathToFileURL(sqlModule).href, import.meta.url)
  const sql = openScriptSql(url, env)
  try {
    return await collectParity(fn => sql.transaction(fn))
  } finally {
    await sql.end()
  }
}

/** @param {string[]} argv @returns {Promise<{ code: number, lines: string[] }>} */
export async function parity(argv, env = process.env) {
  const [command, ...rest] = argv
  if (command === 'snapshot' && rest.length === 1) {
    const url = env.DATABASE_URL
    if (!url)
      return { code: 2, lines: ['✖ DATABASE_URL is not set: the database to snapshot', ...USAGE] }
    const snapshot = await snapshotDatabase(url, env)
    writeFileSync(/** @type {string} */ (rest[0]), `${JSON.stringify(snapshot, null, 2)}\n`)
    return { code: 0, lines: [`✔ ${rest[0]}: ${summarise(snapshot)}`] }
  }
  if (command === 'compare') {
    const valued = new Set(['--role-map', '--added-by', '--rename'])
    const files = rest.filter((a, i) => !a.startsWith('--') && !valued.has(rest[i - 1] ?? ''))
    const roleMap = parseRoleMap(rest)
    if (typeof roleMap === 'string') return { code: 2, lines: [`✖ ${roleMap}`] }
    const given = parseRoleMap(rest, '--rename', 'two table names')
    if (typeof given === 'string') return { code: 2, lines: [`✖ ${given}`] }
    const addedBy = rest.flatMap((a, i) => (a === '--added-by' ? [rest[i + 1] ?? ''] : []))
    const addedTables = new Set()
    const renames = {}
    for (const file of addedBy) {
      if (!file || !existsSync(file))
        return {
          code: 2,
          lines: [`✖ --added-by takes the replant's migration file, got '${file}'`],
        }
      for (const t of tablesCreatedBy(readFileSync(file, 'utf8'))) addedTables.add(t)
      Object.assign(renames, explainedRenames(file))
    }
    Object.assign(renames, given)
    if (files.length !== 2) return { code: 2, lines: USAGE }
    let before
    let after
    try {
      before = JSON.parse(readFileSync(/** @type {string} */ (files[0]), 'utf8'))
      after = JSON.parse(readFileSync(/** @type {string} */ (files[1]), 'utf8'))
    } catch (error) {
      return {
        code: 2,
        lines: [`✖ cannot read a snapshot: ${/** @type {Error} */ (error).message}`],
      }
    }
    const { differences: lines, added } = compareParity(before, after, {
      roleMap,
      added: addedTables,
      renames,
    })
    const renamedLines = Object.entries(renames).map(
      ([from, to]) => `renamed: table ${from} is ${to} (compared as one table)`
    )
    const from = addedBy.map(f => path.basename(f)).join(', ')
    const addedLines = added.length
      ? [
          `added by ${from}: ${added.filter(a => a.startsWith('table ')).join(', ')}`,
          ...added.filter(a => !a.startsWith('table ')).map(a => `  + ${a}`),
        ]
      : []
    if (lines.length === 0) {
      return {
        code: 0,
        lines: [
          `✔ equal${added.length ? ' apart from what the replant migration adds' : ''}: ${summarise(after)}`,
          ...renamedLines,
          ...addedLines,
        ],
      }
    }
    return {
      code: 1,
      lines: [
        ...lines.map(l => `✖ ${l}`),
        `${lines.length} difference(s)`,
        ...renamedLines,
        ...addedLines,
      ],
    }
  }
  return { code: 2, lines: USAGE }
}

/** The entry point's form (`node scripts/replant.mjs parity …`): prints the lines, returns the exit code. */
export async function main(argv) {
  const { code, lines } = await parity(argv)
  // Asked for the usage, it is an answer, not an error.
  const asked = argv.includes('--help') || argv.includes('-h')
  for (const line of lines) (code === 0 || asked ? console.log : console.error)(line)
  return asked ? 0 : code
}

if (isEntry(import.meta.url)) {
  const { code, lines } = await parity(process.argv.slice(2))
  for (const line of lines) (code === 0 ? console.log : console.error)(line)
  process.exit(code)
}
