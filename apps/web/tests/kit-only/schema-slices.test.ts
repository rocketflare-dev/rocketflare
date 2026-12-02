/**
 * The schema barrel, pinned across its split into one slice per kit package (`db/schema/pkg/*.ts`)
 * and the relation parts the shell spreads. The fixture was generated from the code BEFORE the
 * split: the names (and kinds) `db/schema` and the declared plugin entry `db/schema/kit` export, and
 * every relation drizzle builds from the barrel, with its target table and its columns. A difference
 * is a change to what the app, drizzle-kit or a plugin sees, never a refactor. Kit-only: it pins the
 * kit's exact makeup (the example plugin and domains included), and reads the package map. The
 * plugins kit.yml's CI job adds are left out: their exports and their tables' relations
 * (`./added-plugins.ts`).
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  createTableRelationsHelpers,
  extractTablesRelationalConfig,
  getTableName,
  type Relation,
  type Table,
} from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import { analyse, classifyFile, compileMap } from '../../../../scripts/lib/kit-boundaries.mjs'
import { createExportReader } from '../../../../scripts/lib/module-exports.mjs'
import { resolveSpecifier } from '../../../../scripts/lib/surface.mjs'
import { addedPluginSchemaFiles } from './added-plugins'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const SCHEMA_DIR = 'apps/web/src/db/schema'

interface Before {
  barrel: string[]
  kit: string[]
  relations: Record<string, Record<string, unknown>>
}

const before: Before = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/schema-barrel-before.json'), 'utf8')
)

const reader = createExportReader({ repoRoot: REPO_ROOT, resolve: resolveSpecifier })
const exportsOf = (file: string) => reader.exportsOf(file).map(e => `${e.name} ${e.kind}`)

/** What the added plugins' schemas export, as `<name> <kind>`, and their names alone. */
const added = new Set(addedPluginSchemaFiles().flatMap(exportsOf))
const addedNames = new Set([...added].map(e => e.split(' ')[0]))

interface TableColumn {
  name: string
  table: Table
}

/** A column as `<table>.<column>`, the way the fixture spells it. */
const columnName = (column: TableColumn) => `${getTableName(column.table)}.${column.name}`

/** Every relation drizzle derives from the barrel, keyed `<tsKey> <dbName>` like the fixture. */
function relationsNow(): Before['relations'] {
  const { tables } = extractTablesRelationalConfig(schema, createTableRelationsHelpers)
  const out: Before['relations'] = {}
  for (const key of Object.keys(tables).sort()) {
    const table = tables[key]
    if (!table || addedNames.has(key)) continue
    const relations: Record<string, unknown> = {}
    for (const name of Object.keys(table.relations).sort()) {
      const r = table.relations[name] as Relation & {
        isNullable?: boolean
        config?: { fields?: TableColumn[]; references?: TableColumn[] }
      }
      relations[name] = {
        kind: r.constructor.name,
        table: r.referencedTableName,
        relationName: r.relationName ?? null,
        isNullable: r.isNullable ?? null,
        fields: r.config?.fields?.map(columnName) ?? null,
        references: r.config?.references?.map(columnName) ?? null,
      }
    }
    out[`${key} ${table.dbName}`] = relations
  }
  return out
}

describe('the schema barrel across its split into package slices', () => {
  it('exports the same names, of the same kinds', () => {
    expect(exportsOf(`${SCHEMA_DIR}/index.ts`).filter(e => !added.has(e))).toEqual(before.barrel)
  })

  it('leaves the declared plugin entry `@/db/schema/kit` unchanged', () => {
    expect(exportsOf(`${SCHEMA_DIR}/kit.ts`)).toEqual(before.kit)
  })

  it('composes the same relations: every table, field, target and column', () => {
    expect(relationsNow()).toEqual(before.relations)
  })

  it('puts every kit table file in exactly one slice, the one its package owns', () => {
    const map = compileMap()
    const slices = ['core', 'ai', 'agents', 'mcp'] as const
    const sliceOf = new Map<string, string>()
    for (const slice of slices) {
      const source = readFileSync(path.join(REPO_ROOT, SCHEMA_DIR, `pkg/${slice}.ts`), 'utf8')
      // A slice re-exports each file whole: `export *`, or every name written out (kit-core's).
      for (const [, file] of source.matchAll(
        /^export (?:\*|\{[^}]*\}) from '\.\.\/([a-z_-]+)'$/gm
      )) {
        expect(sliceOf.has(file as string), `${file} is in two slices`).toBe(false)
        const own = reader.exportsOf(`${SCHEMA_DIR}/${file}.ts`).map(e => e.name)
        const sliced = new Set(reader.exportsOf(`${SCHEMA_DIR}/pkg/${slice}.ts`).map(e => e.name))
        expect(
          own.filter(n => !sliced.has(n)),
          `${file}: names the slice leaves out`
        ).toEqual([])
        sliceOf.set(file as string, slice)
        // The slice's package owns the file (the package map in scripts/lib/kit-packages.mjs).
        const owner = classifyFile(`${SCHEMA_DIR}/${file}.ts`, { map, domains: [] })
        expect('group' in owner ? owner.group : owner, file).toBe(`kit-${slice}`)
      }
    }
    // The barrel, the shell's relations and the plugin facade are not tables of any package.
    const tableFiles = readdirSync(path.join(REPO_ROOT, SCHEMA_DIR))
      .filter(f => f.endsWith('.ts') && !['index.ts', 'relations.ts', 'kit.ts'].includes(f))
      .map(f => f.replace(/\.ts$/, ''))
    expect([...sliceOf.keys()].sort()).toEqual(tableFiles.sort())
  })

  it('composes the kit relation parts in `relations.ts`, writing no kit field inline', () => {
    const source = readFileSync(path.join(REPO_ROOT, SCHEMA_DIR, 'relations.ts'), 'utf8')
    // Every field of a kit table's `relations()` call comes from a part (`pkg/*-relations.ts`).
    expect(source).not.toMatch(/helpers\.(many|one)\(/)
    const spreads = [...source.matchAll(/\.\.\.(\w+)\(helpers\)/g)].map(m => m[1])
    expect(spreads).toEqual([
      'coreUserRelations',
      'aiUserRelations',
      'agentsUserRelations',
      'coreTenantRelations',
      'aiTenantRelations',
      'agentsTenantRelations',
      'aiUsageOwnRelations',
      'agentsAiUsageRelations',
    ])
  })

  it('is imported by no kit package file: the app hands its schema in', () => {
    // A kit file takes its tables from its package's slice. The app's barrel also holds the app's
    // domains and its plugins, so only the shell imports it. The four files that open the database
    // the app runs take its schema from the app: the test kit's harness and its workflow context
    // from `tests/test-app.ts` (as `kit.database` does for the Worker), the seed and the agent
    // replay from their entries (`scripts/seed.ts`, `scripts/agent-replay.ts`), which are the app's.
    const importers = analyse(REPO_ROOT)
      .edges.filter(
        (e: { to: string; fromGroup?: string }) =>
          e.to === `${SCHEMA_DIR}/index.ts` && e.fromGroup?.startsWith('kit-')
      )
      .map((e: { from: string }) => e.from)
      .sort()
    expect(importers).toEqual([])
  })

  it('reaches no table file directly from the barrel: it composes the slices', () => {
    const source = readFileSync(path.join(REPO_ROOT, SCHEMA_DIR, 'index.ts'), 'utf8')
    const lines = [...source.matchAll(/^export \* from '([^']+)'$/gm)].map(m => m[1])
    expect(lines).toEqual([
      '../../app-schema',
      '../../plugins/schema',
      './pkg/agents',
      './pkg/ai',
      './pkg/core',
      './pkg/mcp',
      './relations',
    ])
  })
})
