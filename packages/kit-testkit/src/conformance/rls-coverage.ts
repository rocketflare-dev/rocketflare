/**
 * Row-level security coverage over the app's database, catalog-driven (a kit check:
 * `checks/api/rls-coverage.test.ts`, the always tier): every table with a `tenant_id` column carries
 * a policy, the set of policies in Postgres equals the set the app's schema declares, the
 * unpolicied tables are exactly the kit's `RLS_EXCLUDED_TABLES` and those the composed units
 * exclude (a plugin's `rlsExcludedTables`), the platform-read tables are exactly those the composed
 * units declare (`platformReadTables`), and the revoked tables grant NOTHING to the app role. Runs
 * in `off` mode: the policies exist and are inert (the owner connection bypasses them); the role
 * cannot bypass RLS.
 *
 * Harm: a tenant table without `tenantIsolation()` fails in every app. There is no app exemption:
 * a table with no `tenant_id` and no policy belongs in the kit's list or its unit's.
 *
 * The app is read through the test kit (`testApp().schema`, `testHost.units`), never imported.
 */

import { rows as resultRows } from '@rocketflare/kit-core/db/client'
import { APP_ROLE, RLS_EXCLUDED_TABLES, RLS_REVOKED_TABLES } from '@rocketflare/kit-core/schema'
import { type SQL, sql } from 'drizzle-orm'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { setupTestDatabase } from '../fixtures/db'
import { testHost } from '../fixtures/entry-points'
import { testApp } from '../fixtures/test-app'

/** `ARRAY['a','b']::text[]`: drizzle renders a JS array parameter as a record, not an array. */
function textArray(values: readonly string[]): SQL {
  return sql`ARRAY[${sql.join(
    values.map(v => sql`${v}`),
    sql`, `
  )}]::text[]`
}

/** Every table and its policies, as the app's schema declares them. */
function declared(schema: object): Map<string, string[]> {
  const tables = new Map<string, string[]>()
  for (const value of Object.values(schema)) {
    if (!(value instanceof PgTable)) continue
    const cfg = getTableConfig(value)
    tables.set(
      cfg.name,
      cfg.policies.map(p => p.name)
    )
  }
  return tables
}

/** The tables with no policy on purpose: the kit's, then each composed unit's (a plugin's). */
function excludedTables(): string[] {
  return [
    ...RLS_EXCLUDED_TABLES,
    ...testHost.units.flatMap(
      u => (u as { readonly rlsExcludedTables?: readonly string[] }).rlsExcludedTables ?? []
    ),
  ]
}

const FIX =
  'every table with a tenant_id calls tenantIsolation() in its extraConfig (docs/RLS.md), then ' +
  'pnpm db:generate'

/** Registers the RLS coverage suite over the app's database. Call at a test file's top level. */
export function describeRlsCoverage(): void {
  const db = setupTestDatabase()
  const rows = async <T>(query: SQL): Promise<T[]> => resultRows<T>(await db.execute(query))

  describe('row-level security coverage', () => {
    it('declares every public table in the schema', async () => {
      const live = await rows<{ name: string }>(sql`
        SELECT table_name::text AS name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)
      expect(live.map(r => r.name).sort()).toEqual([...declared(testApp().schema).keys()].sort())
    })

    it('every table with a tenant_id column has RLS enabled and a policy', async () => {
      const tenantTables = await rows<{ name: string }>(sql`
        SELECT table_name::text AS name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'tenant_id'`)
      // A floor, not a count: 47 kit and example tables carried a tenant_id when it was set, and a
      // copy that removed the examples keeps well over 30. Fewer means the schema lost a slice.
      expect(tenantTables.length).toBeGreaterThan(30)
      const policies = await rows<{ tablename: string; policyname: string }>(sql`
        SELECT tablename::text, policyname::text FROM pg_policies WHERE schemaname = 'public'`)
      const rls = await rows<{ relname: string; relrowsecurity: boolean }>(sql`
        SELECT c.relname::text, c.relrowsecurity FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'`)
      for (const { name } of tenantTables) {
        expect(
          policies.some(p => p.tablename === name),
          `no policy on ${name}: ${FIX}`
        ).toBe(true)
        expect(
          rls.find(r => r.relname === name)?.relrowsecurity,
          `RLS not enabled on ${name}: ${FIX}`
        ).toBe(true)
      }
    })

    it('the live policy set equals the schema-declared set, and users/tenants are policied', async () => {
      const live = await rows<{ tablename: string; policyname: string; roles: string }>(sql`
        SELECT tablename::text, policyname::text, array_to_string(roles, ',') AS roles
        FROM pg_policies WHERE schemaname = 'public'`)
      const expected = [...declared(testApp().schema).values()].flat().sort()
      expect(live.map(p => p.policyname).sort()).toEqual(expected)
      expect(expected).toContain('users_tenant_isolation')
      expect(expected).toContain('tenants_tenant_isolation')
      for (const p of live) expect(p.roles, `${p.policyname} targets ${APP_ROLE}`).toBe(APP_ROLE)
    })

    it('policies use one shared predicate on the tenant GUC', async () => {
      const live = await rows<{ policyname: string; qual: string; with_check: string }>(sql`
        SELECT policyname::text, qual::text, with_check::text FROM pg_policies
        WHERE schemaname = 'public' AND policyname NOT LIKE '%\\_platform\\_read'
          AND policyname <> 'users_former_member_read'`)
      expect(live.length).toBeGreaterThan(0)
      for (const p of live) {
        expect(p.qual, p.policyname).toContain("current_setting('app.tenant_id'")
        expect(p.with_check, p.policyname).toContain("current_setting('app.tenant_id'")
        expect(p.qual).toBe(p.with_check)
      }
    })

    it('platform read policies are SELECT-only on a null tenant, paired with tenant isolation, on exactly the tables the composed units declare', async () => {
      const platform = await rows<{
        tablename: string
        policyname: string
        cmd: string
        qual: string
        with_check: string | null
      }>(sql`
        SELECT tablename::text, policyname::text, cmd::text, qual::text, with_check::text
        FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE '%\\_platform\\_read'`)
      // A platform-readable table is a design decision (readable by EVERY tenant), not a refactor:
      // its unit declares it (`platformReadTables`), and the live policies are exactly those.
      const declaredPlatform = testHost.units.flatMap(u => u.platformReadTables ?? [])
      expect(platform.map(p => p.tablename).sort()).toEqual([...declaredPlatform].sort())
      const isolation = await rows<{ tablename: string; cmd: string }>(sql`
        SELECT tablename::text, cmd::text FROM pg_policies
        WHERE schemaname = 'public' AND policyname LIKE '%\\_tenant\\_isolation'`)
      for (const p of platform) {
        expect(p.policyname).toBe(`${p.tablename}_platform_read`)
        expect(p.cmd, p.policyname).toBe('SELECT')
        expect(p.qual, p.policyname).toBe('(tenant_id IS NULL)')
        expect(p.with_check, p.policyname).toBeNull()
        expect(
          isolation.find(i => i.tablename === p.tablename)?.cmd,
          `${p.tablename} keeps its FOR ALL tenant isolation`
        ).toBe('ALL')
      }
    })

    it('the unpolicied tables are exactly the kit’s and the composed units’ exclusions', async () => {
      const excluded = excludedTables()
      const unpolicied = await rows<{ name: string }>(sql`
        SELECT t.table_name::text AS name FROM information_schema.tables t
        WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
          AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.table_name)`)
      expect(unpolicied.map(r => r.name).sort()).toEqual([...excluded].sort())
      // Excluded tables have no tenant_id: otherwise they would need a policy.
      const withTenant = await rows<{ name: string }>(sql`
        SELECT table_name::text AS name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'tenant_id'
          AND table_name::text = ANY(${textArray(excluded)})`)
      expect(withTenant).toEqual([])
    })

    it('the revoked infrastructure tables grant nothing to the app role', async () => {
      const grants = await rows<{ table_name: string; privilege_type: string }>(sql`
        SELECT table_name::text, privilege_type::text FROM information_schema.role_table_grants
        WHERE grantee = ${APP_ROLE} AND table_schema = 'public'
          AND table_name::text = ANY(${textArray(RLS_REVOKED_TABLES)})`)
      expect(grants).toEqual([])
      // ...while an ordinary tenant table is granted DML (the blanket grant ran).
      const tenantGrants = await rows<{ privilege_type: string }>(sql`
        SELECT privilege_type::text FROM information_schema.role_table_grants
        WHERE grantee = ${APP_ROLE} AND table_schema = 'public' AND table_name = 'tenant_users'`)
      expect(tenantGrants.map(g => g.privilege_type).sort()).toEqual([
        'DELETE',
        'INSERT',
        'SELECT',
        'UPDATE',
      ])
    })

    it('the app role cannot bypass RLS', async () => {
      const [role] = await rows<{ rolsuper: boolean; rolbypassrls: boolean }>(sql`
        SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ${APP_ROLE}`)
      expect(role).toBeDefined()
      expect(role?.rolsuper).toBe(false)
      expect(role?.rolbypassrls).toBe(false)
    })
  })
}
