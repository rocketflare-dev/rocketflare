/**
 * The unscoped-query scanner's rules (`src/checks/unscoped.ts`) over a fixture tree: it reaches a
 * query that moved into a workspace package, and passes a scoped one. The scan over a checkout is a
 * kit check, `packages/kit-testkit/checks/config/unscoped-allowlist.test.ts`.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sourceFiles } from '@rocketflare/kit-testkit/fixtures/source-files'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { afterAll, describe, expect, it } from 'vitest'
import { tenantTableNames, unitAllowlists, unscopedQueries } from '../../src/checks/unscoped'

describe('the scan reaches a query that moved into a workspace package', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'unscoped-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const write = (rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }

  it('finds an unscoped query in packages/kit-*/src and passes a scoped one', () => {
    execFileSync('git', ['init', '-q'], { cwd: root })
    write(
      'apps/web/src/scoped.ts',
      'export const f = (db: any, tenantId: string) => db.select().from(activityEvents).where(tenantId)\n'
    )
    write(
      'packages/kit-core/src/activity.ts',
      'export const all = (db: any) => db.select().from(activityEvents)\n'
    )
    write(
      'packages/plugin-orders/src/rows.ts',
      'export const rows = (db: any, tenantId: string) => db.query.activityEvents.findMany(tenantId)\n'
    )
    const web = path.join(root, 'apps/web')
    const findings = unscopedQueries(new Set(['activityEvents']), sourceFiles(web), web)
    expect(findings).toEqual([
      { file: '../../packages/kit-core/src/activity.ts', table: 'activityEvents', line: 1 },
    ])
  })
})

describe('the tenant tables', () => {
  it('are the tables of a schema with a tenant_id column, by export name', () => {
    const schema = {
      orders: pgTable('orders', { id: text('id'), tenantId: text('tenant_id') }),
      users: pgTable('users', { id: text('id'), age: integer('age') }),
      notATable: 1,
    }
    expect([...tenantTableNames(schema)]).toEqual(['orders'])
  })
})

describe("the units' own exceptions", () => {
  it("count an app domain's entry exactly as a plugin's (#311)", () => {
    const units = [
      { id: 'kit:core', kind: 'kit' },
      {
        id: 'orders',
        kind: 'plugin',
        unscopedAllowlist: { '../../packages/plugin-orders/src/sweep.ts': 'the nightly sweep' },
      },
      {
        id: 'staff',
        kind: 'domain',
        unscopedAllowlist: { 'src/staff/server/directory.ts': 'platform staff list every org' },
      },
    ]
    expect(unitAllowlists(units)).toEqual({
      '../../packages/plugin-orders/src/sweep.ts': 'the nightly sweep',
      'src/staff/server/directory.ts': 'platform staff list every org',
    })
  })
})
