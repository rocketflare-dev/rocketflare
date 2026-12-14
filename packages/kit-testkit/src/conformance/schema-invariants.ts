/**
 * Schema invariants the app's migrations must carry, catalog-driven so a hand-edited migration
 * cannot drift from the schema silently (a kit check: `checks/api/schema-invariants.test.ts`).
 *
 * - Harm, failing everywhere: the uniqueness rules sign-in depends on, and every foreign key
 *   carrying `tenant_id` is `ON DELETE CASCADE` (else `tenant.purge` leaves rows behind).
 * - The kit's conventions: every `*_at` column (and every timestamp) is `timestamptz`, every `id`
 *   is a uuid. They fail on the kit's own tables (the kit packages' schema slices) and are a kit
 *   choice on the app's own (its domains', its plugins'): a failure in the kit repository, a
 *   `⚠ [kit-check] schema-invariants` line in an app.
 */

import * as agentsSchema from '@rocketflare/kit-agents/schema'
import * as aiSchema from '@rocketflare/kit-ai/schema'
import { rows as resultRows } from '@rocketflare/kit-core/db/client'
import * as coreSchema from '@rocketflare/kit-core/schema'
import * as mcpSchema from '@rocketflare/kit-mcp/schema'
import { type SQL, sql } from 'drizzle-orm'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { setupTestDatabase } from '../fixtures/db'
import { kitChoice } from '../fixtures/kit-checks'

/** The kit's own tables: every table the kit packages' schema slices declare. */
export function kitTableNames(): ReadonlySet<string> {
  const names = new Set<string>()
  for (const slice of [coreSchema, aiSchema, agentsSchema, mcpSchema]) {
    for (const value of Object.values(slice)) {
      if (value instanceof PgTable) names.add(getTableConfig(value).name)
    }
  }
  return names
}

/** A column that breaks a convention, as a finding. */
interface Column {
  readonly table_name: string
  readonly column_name: string
  readonly data_type: string
}

/**
 * The findings for `columns` that break the convention, split by owner: the kit's own tables'
 * (`kit`, which always fail) and the app's (`app`, a kit choice).
 */
export function splitByOwner(
  columns: readonly Column[],
  broken: (c: Column) => boolean,
  kitTables: ReadonlySet<string>
): { kit: string[]; app: string[] } {
  const kit: string[] = []
  const app: string[] = []
  for (const c of columns.filter(broken)) {
    const finding = `${c.table_name}.${c.column_name} is ${c.data_type}`
    ;(kitTables.has(c.table_name) ? kit : app).push(finding)
  }
  return { kit, app }
}

/** Registers the schema invariants suite over the app's database. Call at a test file's top level. */
export function describeSchemaInvariants(): void {
  const db = setupTestDatabase()
  const rows = async <T>(query: SQL): Promise<T[]> => resultRows<T>(await db.execute(query))

  describe('schema invariants', () => {
    it('oauth_providers is UNIQUE on (provider, provider_user_id)', async () => {
      const constraints = await rows<{ def: string }>(sql`
        SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'public.oauth_providers'::regclass AND contype = 'u'`)
      expect(constraints.map(c => c.def)).toContain('UNIQUE (provider, provider_user_id)')
    })

    it('team_invitations has ONE pending invitation per (tenant, lower(email))', async () => {
      const [idx] = await rows<{ def: string }>(sql`
        SELECT indexdef AS def FROM pg_indexes
        WHERE schemaname = 'public' AND indexname = 'team_invitations_pending_email_idx'`)
      expect(idx?.def).toMatch(/^CREATE UNIQUE INDEX/)
      expect(idx?.def).toContain('tenant_id, lower(email)')
      expect(idx?.def).toMatch(/WHERE \(\(accepted_at IS NULL\) AND \(revoked_at IS NULL\)\)/)
    })

    it('users.email is unique case-insensitively', async () => {
      const [idx] = await rows<{ def: string }>(sql`
        SELECT indexdef AS def FROM pg_indexes
        WHERE schemaname = 'public' AND indexname = 'users_email_lower_idx'`)
      expect(idx?.def).toMatch(/^CREATE UNIQUE INDEX .* \(lower\(email\)\)$/)
    })

    it('credential hashes are unique (sessions, magic links, invitations, API keys)', async () => {
      const constraints = await rows<{ table: string; def: string }>(sql`
        SELECT conrelid::regclass::text AS "table", pg_get_constraintdef(oid) AS def
        FROM pg_constraint WHERE contype = 'u' AND connamespace = 'public'::regnamespace`)
      const uniques = new Set(constraints.map(c => `${c.table}:${c.def}`))
      for (const [table, column] of [
        ['user_sessions', 'token_hash'],
        ['magic_link_tokens', 'token_hash'],
        ['team_invitations', 'token_hash'],
        ['api_keys', 'key_hash'],
        ['tenants', 'slug'],
      ]) {
        expect(uniques.has(`${table}:UNIQUE (${column})`), `${table}.${column}`).toBe(true)
      }
    })

    it('every foreign key carrying tenant_id cascades from tenants', async () => {
      // pg_catalog, not information_schema: the information_schema join on constraint_name is slow
      // enough (seconds once installed plugins add their tables) to time the test out in CI.
      // Every foreign key carrying `tenant_id` (the single-column one to `tenants` and a composite
      // `(tenant_id, x) → t(tenant_id, id)` alike) must be ON DELETE CASCADE, so `tenant.purge`
      // reaches every row. `confdeltype` is a one-letter code, spelled out here so a failure names
      // the rule a person wrote ('a', NO ACTION, is what a reference with no onDelete gets).
      const fks = await rows<{ table_name: string; fk_name: string; delete_rule: string }>(
        sql`
        SELECT c.conrelid::regclass::text AS table_name,
               c.conname::text AS fk_name,
               CASE c.confdeltype
                 WHEN 'c' THEN 'CASCADE'
                 WHEN 'a' THEN 'NO ACTION'
                 WHEN 'r' THEN 'RESTRICT'
                 WHEN 'n' THEN 'SET NULL'
                 WHEN 'd' THEN 'SET DEFAULT'
                 ELSE c.confdeltype::text
               END AS delete_rule
        FROM pg_constraint c
        JOIN pg_namespace n ON n.oid = c.connamespace
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
        WHERE c.contype = 'f' AND n.nspname = 'public' AND a.attname = 'tenant_id'`
      )
      expect(fks.length).toBeGreaterThan(0)
      for (const fk of fks) {
        expect(
          fk.delete_rule,
          `${fk.table_name} (${fk.fk_name}) is ON DELETE ${fk.delete_rule}: every foreign ` +
            'key carrying tenant_id must be ON DELETE CASCADE so tenant.purge reaches every row — ' +
            "add { onDelete: 'cascade' } to the reference and run pnpm db:generate"
        ).toBe('CASCADE')
      }
    })

    it('every *_at column is timestamptz and there is no naive timestamp (kit tables fail; the app’s own warn in an app)', async () => {
      const cols = await rows<Column>(sql`
        SELECT table_name::text, column_name::text, data_type::text FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (column_name LIKE '%\\_at' OR data_type LIKE 'timestamp%')`)
      expect(cols.length).toBeGreaterThan(20)
      const { kit, app } = splitByOwner(
        cols,
        c => c.data_type !== 'timestamp with time zone',
        kitTableNames()
      )
      expect(kit, 'a kit table holds a column that is not timestamptz').toEqual([])
      expect(
        kitChoice(
          'schema-invariants',
          app.map(f => `${f}, not timestamptz (a naive timestamp loses the zone)`)
        )
      ).toEqual([])
    })

    it('every id column is a uuid (kit tables fail; the app’s own warn in an app)', async () => {
      const ids = await rows<Column>(sql`
        SELECT table_name::text, column_name::text, data_type::text FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'id'`)
      const { kit, app } = splitByOwner(ids, c => c.data_type !== 'uuid', kitTableNames())
      expect(kit, 'a kit table’s id is not a uuid').toEqual([])
      expect(
        kitChoice(
          'schema-invariants',
          app.map(f => `${f}, not uuid`)
        )
      ).toEqual([])
    })
  })
}
