// @covers packages/kit-tools/src/** packages/kit-tools/bin/** packages/kit-tools/tests/config/fixtures/** scripts/** apps/web/tests/kit-only/fixtures/** .claude/skills/rf-replant/**
/**
 * The replant's database step (kit-only: it runs from a kit checkout against a copy, and never
 * ships): the SQL lexer the checks stand on, the destructive-SQL check and its record of
 * explanations, the carry's role rewrite of the migrations, what drizzle-kit generates for a
 * replanted app, the parity snapshot, and a 0.x-shaped database taken across and back on a scratch
 * database.
 *
 * Every database here is a scratch one on the test server with a unique name, dropped by that
 * name afterwards; every role is throwaway (a role is server-wide, so `rocketflare_app` itself,
 * which every checkout uses, is never renamed here).
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { composedSqlSupplements } from '@rocketflare/kit-core/db/supplements'
import { testDatabaseUrl } from '@rocketflare/kit-testkit/fixtures/db'
import { isEphemeralTestRun } from '@rocketflare/kit-testkit/internal/db-safety'
import { type PgRelay, relay } from '@rocketflare/kit-testkit/internal/ws-pg-relay'
import { applyDbRoles } from '@rocketflare/kit-tools/database/db-roles'
import { runMigrations } from '@rocketflare/kit-tools/database/migrate'
import postgres from 'postgres'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { dbCheck } from '../../../../scripts/replant/db-check.mjs'
import {
  checkMigration,
  destructiveStatements,
  removeSupersededDrops,
  SUPERSEDED_DROPS,
} from '../../../../scripts/replant/destructive-sql.mjs'
import {
  carryMigrations,
  rewriteSnapshotRole,
  rewriteSqlRole,
} from '../../../../scripts/replant/migrations-carry.mjs'
import { parity, snapshotDatabase } from '../../../../scripts/replant/parity.mjs'
import { compareParity, diffParity } from '../../../../scripts/replant/parity-lib.mjs'
import { lex, SqlLexError, splitStatements } from '../../../../scripts/replant/sql-lexer.mjs'

const WEB = path.resolve(import.meta.dirname, '../..')

/**
 * The two suites that run drizzle-kit and a whole crossing compare against the kit's own schema
 * as 0.51.4 shipped it. A host with other plugins installed (the CI job that adds published
 * plugins) composes their tables too, so its generated migration and its database hold more:
 * those suites are about the kit's makeup and are skipped there.
 */
const OTHER_PLUGINS = ['.rocketflare.json', '.rocketflare.local.json']
  .map(f => path.join(WEB, '../..', f))
  .filter(f => fs.existsSync(f))
  .flatMap(
    f => (JSON.parse(fs.readFileSync(f, 'utf8')).surfaces ?? []) as { id: string; kind?: string }[]
  )
  .some(surface => surface.kind === 'plugin' && surface.id !== 'example-feature')
const MIGRATIONS = path.join(WEB, 'migrations')

/**
 * The kit's own app dropping the example domains' tables when they moved to `packages/kit-examples`
 * (#482). A 0.51 copy had them, and a replanted copy keeps them as its own domains (their tables in
 * its schema: {@link EXAMPLE_SCHEMAS}), so its own `db:generate` never writes this one.
 */
const EXAMPLES_DROPPED = '0053_kit-drop-example-domains'
const EXAMPLE_SCHEMAS = ['example-hr', 'example-sales'].map(id =>
  path.join(WEB, `../../packages/kit-examples/src/${id}/web/db/schema.ts`)
)

/** 1.x's own migrations: everything after 0.x's last (0046). */
const KIT_MIGRATION_FILES = fs
  .readdirSync(MIGRATIONS)
  .filter(f => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) >= 47)
  .filter(f => f !== `${EXAMPLES_DROPPED}.sql`)

/**
 * The tables 1.x's migrations create (the email outbox, #389): a 0.x database has none of them,
 * so a replant creates each with its policy, and a rollback to 0.x tooling leaves it in place.
 */
const TABLES_SINCE_0X = KIT_MIGRATION_FILES.flatMap(f =>
  [...fs.readFileSync(path.join(MIGRATIONS, f), 'utf8').matchAll(/CREATE TABLE "(\w+)"/g)].map(
    m => m[1] as string
  )
)

/** A statement about one of {@link TABLES_SINCE_0X}. */
const onNewTable = (text: string) =>
  TABLES_SINCE_0X.some(t => text.includes(`"${t}"`) || new RegExp(`\\b${t}\\b`).test(text))
/** A statement that only adds to a database. */
const ADDITIVE =
  /^(CREATE (TABLE|UNIQUE INDEX|INDEX|TYPE|SEQUENCE|VIEW|SCHEMA|POLICY)\b|ALTER TABLE "\w+" (ADD (COLUMN|CONSTRAINT)|ENABLE ROW LEVEL SECURITY)\b)/
const SCHEMA = path.join(WEB, 'src/db/schema/index.ts')
/** The last migration every 0.51.x copy has; 0.51.0's folder is this one's up to it. */
const LAST_0_51 = '0045_moaning_doctor_doom'

let temps: string[] = []
afterEach(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true })
  temps = []
})
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-replant-db-'))
  temps.push(dir)
  return dir
}

/**
 * The migrations folder of a 0.51.x copy whose role is `legacy`: this checkout's folder up to
 * 0045, with the kit's role spelt as the 0.x rename spelt it. `extra` journal entries are appended
 * (1.0's own later migrations).
 */
function copyFolder(legacy: string, options: { through?: string } = {}): string {
  const dir = tempDir()
  const journal = JSON.parse(fs.readFileSync(path.join(MIGRATIONS, 'meta/_journal.json'), 'utf8'))
  const cut = journal.entries.findIndex(
    (e: { tag: string }) => e.tag === (options.through ?? LAST_0_51)
  )
  const entries = journal.entries.slice(0, cut + 1)
  fs.mkdirSync(path.join(dir, 'meta'))
  fs.writeFileSync(
    path.join(dir, 'meta/_journal.json'),
    `${JSON.stringify({ ...journal, entries }, null, 2)}\n`
  )
  for (const { idx, tag } of entries) {
    const rename = (text: string) => text.replaceAll('rocketflare_app', legacy)
    fs.writeFileSync(
      path.join(dir, `${tag}.sql`),
      rename(fs.readFileSync(path.join(MIGRATIONS, `${tag}.sql`), 'utf8'))
    )
    const snap = `${String(idx).padStart(4, '0')}_snapshot.json`
    fs.writeFileSync(
      path.join(dir, 'meta', snap),
      rename(fs.readFileSync(path.join(MIGRATIONS, 'meta', snap), 'utf8'))
    )
  }
  return dir
}

// ------------------------------------------------------------------ the lexer

describe('the SQL lexer', () => {
  it('keeps keywords in comments, strings, identifiers and bodies out of the code', () => {
    const sql = [
      '-- DROP TABLE a;',
      '/* DROP TABLE b; /* nested */ DROP TABLE c; */',
      "SELECT 'DROP TABLE d;', E'it\\'s; DROP TABLE e', \"drop\" FROM t;",
      'DO $body$ BEGIN DROP TABLE f; END $body$;',
      'SELECT $1, x$y FROM t',
    ].join('\n')
    const statements = splitStatements(sql)
    expect(statements.map(s => s.text)).toEqual([
      `SELECT 'DROP TABLE d;' , E'it\\'s; DROP TABLE e' , "drop" FROM t`,
      'DO $body$ BEGIN DROP TABLE f; END $body$',
      'SELECT $1 , x$y FROM t',
    ])
    expect(statements.map(s => s.line)).toEqual([3, 4, 5])
    const words = lex(sql)
      .filter(t => t.type === 'word')
      .map(t => t.value)
    expect(words).not.toContain('drop')
  })

  it("reads a standard string's backslash as a character, so what follows is code", () => {
    const statements = splitStatements("SELECT '\\'; DROP TABLE x; --'")
    expect(statements.map(s => s.text)).toEqual(["SELECT '\\'", 'DROP TABLE x'])
  })

  it.each([
    ['a comment', 'SELECT 1; /* DROP TABLE x;'],
    ['a string', "SELECT 'DROP TABLE x;"],
    ['an identifier', 'SELECT "x; DROP TABLE y'],
    ['a dollar quote', 'DO $$ BEGIN DROP TABLE x; END'],
  ])('refuses an unterminated %s', (_what, sql) => {
    expect(() => lex(sql)).toThrow(SqlLexError)
  })

  it("splits drizzle-kit's files on the statements, not the breakpoints", () => {
    const sql =
      'ALTER TABLE "a" ADD COLUMN "b" text;--> statement-breakpoint\nCREATE INDEX "i" ON "a" ("b");'
    expect(splitStatements(sql).map(s => s.text)).toEqual([
      'ALTER TABLE "a" ADD COLUMN "b" text',
      'CREATE INDEX "i" ON "a" ( "b" )',
    ])
  })
})

// ------------------------------------------------------------------ the destructive check

describe('the destructive-SQL check', () => {
  it.each([
    'CREATE TABLE "orders" ("id" uuid PRIMARY KEY, "tenant_id" uuid NOT NULL)',
    'ALTER TABLE "orders" ADD COLUMN "note" text',
    'ALTER TABLE "public"."orders" ADD CONSTRAINT "f" FOREIGN KEY ("t") REFERENCES "public"."t"("id") ON DELETE set null ON UPDATE no action',
    'ALTER TABLE "orders" ALTER COLUMN "note" SET DEFAULT \'x\'',
    'ALTER TABLE "orders" ALTER COLUMN "note" DROP NOT NULL',
    'ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY',
    'CREATE INDEX "orders_idx" ON "orders" USING btree ("tenant_id")',
    'CREATE POLICY "p" ON "orders" AS PERMISSIVE FOR DELETE TO "rocketflare_app" USING (true)',
    'ALTER TYPE "status" ADD VALUE \'archived\'',
    'GRANT SELECT ON "orders" TO "rocketflare_app"',
    'COMMENT ON TABLE "orders" IS \'DROP TABLE orders\'',
    'ALTER TABLE "orders" ADD COLUMN "drop" text',
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1) THEN ALTER TABLE "a" ADD CONSTRAINT "f" FOREIGN KEY ("x") REFERENCES "b"("id") ON DELETE set null; END IF; END $$`,
  ])('passes an additive statement: %s', sql => {
    expect(destructiveStatements(`${sql};`)).toEqual([])
  })

  it.each([
    ['DROP TABLE "orders"', 'DROP TABLE'],
    ['DROP TABLE IF EXISTS "orders" CASCADE', 'DROP TABLE'],
    ['DROP SCHEMA "app" CASCADE', 'DROP SCHEMA'],
    ['DROP POLICY "p" ON "orders"', 'DROP POLICY'],
    ['DROP ROLE "rocketflare_app"', 'DROP ROLE'],
    ['DROP INDEX "orders_idx"', 'DROP INDEX'],
    ['ALTER TABLE "orders" DROP COLUMN "note"', 'ALTER TABLE'],
    ['ALTER TABLE "orders" ADD COLUMN "x" text, DROP COLUMN "note"', 'ALTER TABLE'],
    ['ALTER TABLE "orders" DROP CONSTRAINT "f"', 'ALTER TABLE'],
    ['ALTER TABLE "orders" ALTER COLUMN "n" SET DATA TYPE smallint', 'ALTER TABLE'],
    ['ALTER TABLE "orders" ALTER COLUMN "n" TYPE varchar(4)', 'ALTER TABLE'],
    ['ALTER TABLE "orders" DISABLE ROW LEVEL SECURITY', 'ALTER TABLE'],
    ['ALTER TABLE "orders" NO FORCE ROW LEVEL SECURITY', 'ALTER TABLE'],
    ['ALTER TABLE "orders" RENAME COLUMN "a" TO "b"', 'ALTER TABLE'],
    ['ALTER POLICY "p" ON "orders" TO public', 'ALTER POLICY'],
    ['TRUNCATE "orders"', 'TRUNCATE'],
    ['DELETE FROM "orders"', 'DELETE'],
    ['UPDATE "orders" SET "note" = NULL', 'UPDATE'],
    ['REVOKE ALL ON "orders" FROM "rocketflare_app"', 'REVOKE'],
    ['WITH x AS (DELETE FROM "orders" RETURNING 1) SELECT 1', 'WITH'],
    ['SET session_replication_role = replica', 'SET'],
    ['SELECT pg_terminate_backend(1)', 'SELECT'],
    [
      'CREATE OR REPLACE FUNCTION f() RETURNS void AS $$ SELECT 1 $$ LANGUAGE sql',
      'CREATE OR REPLACE',
    ],
    ['DO $$ BEGIN DROP TABLE "orders"; END $$', 'DO with a body'],
    ["DO 'BEGIN DROP TABLE orders; END'", 'DO with a body'],
    ['DO $a$ BEGIN EXECUTE $b$ SELECT 1 $b$; END $a$', 'DO with a body'],
    [
      'CREATE FUNCTION f() RETURNS void AS $$ DELETE FROM orders $$ LANGUAGE sql',
      'CREATE with a body',
    ],
  ])('flags %s', (sql, kind) => {
    const found = destructiveStatements(`-- generated\n${sql};--> statement-breakpoint\n`)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ kind, line: 2 })
  })

  it('a comment cannot hide a statement, nor a statement hide in a comment', () => {
    const sql = '/* harmless */ DROP TABLE "a"; -- DROP TABLE "b";\nCREATE TABLE "c" ("id" int);'
    expect(destructiveStatements(sql).map(f => f.text)).toEqual(['DROP TABLE "a"'])
  })

  it('takes out a drop a supplement undoes, and nothing else', () => {
    const sql =
      'ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_agent_run_id_agent_runs_id_fk";\n--> statement-breakpoint\n' +
      'ALTER TABLE "orders" DROP CONSTRAINT "orders_fk";--> statement-breakpoint\n' +
      'ALTER TABLE "a" ADD COLUMN "b" text;'
    const out = removeSupersededDrops(sql)
    expect(out.removed).toEqual([
      {
        text: 'ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_agent_run_id_agent_runs_id_fk"',
        by: "kit:agents SQL supplement 'ai-usage-agent-run-fk'",
      },
    ])
    expect(out.text).toBe(
      'ALTER TABLE "orders" DROP CONSTRAINT "orders_fk";--> statement-breakpoint\nALTER TABLE "a" ADD COLUMN "b" text;'
    )
    // A drop that shares the statement with another action is not taken.
    const shared =
      'ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_agent_run_id_agent_runs_id_fk", ADD COLUMN "x" text;'
    expect(removeSupersededDrops(shared).removed).toEqual([])
  })

  it('every superseded drop is recreated by the 1.x supplement it names', async () => {
    const schema = await import('../../src/db/schema/index')
    const supplements = composedSqlSupplements(schema as Record<string, unknown>)
    for (const drop of SUPERSEDED_DROPS) {
      const supplement = supplements.find(s => s.unit === drop.unit && s.name === drop.supplement)
      expect(supplement?.sql).toContain(
        `ALTER TABLE "${drop.table}" ADD CONSTRAINT "${drop.constraint}"`
      )
    }
  })

  it('refuses until each statement is explained, in a file beside the migration', () => {
    const dir = tempDir()
    const file = path.join(dir, '0046_replant.sql')
    fs.writeFileSync(
      file,
      'ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_agent_run_id_agent_runs_id_fk";\n--> statement-breakpoint\n' +
        'ALTER TABLE "orders" DROP COLUMN "legacy_note";--> statement-breakpoint\nALTER TABLE "a" ADD COLUMN "b" text;'
    )
    const first = dbCheck([file, '--remove-superseded'])
    expect(first.code).toBe(1)
    expect(first.lines[0]).toMatch(/^• taken out \(kit:agents SQL supplement/)
    expect(first.lines.join('\n')).toContain(
      '✖ 0046_replant.sql:1 ALTER TABLE: drops a column and its data'
    )

    const record = path.join(dir, '0046_replant.explained.json')
    fs.writeFileSync(
      record,
      JSON.stringify({
        statements: [
          { statement: 'ALTER TABLE "orders" DROP COLUMN "legacy_note"', reason: 'too short' },
        ],
      })
    )
    expect(dbCheck([file]).lines.join('\n')).toMatch(/reason: the reason must say what changed/)

    const why = 'The note column was the app’s 0.x scratch field; its data moved to notes in 0031.'
    fs.writeFileSync(
      record,
      JSON.stringify({
        statements: [{ statement: 'ALTER TABLE "orders" DROP COLUMN "legacy_note"', reason: why }],
      })
    )
    expect(dbCheck([file])).toEqual({
      code: 0,
      lines: [
        `• 0046_replant.sql:1 ALTER TABLE: drops a column and its data — explained: ${why}`,
        '✔ 0046_replant.sql: 1 statement(s) not additive, each explained in 0046_replant.explained.json',
      ],
    })

    // An explanation of a statement the migration no longer has is refused too.
    fs.writeFileSync(file, 'ALTER TABLE "a" ADD COLUMN "b" text;')
    expect(dbCheck([file]).code).toBe(1)
    expect(checkMigration({ sql: 'SELECT', explanations: { entries: [], problems: [] } }).ok).toBe(
      false
    )
  })

  it('takes the worktree before the migration, as next prints it, the path read inside it (#375)', () => {
    const wt = tempDir()
    fs.mkdirSync(path.join(wt, 'apps/web/migrations'), { recursive: true })
    fs.writeFileSync(
      path.join(wt, 'apps/web/migrations/0046_replant.sql'),
      'ALTER TABLE "a" ADD COLUMN "b" text;'
    )
    expect(dbCheck([wt, 'apps/web/migrations/0046_replant.sql'])).toEqual({
      code: 0,
      lines: ['✔ 0046_replant.sql: every statement is additive'],
    })
    expect(dbCheck([wt, 'apps/web/migrations/0047_none.sql']).code).toBe(2)
    expect(dbCheck(['a.sql', 'b.sql']).lines[0]).toMatch(
      /^usage: .*\[<worktree>\] <migration\.sql>/
    )
  })

  it('a file it cannot read as SQL is exit 2', () => {
    const file = path.join(tempDir(), '0046_x.sql')
    fs.writeFileSync(file, 'ALTER TABLE "a" ADD COLUMN "b" text DEFAULT \'x;')
    expect(dbCheck([file]).code).toBe(2)
  })
})

// ------------------------------------------------------------------ the carry

describe('parity compare: a table the migration renamed', () => {
  const snap = {
    tables: {
      orders: { rows: 3, rls: true, force: true },
      t: { rows: 1, rls: true, force: false },
    },
    tenants: { orders: { x: 2, y: 1 } },
    policies: [
      'orders.orders_tenant_isolation PERMISSIVE ALL TO rocketflare_app USING (tenant_id = x) WITH CHECK (tenant_id = x)',
      't.p PERMISSIVE ALL TO rocketflare_app USING (x) WITH CHECK (x)',
    ],
    grants: ['rocketflare_app SELECT ON orders', 'rocketflare_app SELECT ON t'],
    defaults: [],
    roles: ['rocketflare_app'],
  }
  // The same rows under the plugin's name, its policy named the plugin's way.
  const moved = {
    ...snap,
    tables: { shop_orders: snap.tables.orders, t: snap.tables.t },
    tenants: { shop_orders: snap.tenants.orders },
    policies: [
      'shop_orders.shop_orders_tenant PERMISSIVE ALL TO rocketflare_app USING (tenant_id = x) WITH CHECK (tenant_id = x)',
      snap.policies[1],
    ],
    grants: ['rocketflare_app SELECT ON shop_orders', 'rocketflare_app SELECT ON t'],
  }
  const files = (after: unknown) => {
    const dir = tempDir()
    const a = path.join(dir, 'a.json')
    const b = path.join(dir, 'b.json')
    fs.writeFileSync(a, JSON.stringify(snap))
    fs.writeFileSync(b, JSON.stringify(after))
    return { dir, a, b }
  }

  it('compares clean with --rename old=new, and still finds a lost row or a looser policy', async () => {
    const { a, b } = files(moved)
    expect((await parity(['compare', a, b])).code).toBe(1)
    const r = await parity(['compare', a, b, '--rename', 'orders=shop_orders'])
    expect(r.code, r.lines.join('\n')).toBe(0)
    expect(r.lines).toContain('renamed: table orders is shop_orders (compared as one table)')
    expect((await parity(['compare', a, b, '--rename', 'orders=x"'])).code).toBe(2)
    const lost = files({ ...moved, tenants: { shop_orders: { x: 2 } } })
    expect(
      (await parity(['compare', lost.a, lost.b, '--rename', 'orders=shop_orders'])).lines
    ).toContain('✖ table shop_orders, tenant y: 1 rows before, 0 after')
    const loose = files({
      ...moved,
      policies: [
        moved.policies[0]?.replace('USING (tenant_id = x)', 'USING (true)'),
        snap.policies[1],
      ],
    })
    expect(
      (await parity(['compare', loose.a, loose.b, '--rename', 'orders=shop_orders'])).code
    ).toBe(1)
  })

  it("takes the rename from the migration's explained file with --added-by", async () => {
    const { dir, a, b } = files(moved)
    const migration = path.join(dir, '0099_replant.sql')
    const statement = 'ALTER TABLE "orders" RENAME TO "shop_orders";'
    fs.writeFileSync(migration, `${statement}\n`)
    fs.writeFileSync(
      path.join(dir, '0099_replant.explained.json'),
      JSON.stringify({
        statements: [
          {
            statement,
            reason: 'the orders plugin declares the table under its own prefix; rows kept',
          },
        ],
      })
    )
    const r = await parity(['compare', a, b, '--added-by', migration])
    expect(r.code, r.lines.join('\n')).toBe(0)
    expect(r.lines).toContain('renamed: table orders is shop_orders (compared as one table)')
  })
})

describe("the carry's role rewrite", () => {
  it("gives back the kit's own bytes from a 0.51 copy's folder", () => {
    const dir = copyFolder('fixture_desk_app')
    const out = carryMigrations(dir, 'fixture_desk_app')
    expect(out.refused).toEqual([])
    expect(out.written).toBe(true)
    // 54 policy statements in 0000–0045, each named again in every later snapshot.
    expect(out.files.filter(f => f.path.endsWith('.sql')).reduce((s, f) => s + f.replaced, 0)).toBe(
      54
    )
    for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.sql'))) {
      expect(fs.readFileSync(path.join(dir, name), 'utf8')).toBe(
        fs.readFileSync(path.join(MIGRATIONS, name), 'utf8')
      )
    }
    // The journal is the copy's own (cut at 0045); every snapshot is the kit's byte for byte.
    for (const name of fs.readdirSync(path.join(dir, 'meta')).filter(f => f !== '_journal.json')) {
      expect(fs.readFileSync(path.join(dir, 'meta', name), 'utf8')).toBe(
        fs.readFileSync(path.join(MIGRATIONS, 'meta', name), 'utf8')
      )
    }
    expect(carryMigrations(dir, 'fixture_desk_app')).toMatchObject({ replaced: 0, written: false })
  })

  it('rewrites the role as an identifier only, inside a body too', () => {
    const sql =
      'CREATE POLICY "p" ON "t" TO "shop_app" USING (true);\n' +
      'GRANT SELECT ON "t" TO shop_app;\n' +
      '-- shop_app in a comment stays\n' +
      'CREATE TABLE "shop_app_settings" ("id" int);\n' +
      'DO $$ BEGIN GRANT SELECT ON "u" TO "shop_app"; END $$;'
    const out = rewriteSqlRole(sql, 'shop_app', 'rocketflare_app')
    expect(out.refused).toEqual([])
    expect(out.replaced).toBe(3)
    expect(out.text).toBe(
      'CREATE POLICY "p" ON "t" TO "rocketflare_app" USING (true);\n' +
        'GRANT SELECT ON "t" TO rocketflare_app;\n' +
        '-- shop_app in a comment stays\n' +
        'CREATE TABLE "shop_app_settings" ("id" int);\n' +
        'DO $$ BEGIN GRANT SELECT ON "u" TO "rocketflare_app"; END $$;'
    )
  })

  it('refuses the name in a string literal, and in a snapshot outside a policy, writing nothing', () => {
    expect(
      rewriteSqlRole("SELECT 1;\nDO $$ BEGIN PERFORM 'shop_app'; END $$;", 'shop_app', 'r').refused
    ).toEqual([{ line: 2, what: "a string literal holds 'shop_app': 'shop_app'" }])
    const snapshot = {
      tables: {
        t: { policies: { p: { to: ['shop_app'], using: "current_user = 'shop_app'" } } },
      },
    }
    const out = rewriteSnapshotRole(snapshot, 'shop_app', 'rocketflare_app')
    expect(out.replaced).toBe(1)
    expect(out.refused).toEqual([{ path: '$.tables.t.policies.p.using', what: "holds 'shop_app'" }])

    const dir = copyFolder('fixture_desk_app')
    const first = path.join(dir, '0000_cute_violations.sql')
    const before = fs.readFileSync(first, 'utf8')
    fs.writeFileSync(first, `${before}\nSELECT 'fixture_desk_app';`)
    const refused = carryMigrations(dir, 'fixture_desk_app')
    expect(refused.written).toBe(false)
    expect(refused.refused).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, '0001_bored_zaladane.sql'), 'utf8')).toContain(
      'fixture_desk_app'
    )
  })
})

// ------------------------------------------------------------------ drizzle-kit

/**
 * `drizzle-kit generate` over `dir` against this app's schema with the example domains kept; the
 * new SQL file's text. The config is written in a folder of its own outside the checkout: a file
 * under `apps/` would be seen, and then miss, by every test that walks the source tree (the
 * conformance rule's) while this one runs.
 */
function generate(dir: string): string {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-replant-drizzle-'))
  const config = path.join(configDir, 'drizzle.config.ts')
  fs.writeFileSync(
    config,
    `export default ${JSON.stringify({ schema: [path.join(WEB, 'src/db/schema/index.ts'), ...EXAMPLE_SCHEMAS], out: path.relative(WEB, dir), dialect: 'postgresql', strict: true, dbCredentials: { url: 'postgresql://none:none@127.0.0.1:1/none' } })}\n`
  )
  try {
    const before = new Set(fs.readdirSync(dir))
    const run = spawnSync(
      'pnpm',
      ['exec', 'drizzle-kit', 'generate', '--config', config, '--name', 'replant'],
      {
        cwd: WEB,
        encoding: 'utf8',
      }
    )
    expect(run.status, run.stderr).toBe(0)
    const added = fs.readdirSync(dir).filter(f => f.endsWith('.sql') && !before.has(f))
    expect(added).toHaveLength(1)
    return fs.readFileSync(path.join(dir, added[0] as string), 'utf8')
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true })
  }
}

/** Indexes 1.x replaced with one led by another column: the drop loses no data, and a person explains it. */
const REPLACED_INDEXES = [
  'DROP INDEX "agent_runs_tenant_parent_idx"',
  'DROP INDEX "ai_usage_tenant_run_idx"',
]

/** The rule on `users` 1.x says in other words, which a person explains too. */
const isRewordedRule = (s: string) =>
  s.startsWith('ALTER POLICY "users_tenant_isolation" ON "users"')

describe.skipIf(OTHER_PLUGINS)("drizzle-kit over a replanted app's migrations", () => {
  it('without the carry: one ALTER POLICY … TO per policy, never a drop and create', () => {
    const sql = generate(copyFolder('fixture_desk_app'))
    const statements = splitStatements(sql).map(s => s.text)
    const policies = statements.filter(s => /POLICY/.test(s) && !onNewTable(s))
    expect(policies.length).toBeGreaterThan(40)
    expect(
      policies.every(s => s.startsWith('ALTER POLICY') && s.includes('TO rocketflare_app'))
    ).toBe(true)
    expect(statements.some(s => /^(DROP|CREATE) POLICY/.test(s) && !onNewTable(s))).toBe(false)
  })

  it('after the carry: no policy statement but those on users; the drops are the supplement’s and the replaced indexes, and the rest is additive', () => {
    const dir = copyFolder('fixture_desk_app')
    carryMigrations(dir, 'fixture_desk_app')
    const sql = generate(dir)
    // The only policies are those of the tables 1.x creates, created with them, and the two on `users`
    // 1.x added or reworded.
    const policies = splitStatements(sql)
      .map(s => s.text)
      .filter(s => /POLICY/.test(s) && !/POLICY "users_\w+" ON "users"/.test(s))
    expect(policies.every(s => s.startsWith('CREATE POLICY') && onNewTable(s))).toBe(true)
    const flagged = destructiveStatements(sql).map(f => f.text)
    expect(flagged.filter(isRewordedRule)).toHaveLength(1)
    expect(flagged.filter(s => !isRewordedRule(s))).toEqual([
      'ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_agent_run_id_agent_runs_id_fk"',
      ...REPLACED_INDEXES,
    ])
    const { text, removed } = removeSupersededDrops(sql)
    expect(removed).toHaveLength(1)
    expect(
      destructiveStatements(text)
        .map(f => f.text)
        .filter(s => !isRewordedRule(s))
    ).toEqual(REPLACED_INDEXES)
    // What is left only adds: a replant never drops or rewrites the database. (Not compared to
    // the kit's migrations statement for statement: drizzle-kit creates a later-widened table
    // whole, so that broke on every legitimate 1.x migration and proved nothing more.)
    const left = splitStatements(text).map(s => s.text)
    expect(left.length).toBeGreaterThan(0)
    expect(left.filter(s => !ADDITIVE.test(s) && !isRewordedRule(s))).toEqual(REPLACED_INDEXES)
  })
})

// ------------------------------------------------------------------ a database across and back

const EPHEMERAL = isEphemeralTestRun(process.env)
const SKIPPED = EPHEMERAL ? ' [skipped: ephemeral gate — no TCP, no CREATE DATABASE]' : ''
const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 10)
const legacy = `rf_rp_${suffix}_app`
const role = `rf_rp_${suffix}_new`
const freshRole = `rf_rp_${suffix}_fresh`
const databases = {
  copy: `rf_rp_copy_${suffix}`,
  fresh: `rf_rp_fresh_${suffix}`,
  stale: `rf_rp_stale_${suffix}`,
}
const admin = postgres(testDatabaseUrl(), { max: 1, onnotice: () => {} })
const env = { DATABASE_DRIVER: 'postgres', NEON_LOCAL_PROXY: '' }
let neonRelay: PgRelay | undefined

function urlOf(database: string): string {
  const url = new URL(testDatabaseUrl())
  url.pathname = `/${database}`
  return url.toString()
}

/** The replanted folder: the copy's carried, then 1.x's own later migrations (what generate writes). */
function replantedFolder(target = role): string {
  const dir = copyFolder(legacy)
  expect(carryMigrations(dir, legacy, { role: target }).refused).toEqual([])
  const journal = JSON.parse(fs.readFileSync(path.join(MIGRATIONS, 'meta/_journal.json'), 'utf8'))
  journal.entries = journal.entries.filter((e: { tag: string }) => e.tag !== EXAMPLES_DROPPED)
  fs.writeFileSync(path.join(dir, 'meta/_journal.json'), JSON.stringify(journal))
  for (const { tag } of journal.entries) {
    if (!fs.existsSync(path.join(dir, `${tag}.sql`))) {
      // 1.x's own, under the app's role: what the app's own `drizzle-kit generate` writes.
      const text = fs.readFileSync(path.join(MIGRATIONS, `${tag}.sql`), 'utf8')
      fs.writeFileSync(
        path.join(dir, `${tag}.sql`),
        // `ALTER POLICY … TO` is the one statement drizzle-kit writes the role in unquoted.
        text
          .replaceAll('"rocketflare_app"', `"${target}"`)
          .replaceAll(' TO rocketflare_app ', ` TO "${target}" `)
      )
    }
  }
  return dir
}

async function policyRoles(database: string): Promise<string[]> {
  const sql = postgres(urlOf(database), { max: 1, onnotice: () => {} })
  try {
    const rows = await sql<{ r: string }[]>`
      SELECT DISTINCT unnest(roles)::text AS r FROM pg_policies WHERE schemaname = 'public' ORDER BY 1`
    return rows.map(r => r.r)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

describe.skipIf(EPHEMERAL || OTHER_PLUGINS)(
  `a 0.51 database replanted and rolled back${SKIPPED}`,
  () => {
    beforeAll(async () => {
      neonRelay = await relay()
      for (const name of Object.values(databases)) await admin.unsafe(`CREATE DATABASE ${name}`)
    })

    afterAll(async () => {
      neonRelay?.close()
      for (const name of Object.values(databases)) {
        await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      }
      await admin.unsafe(`DROP ROLE IF EXISTS ${legacy}`)
      await admin.unsafe(`DROP ROLE IF EXISTS ${role}`)
      await admin.unsafe(`DROP ROLE IF EXISTS ${freshRole}`)
      await admin.end({ timeout: 5 })
    })

    let copy = ''
    let before: Awaited<ReturnType<typeof snapshotDatabase>>
    beforeAll(async () => {
      // The 0.51 copy: its role, its migrations, some rows in two tenants.
      // As the 0.x `db:migrate` does it: role phase, migrations, grants phase.
      copy = copyFolder(legacy)
      await applyDbRoles({
        databaseUrl: urlOf(databases.copy),
        appDatabaseUrl: '',
        role: legacy,
        phase: 'role',
        quiet: true,
        env,
      })
      await runMigrations(urlOf(databases.copy), {
        migrationsFolder: copy,
        quiet: true,
        env,
        schema: false,
      })
      await applyDbRoles({
        databaseUrl: urlOf(databases.copy),
        appDatabaseUrl: '',
        role: legacy,
        phase: 'grants',
        quiet: true,
        env,
      })
      const db = postgres(urlOf(databases.copy), { max: 1, onnotice: () => {} })
      try {
        await db.unsafe(`
        INSERT INTO tenants (id, name, slug) VALUES
          ('00000000-0000-4000-8000-00000000000a', 'A', 'a'), ('00000000-0000-4000-8000-00000000000b', 'B', 'b');
        INSERT INTO tenant_settings (tenant_id) VALUES
          ('00000000-0000-4000-8000-00000000000a'), ('00000000-0000-4000-8000-00000000000b');
        INSERT INTO activity_events (tenant_id, type) VALUES
          ('00000000-0000-4000-8000-00000000000a', 'x'), ('00000000-0000-4000-8000-00000000000a', 'y'),
          ('00000000-0000-4000-8000-00000000000b', 'z');`)
      } finally {
        await db.end({ timeout: 5 })
      }
      before = await snapshotDatabase(urlOf(databases.copy), env)
      expect(await policyRoles(databases.copy)).toEqual([legacy])
    })

    it('renames, migrates, keeps every row and rule, and comes back', async () => {
      // The replant's db:migrate: role (renames), migrations (carried + 1.0's), supplements, grants.
      const renamed = await applyDbRoles({
        databaseUrl: urlOf(databases.copy),
        appDatabaseUrl: '',
        role,
        legacyRole: legacy,
        phase: 'role',
        quiet: true,
        env,
      })
      expect(renamed.legacy?.outcome).toBe('renamed')
      const replanted = replantedFolder()
      await runMigrations(urlOf(databases.copy), {
        migrationsFolder: replanted,
        quiet: true,
        env,
        schema: SCHEMA,
      })
      await applyDbRoles({
        databaseUrl: urlOf(databases.copy),
        appDatabaseUrl: '',
        role,
        phase: 'grants',
        quiet: true,
        env,
      })

      // Parity, read under the other driver too: equal once the old role reads as the new one.
      const after = await snapshotDatabase(urlOf(databases.copy), env)
      const afterNeon = await snapshotDatabase(urlOf(databases.copy), {
        DATABASE_DRIVER: 'neon',
        NEON_LOCAL_PROXY: neonRelay?.url,
      })
      expect(afterNeon).toEqual(after)
      // As the person's `parity compare --added-by <the replant migration>` reads it: equal, with
      // 1.x's new tables (empty, their policies and grants) listed as added.
      const compared = compareParity(before, after, {
        roleMap: { [legacy]: role },
        added: new Set(TABLES_SINCE_0X),
      })
      // The rules on `users`, the one table 0.x had whose rules 1.x changed: a new one, for reading people
      // who are no longer members, and the same people in other words
      // (`packages/kit-core/tests/api/security/people-visibility.test.ts`).
      expect(
        compared.differences.filter(
          d => !/ users\.users_(former_member_read|tenant_isolation) /.test(d)
        ),
        'after'
      ).toEqual([])
      expect(compared.added.filter(l => l.startsWith('table ')).sort()).toEqual(
        TABLES_SINCE_0X.map(t => `table ${t} (0 rows)`).sort()
      )
      expect(diffParity(before, after).length).toBeGreaterThan(0)
      expect(before.tenants.activity_events).toEqual({
        '00000000-0000-4000-8000-00000000000a': 2,
        '00000000-0000-4000-8000-00000000000b': 1,
      })
      expect(await policyRoles(databases.copy)).toEqual([role])

      // Rollback: the reverse rename, and the 0.51 tooling's migrate has nothing to do and works.
      await admin.unsafe(`ALTER ROLE ${role} RENAME TO ${legacy}`)
      await runMigrations(urlOf(databases.copy), {
        migrationsFolder: copy,
        quiet: true,
        env,
        schema: false,
      })
      await applyDbRoles({
        databaseUrl: urlOf(databases.copy),
        appDatabaseUrl: '',
        role: legacy,
        phase: 'all',
        quiet: true,
        env,
      })
      expect(await policyRoles(databases.copy)).toEqual([legacy])
      expect(
        diffParity(before, await snapshotDatabase(urlOf(databases.copy), env)).filter(
          // The reworded rule stays: it lets the same people through, and 0.x never reads its text.
          l => !onNewTable(l) && !/ users\.users_tenant_isolation /.test(l)
        )
      ).toEqual([])
    })

    it("reads a table's implicit owner grants (a NULL ACL, as pg_restore leaves one) as granted", async () => {
      const db = postgres(urlOf(databases.copy), { max: 1, onnotice: () => {} })
      try {
        await db.unsafe('CREATE TABLE parity_owner_only (id int)')
        // What pg_restore leaves on a table whose ACL is the owner's default: none at all.
        await db.unsafe("UPDATE pg_class SET relacl = NULL WHERE relname = 'parity_owner_only'")
        const implicit = await snapshotDatabase(urlOf(databases.copy), env)
        await db.unsafe('REVOKE ALL ON parity_owner_only FROM PUBLIC')
        const explicit = await snapshotDatabase(urlOf(databases.copy), env)
        expect(implicit.grants.filter(g => g.endsWith(' ON parity_owner_only'))).not.toEqual([])
        expect(diffParity(implicit, explicit)).toEqual([])
      } finally {
        await db.unsafe('DROP TABLE IF EXISTS parity_owner_only')
        await db.end({ timeout: 5 })
      }
    })

    it('a database made from nothing takes the carried folder; the untouched one cannot', async () => {
      await admin.unsafe(`CREATE ROLE ${freshRole} NOLOGIN`)
      const replanted = replantedFolder(freshRole)
      await runMigrations(urlOf(databases.fresh), {
        migrationsFolder: replanted,
        quiet: true,
        env,
        schema: SCHEMA,
      })
      expect(await policyRoles(databases.fresh)).toEqual([freshRole])
      const untouched = copyFolder(`rf_rp_${suffix}_gone_app`)
      const failed = await runMigrations(urlOf(databases.stale), {
        migrationsFolder: untouched,
        quiet: true,
        env,
        schema: false,
      }).then(
        () => null,
        (error: Error & { cause?: Error }) => `${error.message} ${error.cause?.message ?? ''}`
      )
      expect(failed).toMatch(/CREATE POLICY[\s\S]*role "rf_rp_\w+_gone_app" does not exist/)
    })

    it('the command compares two snapshots and says what differs', async () => {
      const dir = tempDir()
      const a = path.join(dir, 'a.json')
      const b = path.join(dir, 'b.json')
      const snap = {
        tables: { t: { rows: 2, rls: true, force: false } },
        tenants: { t: { x: 2 } },
        policies: [`t.p PERMISSIVE ALL TO ${legacy} USING (x) WITH CHECK (x)`],
        grants: [],
        defaults: [],
        roles: [legacy],
      }
      fs.writeFileSync(a, JSON.stringify(snap))
      fs.writeFileSync(
        b,
        JSON.stringify({
          ...snap,
          tenants: { t: { x: 1 } },
          policies: [snap.policies[0]?.replace(legacy, 'rocketflare_app')],
          roles: ['rocketflare_app'],
        })
      )
      expect(
        (await parity(['compare', a, b, '--role-map', `${legacy}=rocketflare_app`])).lines
      ).toEqual(['✖ table t, tenant x: 2 rows before, 1 after', '1 difference(s)'])
      expect((await parity(['compare', a, b, '--role-map', 'x"=y'])).code).toBe(2)
    })

    it("passes what the replant's own migration adds (a new empty table, its policy and grants), and nothing else", async () => {
      const dir = tempDir()
      const a = path.join(dir, 'a.json')
      const b = path.join(dir, 'b.json')
      const migration = path.join(dir, '0099_replant.sql')
      fs.writeFileSync(
        migration,
        'CREATE TABLE "outbox" (\n\t"id" uuid PRIMARY KEY\n);\n--> statement-breakpoint\nALTER TABLE "t" ADD COLUMN "c" text;\n'
      )
      const snap = {
        tables: { t: { rows: 2, rls: true, force: false } },
        tenants: { t: { x: 2 } },
        policies: [`t.p PERMISSIVE ALL TO ${legacy} USING (x) WITH CHECK (x)`],
        grants: [`${legacy} SELECT ON t`],
        defaults: [],
        roles: [legacy],
      }
      const withOutbox = (rows: number) => ({
        ...snap,
        tables: { ...snap.tables, outbox: { rows, rls: true, force: false } },
        policies: [
          `t.p PERMISSIVE ALL TO rocketflare_app USING (x) WITH CHECK (x)`,
          'outbox.outbox_tenant_isolation PERMISSIVE ALL TO rocketflare_app USING (x) WITH CHECK (x)',
        ],
        grants: ['rocketflare_app SELECT ON t', 'rocketflare_app INSERT|SELECT ON outbox'],
        roles: ['rocketflare_app'],
      })
      fs.writeFileSync(a, JSON.stringify(snap))
      fs.writeFileSync(b, JSON.stringify(withOutbox(0)))
      const map = ['--role-map', `${legacy}=rocketflare_app`]
      // Without the option, the new table is a difference (as before).
      expect((await parity(['compare', a, b, ...map])).code).toBe(1)
      const passed = await parity(['compare', a, b, ...map, '--added-by', migration])
      expect(passed.code, passed.lines.join('\n')).toBe(0)
      expect(passed.lines.join('\n')).toMatch(/added by 0099_replant\.sql: table outbox \(0 rows\)/)
      expect(passed.lines.join('\n')).toMatch(/\+ policy outbox\.outbox_tenant_isolation/)
      expect(passed.lines.join('\n')).toMatch(/\+ grant rocketflare_app INSERT\|SELECT ON outbox/)
      // Rows in the new table, or a change elsewhere, still fail.
      fs.writeFileSync(b, JSON.stringify(withOutbox(3)))
      const rows = await parity(['compare', a, b, ...map, '--added-by', migration])
      expect(rows.code).toBe(1)
      expect(rows.lines).toContain('✖ table outbox: only after (3 rows)')
      fs.writeFileSync(
        b,
        JSON.stringify({ ...withOutbox(0), grants: ['rocketflare_app INSERT|SELECT ON outbox'] })
      )
      const lost = await parity(['compare', a, b, ...map, '--added-by', migration])
      expect(lost.code).toBe(1)
      expect(lost.lines).toContain('✖ grant only before: rocketflare_app SELECT ON t')
      expect((await parity(['compare', a, b, '--added-by', path.join(dir, 'none.sql')])).code).toBe(
        2
      )
    })
  }
)
