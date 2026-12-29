/**
 * `pnpm db:generate` — `drizzle-kit generate`, then a scratch check: when it wrote a migration,
 * every migration is applied to a throwaway database on the local dev Postgres, which is dropped
 * afterwards. A migration Postgres refuses is reported in plain words while it is still unapplied
 * and editable. Before it, a composite FOREIGN KEY drizzle-kit wrote ahead of the unique index it
 * references is moved below it (`orderForeignKeys`), and a static read refuses a generated column
 * whose expression reads a column the same migration adds only later — order faults it can see
 * without a database, so they also run on Neon.
 *
 *   pnpm db:generate [drizzle-kit generate flags…]   # e.g. --name kit-mcp-server, --custom
 *   pnpm db:generate --check                          # only the scratch check, after a hand fix
 *   pnpm db:generate --reorder                        # move each foreign key below the unique
 *                                                     # index it references in every migration
 *                                                     # (one another tool wrote), then --check
 *
 * Only the newest snapshot is kept (`../src/database/rolling-snapshot.mjs`). To take back a
 * migration no database has run, use `RESTORE_MIGRATIONS` there, never a delete by hand: with no
 * snapshot left drizzle-kit would write every table again, so that is refused.
 *
 * Before drizzle-kit runs, it refuses a schema in which two tables share one SQL name: drizzle-kit
 * would silently keep one and drop the other (`duplicateTableNames`).
 *
 * Never part of the gate. It never touches the dev database's own data, nor the test database: it
 * creates `<dev db>_gencheck_<random>` beside it and drops it. A non-local `DATABASE_URL` (a Neon
 * branch) skips the check with a note — creating databases there is not this script's call.
 * Without a terminal (CI, an agent, a script) drizzle-kit's output is read: a run that wrote nothing
 * and did not say the schema is unchanged had a question it could not ask, and fails
 * (`unansweredGenerate`) where drizzle-kit itself exits 0.
 * Exit 0 ok (or check skipped) · 1 drizzle-kit failed or could not ask, or a migration does not
 * apply.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pgErrorCode } from '@rocketflare/kit-core/db/client'
import { APP_ROLE } from '@rocketflare/kit-core/db/internal/rls'
import postgres from 'postgres'
import { appendDataSteps } from '../src/database/data-steps.mjs'
import {
  foreignKeyOrderIssues,
  orderForeignKeys,
} from '../src/database/internal/statement-order.mjs'
import { runMigrations } from '../src/database/migrate'
import {
  describeMigrationFailure,
  droppedIndexIssues,
  duplicateTableNames,
  generatedColumnOrderIssues,
  newMigrationFiles,
  type SnapshotIndexes,
  scratchCheckRefusal,
  scratchCreateFailure,
  scratchDatabaseName,
  unansweredGenerate,
  withDatabase,
} from '../src/database/migration-check'
import {
  COMMIT_OLDER_SNAPSHOTS,
  pruneSnapshots,
  RESTORE_MIGRATIONS,
  snapshotsLost,
} from '../src/database/rolling-snapshot.mjs'

const WEB_DIR = path.resolve(import.meta.dirname, '../../../apps/web')
const MIGRATIONS = path.join(WEB_DIR, 'migrations')
const listMigrations = () => readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql'))

async function scratchCheck(added: string[]): Promise<number> {
  const databaseUrl = process.env.DATABASE_URL
  const refusal = scratchCheckRefusal(databaseUrl)
  if (refusal || !databaseUrl) {
    console.log(
      `· scratch check skipped: ${refusal} — read the new SQL before \`pnpm db:migrate\`.`
    )
    return 0
  }
  const name = scratchDatabaseName(databaseUrl, randomBytes(4).toString('hex'))
  const admin = postgres(databaseUrl, { max: 1, onnotice: () => {}, connect_timeout: 10 })
  let createdRole = false
  try {
    try {
      await admin.unsafe(`CREATE DATABASE "${name}"`)
    } catch (error) {
      console.log(`· scratch check skipped: ${scratchCreateFailure(error)}.`)
      return 0
    }
    // Policies name the app role; it is cluster-wide, so it exists wherever `db:migrate` ran.
    // On a fresh cluster, create it the way `db-roles.ts` does (NOLOGIN, nothing granted), and
    // drop it again afterwards: the server is left as found. A replanted app's role phase renames
    // its 0.x role only where `rocketflare_app` does not exist yet, so a role made here first
    // would stop that rename on the developer's database.
    const [present] = await admin<{ one: number }[]>`
      SELECT 1 AS one FROM pg_roles WHERE rolname = ${APP_ROLE}`
    if (!present) {
      try {
        await admin.unsafe(`CREATE ROLE "${APP_ROLE}" NOLOGIN`)
        createdRole = true
      } catch (error) {
        // Another run created it between the check and the CREATE: theirs, so it stays.
        if (pgErrorCode(error) !== '42710' && pgErrorCode(error) !== '23505') throw error
      }
    }
    try {
      await runMigrations(withDatabase(databaseUrl, name), {
        migrationsFolder: MIGRATIONS,
        quiet: true,
        maxAttempts: 3,
        env: { DATABASE_DRIVER: 'postgres' },
      })
    } catch (error) {
      for (const line of describeMigrationFailure(error, added)) console.error(line)
      return 1
    }
    console.log(
      `✔ scratch check: all ${listMigrations().length} migrations apply to an empty database` +
        (added.length > 0 ? ` (new: ${added.join(', ')})` : '')
    )
    return 0
  } finally {
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => {})
    // Only the role this run made, and only while nothing uses it: DROP ROLE refuses a role that
    // anything in any database depends on, and then it stays.
    if (createdRole) await admin.unsafe(`DROP ROLE IF EXISTS "${APP_ROLE}"`).catch(() => {})
    await admin.end({ timeout: 5 })
  }
}

/** The snapshot drizzle-kit wrote with `NNNN_*.sql` (`meta/NNNN_snapshot.json`), or null. */
function snapshotOf(file: string): SnapshotIndexes | null {
  const p = path.join(MIGRATIONS, 'meta', `${file.slice(0, 4)}_snapshot.json`)
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as SnapshotIndexes) : null
}

/**
 * The static half, before any database: a generated column reading a column the same migration
 * adds further down (Postgres: 42703), and an index a DROP COLUMN takes with it that nothing puts
 * back (no error at all — the index is just gone). Runs where the scratch check is skipped, too.
 */
function orderCheck(files: readonly string[]): number {
  let failed = 0
  const all = listMigrations()
  for (const file of files) {
    const sql = readFileSync(path.join(MIGRATIONS, file), 'utf8')
    const later = all
      .filter(f => f > file)
      .map(f => readFileSync(path.join(MIGRATIONS, f), 'utf8'))
      .join('\n')
    const snapshot = snapshotOf(file)
    for (const issue of snapshot ? droppedIndexIssues(sql, snapshot, later) : []) {
      failed++
      console.error(
        `✖ migrations/${file}: statement ${issue.droppedAt} drops "${issue.table}"."${issue.column}", ` +
          `which drops the index "${issue.index}" with it, and drizzle-kit does not write it again ` +
          `(its snapshot still lists it). Add after the column is back:\n    ${issue.recreate}\n` +
          '  then run `pnpm db:generate --check`.'
      )
    }
    for (const issue of foreignKeyOrderIssues(sql)) {
      failed++
      console.error(
        `✖ migrations/${file}: statement ${issue.at} adds the foreign key "${issue.constraint}" onto ` +
          `"${issue.references}" (${issue.columns.join(', ')}), which statement ${issue.uniqueAt} only ` +
          'makes unique — Postgres refuses it (42830). Run `pnpm db:generate --reorder`, which ' +
          'moves it below that statement and checks again.'
      )
    }
    for (const issue of generatedColumnOrderIssues(sql)) {
      failed++
      console.error(
        `✖ migrations/${file}: statement ${issue.usedAt} regenerates "${issue.table}"."${issue.generated}" ` +
          `from "${issue.column}", which statement ${issue.addedAt} only adds — Postgres refuses ` +
          `it (column does not exist). Move the ADD COLUMN "${issue.column}" above it, then run ` +
          '`pnpm db:generate --check`.'
      )
    }
  }
  return failed > 0 ? 1 : 0
}

/**
 * drizzle-kit writes every foreign key before every index, so a composite foreign key onto a key a
 * new unique index makes comes first and Postgres refuses it (42830). Each new file is put right in
 * place, before the checks below apply it (`../src/database/internal/statement-order.mjs`).
 */
function orderForeignKeysIn(files: readonly string[]): void {
  for (const file of files) {
    const p = path.join(MIGRATIONS, file)
    const { sql, moved } = orderForeignKeys(readFileSync(p, 'utf8'))
    if (moved.length === 0) continue
    writeFileSync(p, sql)
    console.log(
      `· migrations/${file}: moved ${moved.map(m => m.constraint).join(', ')} after the unique ` +
        'index each references (drizzle-kit wrote it first).'
    )
  }
}

/** The rows a kit release fills, after the columns this run added (`../src/database/data-steps.mjs`). */
function appendDataStepsIn(files: readonly string[]): void {
  for (const file of files) {
    const p = path.join(MIGRATIONS, file)
    const { sql, steps } = appendDataSteps(readFileSync(p, 'utf8'))
    if (steps.length === 0) continue
    writeFileSync(p, sql)
    for (const s of steps) {
      console.log(`· migrations/${file}: added the kit's ${s.version} data step: ${s.what}.`)
    }
  }
}

/**
 * Two schema objects with one SQL name, refused before drizzle-kit runs: it would keep one and
 * write a DROP TABLE for the other's old name (`duplicateTableNames`). The barrel is the file
 * `drizzle.config.ts` reads.
 */
async function duplicateTableCheck(): Promise<number> {
  const schema = (await import(path.join(WEB_DIR, 'src/db/schema/index.ts'))) as Record<
    string,
    unknown
  >
  const duplicates = duplicateTableNames(schema)
  for (const d of duplicates) {
    console.error(
      `✖ the schema declares the table ${d.table} twice (exported as ${d.exports.join(', ')}). ` +
        'drizzle-kit would keep one and drop the other table, with its data. Rename one — ' +
        '`pnpm plugin check` names the units that own them — then generate again.'
    )
  }
  return duplicates.length > 0 ? 1 : 0
}

/** Only the newest snapshot stays (`../src/database/rolling-snapshot.mjs`). */
function pruneOldSnapshots(): void {
  const { removed, missing } = pruneSnapshots(MIGRATIONS)
  if (missing) {
    console.log(`· migrations/meta/${missing} is missing: older snapshots kept.`)
  } else if (removed.length > 0) {
    console.log(
      `· migrations/meta: removed ${removed.length} older snapshot${removed.length === 1 ? '' : 's'} ` +
        '(drizzle-kit reads only the newest).'
    )
    if (removed.length > 1) {
      console.log(`  Commit them by themselves, before any git add:\n  ${COMMIT_OLDER_SNAPSHOTS}`)
    }
  }
}

async function main(argv: string[]): Promise<number> {
  if (argv.includes('--check')) return orderCheck(listMigrations()) || scratchCheck([])
  // A file Postgres refuses (42830) was applied nowhere, so it may still be reordered in place.
  if (argv.includes('--reorder')) {
    orderForeignKeysIn(listMigrations())
    return orderCheck(listMigrations()) || scratchCheck([])
  }
  if (snapshotsLost(MIGRATIONS)) {
    console.error(
      '✖ migrations/meta holds no snapshot, so drizzle-kit would write every table again. Put the ' +
        'folder back as last committed (this drops every uncommitted migration), then generate:\n' +
        `    ${RESTORE_MIGRATIONS}\n` +
        '  Where the last commit has none either, restore the newest `migrations/meta/*_snapshot.json` ' +
        'from an earlier one.'
    )
    return 1
  }
  if ((await duplicateTableCheck()) !== 0) return 1
  const before = listMigrations()
  // With a terminal drizzle-kit asks its questions on it; without one its output is read.
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY)
  const generate = spawnSync('drizzle-kit', ['generate', ...argv], {
    cwd: WEB_DIR,
    stdio: interactive ? 'inherit' : ['inherit', 'pipe', 'pipe'],
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  if (!interactive) {
    process.stdout.write(generate.stdout ?? '')
    process.stderr.write(generate.stderr ?? '')
  }
  if (generate.status !== 0) return generate.status ?? 1
  const added = newMigrationFiles(before, listMigrations())
  if (!interactive) {
    const why = unansweredGenerate({
      added,
      output: `${generate.stdout ?? ''}${generate.stderr ?? ''}`,
    })
    if (why) {
      console.error(`✖ ${why}`)
      return 1
    }
  }
  if (added.length === 0) return 0
  pruneOldSnapshots()
  orderForeignKeysIn(added)
  appendDataStepsIn(added)
  return orderCheck(added) || scratchCheck(added)
}

main(process.argv.slice(2)).then(
  code => process.exit(code),
  error => {
    console.error('db:generate failed:', error instanceof Error ? error.message : error)
    process.exit(1)
  }
)
