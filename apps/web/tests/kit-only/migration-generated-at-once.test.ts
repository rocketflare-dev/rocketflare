/**
 * An app on 1.14.0 takes every table since in ONE generated migration: `kit:upgrade` never copies
 * the kit's own migrations, it runs `drizzle-kit generate` over the app's schema. drizzle-kit
 * writes every foreign key before every index, so the composite foreign keys onto the integrations
 * tables' `(tenant_id, id)` unique indexes came first and Postgres refused the file (42830) in every
 * upgraded app. The kit's own history was written a table at a time and hand-ordered, so nothing
 * else here saw it.
 *
 * The test cuts the migrations folder at 1.14.0's last file (the SQL and the journal, with
 * that release's snapshot from `fixtures/migrations/meta/`), runs drizzle-kit over today's schema into it as an upgrade does, puts the file in
 * order as `kit:upgrade` and `pnpm db:generate` do (`orderForeignKeys`), and applies the whole
 * folder to a scratch database on the test server, which is dropped afterwards.
 *
 * Kit-only: it reads the kit's own migration history and schema; an app's gate holds the order
 * of its own files with the `migration-order` kit check.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { isEphemeralTestRun } from '@rocketflare/kit-testkit/internal/db-safety'
import {
  foreignKeyOrderIssues,
  orderForeignKeys,
} from '@rocketflare/kit-tools/database/internal/statement-order'
import { runMigrations } from '@rocketflare/kit-tools/database/migrate'
import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'

const EPHEMERAL = isEphemeralTestRun(process.env)
const SKIPPED = EPHEMERAL ? ' [skipped: ephemeral gate — no TCP, no CREATE DATABASE]' : ''

const WEB = path.resolve(import.meta.dirname, '../..')
const MIGRATIONS = path.join(WEB, 'migrations')
/** 1.14.0's last migration: the integrations tables all came after it. */
const LAST_BEFORE = '0054_kit-tenant-departures'
/** Its drizzle snapshot, which `migrations/meta/` no longer holds: only the newest stays there. */
const SNAPSHOT = path.join(import.meta.dirname, 'fixtures/migrations/meta/0054_snapshot.json')
const scratchName = `rf_gen_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`
const env = { ...process.env, DATABASE_DRIVER: 'postgres', NEON_LOCAL_PROXY: '' }

function scratchUrl(): string {
  const url = new URL(testDatabaseUrl())
  url.pathname = `/${scratchName}`
  return url.toString()
}

/** The migrations folder as an app on 1.14.0 has it: the SQL, the journal and the newest snapshot. */
function folderUpTo(tag: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-generate-'))
  const journal = JSON.parse(
    fs.readFileSync(path.join(MIGRATIONS, 'meta/_journal.json'), 'utf8')
  ) as { entries: { idx: number; tag: string }[] }
  const cut = journal.entries.findIndex(e => e.tag === tag)
  if (cut < 0) throw new Error(`no migration ${tag}`)
  const entries = journal.entries.slice(0, cut + 1)
  fs.mkdirSync(path.join(dir, 'meta'))
  fs.writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }))
  for (const entry of entries) {
    fs.copyFileSync(path.join(MIGRATIONS, `${entry.tag}.sql`), path.join(dir, `${entry.tag}.sql`))
  }
  fs.copyFileSync(SNAPSHOT, path.join(dir, 'meta', path.basename(SNAPSHOT)))
  return dir
}

const admin = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} })
let created = false
let folder: string | null = null

describe.skipIf(EPHEMERAL)(`every table since 1.14.0 in one generated migration${SKIPPED}`, () => {
  afterAll(async () => {
    if (created) await admin.unsafe(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`)
    await admin.end({ timeout: 5 })
    if (folder) fs.rmSync(folder, { recursive: true, force: true })
  })

  it('applies once its foreign keys are put after the unique indexes they reference', async () => {
    folder = folderUpTo(LAST_BEFORE)
    const before = new Set(fs.readdirSync(folder))
    const generate = spawnSync(
      'pnpm',
      [
        'exec',
        'drizzle-kit',
        'generate',
        '--dialect',
        'postgresql',
        '--schema',
        './src/db/schema/index.ts',
        // drizzle-kit prefixes `./` to the folder, so it takes one relative to its cwd.
        '--out',
        path.relative(WEB, folder),
        '--name',
        'at-once',
      ],
      { cwd: WEB, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    expect(generate.status, `${generate.stdout}\n${generate.stderr}`).toBe(0)
    const added = fs.readdirSync(folder).filter(f => f.endsWith('.sql') && !before.has(f))
    expect(added).toHaveLength(1)
    const file = path.join(folder, added[0] as string)

    const { sql } = orderForeignKeys(fs.readFileSync(file, 'utf8'))
    expect(foreignKeyOrderIssues(sql)).toEqual([])
    fs.writeFileSync(file, sql)

    await admin.unsafe(`CREATE DATABASE ${scratchName}`)
    created = true
    await runMigrations(scratchUrl(), {
      migrationsFolder: folder,
      quiet: true,
      env,
      schema: path.join(WEB, 'src/db/schema/index.ts'),
    })

    const scratch = postgres(scratchUrl(), { max: 1, onnotice: () => {} })
    try {
      const [row] = await scratch<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_constraint
        WHERE conname = 'integration_connections_mcp_server_fk'`
      expect(row?.n).toBe(1)
    } finally {
      await scratch.end({ timeout: 5 })
    }
  }, 120_000)
})
