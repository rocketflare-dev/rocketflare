// @vitest-isolate
// Imports the fixture app's assembly beside the app the project shares: its own module registry.
/**
 * The test kit's fixture app (`kit-app/`), the app every kit package's tests run over:
 * it composes the kit's units and no app's (no domain, no plugin), and its migrations
 * (`packages/kit-testkit/migrations/`) create exactly the tables its schema barrel declares, so the
 * package tests' database (`<test db>_kit`) is the schema they import.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { getTableName } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

const TESTKIT = path.resolve(__dirname, '../..')
const MIGRATIONS = path.join(TESTKIT, 'migrations')

describe('the fixture app', () => {
  it('composes the kit’s units, in kit order, and nothing of an app’s', async () => {
    const { kit } = await import('../../kit-app/web/src/kit')
    expect(kit.units.map(u => u.id)).toEqual(Object.values(KIT_UNIT_IDS))
    expect(kit.units.every(u => u.kind === 'kit')).toBe(true)
    // The contracts it hands the kit open no unit of an app's: the kit's example agents only.
    expect(kit.contracts.units.map(u => u.id)).toEqual(['app'])
  })

  it('its migrations create exactly the tables its schema barrel declares', async () => {
    const schema = await import('../../kit-app/web/src/db/schema/index')
    const declared = (Object.values(schema) as unknown[])
      .filter((v): v is PgTable => v instanceof PgTable)
      .map(t => getTableName(t))
      .sort()
    const snapshots = readdirSync(path.join(MIGRATIONS, 'meta'))
      .filter(f => f.endsWith('_snapshot.json'))
      .sort()
    const latest = JSON.parse(
      readFileSync(path.join(MIGRATIONS, 'meta', snapshots.at(-1) as string), 'utf8')
    ) as { tables: Record<string, { name: string }> }
    const migrated = Object.values(latest.tables)
      .map(t => t.name)
      .sort()
    expect(declared.length).toBeGreaterThan(0)
    expect(migrated).toEqual(declared)
  })
})
