/**
 * The SQL supplements (`@rocketflare/kit-core/db/supplements`): schema a table definition cannot
 * declare, which drizzle-kit therefore never generates and would never notice missing. The migrator
 * applies the ones the app's schema barrel exports after the migrations, on every run
 * (`@rocketflare/kit-tools/database/migrate`). This file proves the composed list, that the
 * migrated database holds what each supplement makes, that migrating again changes nothing, and
 * that a failing supplement is named and leaves nothing behind. Today the one supplement is
 * kit-agents' `ai_usage.agent_run_id` → `agent_runs.id` foreign key.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as schema from '@kit-app/db/schema'
import { AI_USAGE_AGENT_RUN_FK, agentRuns, aiUsage } from '@kit-app/db/schema'
import type { AgentKey } from '@kit-app/shared/ai/agents'
import { createTestTenantWithUser } from '@rocketflare/kit-testkit/fixtures/auth'
import {
  runTestMigrations,
  setupTestDatabase,
  testDatabaseUrl,
} from '@rocketflare/kit-testkit/fixtures/db'
import { openScriptSql } from '@rocketflare/kit-tools/database/internal/sql'
import { applySqlSupplements, loadSqlSupplements } from '@rocketflare/kit-tools/database/migrate'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { rows } from '../../src/db/client'
import { APP_ROLE } from '../../src/db/internal/rls'
import { composedSqlSupplements, KIT_UNIT_ORDER, sqlSupplements } from '../../src/db/supplements'

const db = setupTestDatabase()

/**
 * What a supplement can make, read from the catalogue: constraints, indexes, functions outside
 * extensions, triggers, views, policies, extensions and the app role's table grants. Other files'
 * throwaway roles are left out: they come and go while this file runs.
 */
async function catalogue(): Promise<string[]> {
  const found = rows<{ line: string }>(
    await db.execute(sql`
      SELECT 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS line
        FROM pg_constraint WHERE connamespace = 'public'::regnamespace
      UNION ALL SELECT 'index ' || indexdef FROM pg_indexes WHERE schemaname = 'public'
      UNION ALL SELECT 'function ' || p.oid::regprocedure || ' ' || md5(pg_get_functiondef(p.oid))
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f', 'p')
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
      UNION ALL SELECT 'trigger ' || pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
      UNION ALL SELECT 'view ' || viewname || ' ' || md5(definition) FROM pg_views WHERE schemaname = 'public'
      UNION ALL SELECT 'policy ' || tablename || ' ' || policyname || ' ' || coalesce(qual, '') || coalesce(with_check, '')
        FROM pg_policies WHERE schemaname = 'public'
      UNION ALL SELECT 'extension ' || extname || ' ' || extversion FROM pg_extension
      UNION ALL SELECT 'grant ' || table_name || ' ' || privilege_type
        FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND grantee = ${APP_ROLE}`)
  )
  return found.map(r => r.line).sort()
}

describe('SQL supplements', () => {
  it('the composed schema declares them in unit order, the kit units first', () => {
    const composed = composedSqlSupplements(schema)
    expect(composed.map(s => `${s.unit}/${s.name}`)).toEqual(['kit:agents/ai-usage-agent-run-fk'])
    const order = composedSqlSupplements({
      zPlugin: sqlSupplements('plugin:b', [{ name: 'p', sql: 'SELECT 1' }]),
      aDomain: sqlSupplements('domain:a', [{ name: 'd', sql: 'SELECT 1' }]),
      mcp: sqlSupplements('kit:mcp', [{ name: 'm', sql: 'SELECT 1' }]),
      core: sqlSupplements('kit:core', [
        { name: 'c2', sql: 'SELECT 1' },
        { name: 'c1', sql: 'SELECT 1' },
      ]),
      notOne: { unit: 'kit:ai', supplements: [] },
    })
    expect(order.map(s => `${s.unit}/${s.name}`)).toEqual([
      'kit:core/c2',
      'kit:core/c1',
      'kit:mcp/m',
      'domain:a/d',
      'plugin:b/p',
    ])
    expect(KIT_UNIT_ORDER[0]).toBe('kit:core')
  })

  it('refuses a unit declared twice, a name used twice and an empty statement', () => {
    const one = sqlSupplements('kit:core', [{ name: 'a', sql: 'SELECT 1' }])
    expect(() => composedSqlSupplements({ one, two: one })).toThrow(/'kit:core' is declared twice/)
    expect(() =>
      composedSqlSupplements({
        x: sqlSupplements('kit:core', [
          { name: 'a', sql: 'SELECT 1' },
          { name: 'a', sql: 'SELECT 2' },
        ]),
      })
    ).toThrow(/names 'a' twice/)
    expect(() =>
      composedSqlSupplements({ x: sqlSupplements('kit:core', [{ name: 'a', sql: ' ' }]) })
    ).toThrow(/no name or no sql/)
  })

  it('the migrator loads them from a schema path, and refuses a missing one', async () => {
    expect(await loadSqlSupplements(false)).toEqual([])
    await expect(loadSqlSupplements('/nonexistent/src/db/schema/index.ts')).rejects.toThrow(
      /No schema at .* to read SQL supplements from/
    )
  })

  it('the migrated database holds the ai_usage → agent_runs foreign key, ON DELETE SET NULL', async () => {
    const found = rows<{ table: string; definition: string; onDelete: string }>(
      await db.execute(sql`
        SELECT conrelid::regclass::text AS "table", pg_get_constraintdef(oid) AS definition,
               confdeltype::text AS "onDelete"
        FROM pg_constraint WHERE conname = ${AI_USAGE_AGENT_RUN_FK}`)
    )
    expect(found).toEqual([
      {
        table: 'ai_usage',
        definition: 'FOREIGN KEY (agent_run_id) REFERENCES agent_runs(id) ON DELETE SET NULL',
        onDelete: 'n',
      },
    ])
  })

  it('migrating again, and running every supplement again, changes nothing', async () => {
    const before = await catalogue()
    await runTestMigrations()
    expect(await catalogue()).toEqual(before)
    const script = openScriptSql(testDatabaseUrl())
    try {
      await applySqlSupplements(script, composedSqlSupplements(schema))
    } finally {
      await script.end()
    }
    expect(await catalogue()).toEqual(before)
  })

  it("migrating again reads the fixture app's migrations, never the working directory's", async () => {
    // An app's own `./migrations` (the cwd under `pnpm test --kit` in an app) may hold a migration
    // timestamped after the fixture's: drizzle would apply it to the fixture's database and fail.
    const cwd = process.cwd()
    const appDir = mkdtempSync(path.join(tmpdir(), 'rf-app-migrations-'))
    mkdirSync(path.join(appDir, 'migrations', 'meta'), { recursive: true })
    writeFileSync(
      path.join(appDir, 'migrations', 'meta', '_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'postgresql',
        entries: [
          { idx: 0, version: '7', when: 4102444800000, tag: '0000_app_later', breakpoints: true },
        ],
      })
    )
    writeFileSync(
      path.join(appDir, 'migrations', '0000_app_later.sql'),
      'ALTER TABLE "app_table_the_fixture_lacks" ADD COLUMN "x" integer;'
    )
    const before = await catalogue()
    try {
      process.chdir(appDir)
      await runTestMigrations()
    } finally {
      process.chdir(cwd)
      rmSync(appDir, { recursive: true, force: true })
    }
    expect(await catalogue()).toEqual(before)
  })

  it('a failing supplement is named with its unit, and the ones before it are rolled back', async () => {
    const probe = `supplement_probe_${randomBytes(4).toString('hex')}`
    const script = openScriptSql(testDatabaseUrl())
    try {
      await expect(
        applySqlSupplements(script, [
          {
            unit: 'kit:probe',
            name: 'makes-a-function',
            sql: `CREATE FUNCTION ${probe}() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
          },
          { unit: 'kit:probe', name: 'divides-by-zero', sql: 'SELECT 1 / 0' },
        ])
      ).rejects.toThrow(
        /SQL supplement 'divides-by-zero' of unit 'kit:probe' failed, so none was applied: division by zero/
      )
    } finally {
      await script.end()
    }
    const left = rows<{ n: number }>(
      await db.execute(sql`SELECT count(*)::int AS n FROM pg_proc WHERE proname = ${probe}`)
    )
    expect(left).toEqual([{ n: 0 }])
  })

  it('deleting a run keeps its usage rows and clears their run id', async () => {
    const { tenant } = await createTestTenantWithUser(db, 'admin')
    const [run] = await db
      .insert(agentRuns)
      .values({ tenantId: tenant.id, agentKey: 'supplement-probe' as AgentKey, input: {} })
      .returning()
    if (!run) throw new Error('no run')
    const [usage] = await db
      .insert(aiUsage)
      .values({
        tenantId: tenant.id,
        agentRunId: run.id,
        feature: 'agent',
        provider: 'anthropic',
        model: 'm',
      })
      .returning()
    if (!usage) throw new Error('no usage')
    await db.delete(agentRuns).where(eq(agentRuns.id, run.id))
    const [after] = await db.select().from(aiUsage).where(eq(aiUsage.id, usage.id))
    expect(after?.agentRunId).toBeNull()
  })
})
