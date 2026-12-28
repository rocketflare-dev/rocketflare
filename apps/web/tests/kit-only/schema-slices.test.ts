/**
 * The schema barrel, pinned across its split into one slice per kit package (`db/schema/pkg/*.ts`)
 * and the relation parts the shell spreads. The fixture was generated from the code BEFORE the
 * split: the names (and kinds) `db/schema` and the declared plugin entry `db/schema/kit` export, and
 * every relation drizzle builds from the barrel, with its target table and its columns. A difference
 * is a change to what the app, drizzle-kit or a plugin sees, never a refactor. Kit-only: it pins the
 * kit's exact makeup (the example plugin included), and reads the package map. The
 * plugins kit.yml's CI job adds are left out: their exports and their tables' relations
 * (`./added-plugins.ts`).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { resolveSpecifier } from '@rocketflare/kit-tools/plugins/internal/surface'
import {
  importTarget,
  kitFile,
  kitFiles,
  kitKeyOf,
} from '@rocketflare/kit-tools/repository/kit-files'
import {
  createTableRelationsHelpers,
  extractTablesRelationalConfig,
  getTableName,
  type Relation,
  type Table,
} from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import { createExportReader } from '../../../../packages/kit-tools/src/repository/module-exports.mjs'
import { analyse, classifyFile, compileMap } from '../../../../scripts/lib/kit-boundaries.mjs'
import { addedPluginSchemaFiles, withoutMovedExamples } from './added-plugins'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
/** The app's barrel and relations (shell), and the kit's files by package and subpath. */
const SCHEMA_DIR = 'apps/web/src/db/schema'
const BARREL = `${SCHEMA_DIR}/index.ts`
const RELATIONS = `${SCHEMA_DIR}/relations.ts`
const KIT_FACADE = kitFile('kit-sdk/schema-symbols')
/**
 * The slices the barrel composes. kit-ai's is one per unit (the base's tables, chat's, knowledge's),
 * so an app that leaves a unit out drops its line; `kit-ai/schema` re-exports all three.
 */
const SLICES = {
  core: kitFile('kit-core/schema'),
  aiChat: kitFile('kit-ai/chat/schema'),
  aiKnowledge: kitFile('kit-ai/knowledge/schema'),
  aiModels: kitFile('kit-ai/models/schema'),
  agents: kitFile('kit-agents/schema'),
  integrations: kitFile('kit-integrations/schema'),
  mcp: kitFile('kit-mcp/schema'),
} as const
/** The package that owns each slice. */
const SLICE_PACKAGE: Record<keyof typeof SLICES, string> = {
  core: 'kit-core',
  aiChat: 'kit-ai',
  aiKnowledge: 'kit-ai',
  aiModels: 'kit-ai',
  agents: 'kit-agents',
  integrations: 'kit-integrations',
  mcp: 'kit-mcp',
}
/**
 * Every kit table file: each package's `tables/` folders (an area's, and its `internal/`'s), and
 * kit-core's column helpers and row-level security builder, which its slice re-exports, and
 * kit-agents' SQL supplements, which its slice re-exports for the migrator.
 */
const tableFiles = () =>
  [
    ...kitFiles(['kit-core', 'kit-ai', 'kit-agents', 'kit-integrations', 'kit-mcp'], {
      match: /\.ts$/,
    }).filter(f => /(^|\/)tables\//.test(kitKeyOf(f) ?? '')),
    kitFile('kit-core/db/internal/columns'),
    kitFile('kit-core/db/internal/rls'),
    kitFile('kit-agents/supplements'),
  ].sort()

interface Before {
  barrel: string[]
  kit: string[]
  relations: Record<string, Record<string, unknown>>
}

/**
 * Names the barrel gained after the split, on purpose: kit-agents' SQL supplements, which the
 * migrator reads from the composed schema, kit-core's email outbox (#389) and departures, and the
 * type of a `files` row's scope (a kit scope or a unit target's id).
 */
const ADDED_SINCE = new Set([
  'chatRuns const',
  'AGENTS_SQL_SUPPLEMENTS const',
  'AI_USAGE_AGENT_RUN_FK const',
  'DEPARTURE_KINDS const',
  'DepartureKind type',
  'FactDecision interface',
  'emailOutbox const',
  'formerMemberReadable function',
  'integrationActAsConsents const',
  'integrationConnections const',
  'integrationDailyCounters const',
  'integrationNotices const',
  'integrationCredentials const',
  'integrationInstallations const',
  'integrationMcpServers const',
  'integrationMcpToolExposures const',
  'integrationMcpConnectionToolChoices const',
  'integrationOrgSettings const',
  'integrationRefreshClaims const',
  'integrationInbox const',
  'integrationWebhookEndpoints const',
  'integrationOutboundState const',
  'integrationDeliveries const',
  'nativeSignInCodes const',
  'IntegrationOutboundStateRow type',
  'IntegrationDeliveryRow type',
  'IntegrationInboxRow type',
  'IntegrationWebhookEndpointRow type',
  'EmailOutboxRow type',
  'emailOutboxStatusEnum const',
  'NewEmailOutboxRow type',
  'NewTenantDeparture type',
  'StoredFileScope type',
  'TenantDeparture type',
  'tenantDepartures const',
  'tenantDeparturesRelations const',
  'tenantDepartureKeys const',
  'tenantErasedDepartures const',
])

/**
 * Names the declared plugin entry gained after the split, on purpose: the kit tables a unit's own
 * table holds a foreign key to (a stored document, the run that read it, the knowledge-base
 * document a row was ingested as, the connection a plugin's rows belong to).
 */
const KIT_ADDED_SINCE = new Set([
  'agentRuns const',
  'documents const',
  'files const',
  'integrationConnections const',
  'integrationInstallations const',
])

/** Tables the barrel gained after the split, by their export name: chat's replies under way, kit-core's outbox and departures. */
const TABLES_ADDED_SINCE = new Set([
  'chatRuns',
  'emailOutbox',
  'integrationActAsConsents',
  'integrationConnections',
  'integrationDailyCounters',
  'integrationNotices',
  'integrationCredentials',
  'integrationInstallations',
  'integrationMcpServers',
  'integrationMcpToolExposures',
  'integrationMcpConnectionToolChoices',
  'integrationOrgSettings',
  'integrationRefreshClaims',
  'integrationInbox',
  'integrationWebhookEndpoints',
  'integrationOutboundState',
  'integrationDeliveries',
  'nativeSignInCodes',
  'tenantDepartures',
  'tenantDepartureKeys',
  'tenantErasedDepartures',
])

/** The record, less the example domains the kit's app no longer composes (`./added-plugins.ts`). */
const before: Before = withoutMovedExamples(
  JSON.parse(
    readFileSync(path.join(import.meta.dirname, 'fixtures/schema-barrel-before.json'), 'utf8')
  )
)
// The example domains' row types, which carry no example prefix.
before.barrel = before.barrel.filter(e => e !== 'LeadRow type' && e !== 'LeaveRequestRow type')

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
    if (!table || addedNames.has(key) || TABLES_ADDED_SINCE.has(key)) continue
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
    expect(exportsOf(BARREL).filter(e => !added.has(e) && !ADDED_SINCE.has(e))).toEqual(
      before.barrel
    )
  })

  it('leaves the declared plugin entry `@/db/schema/kit` unchanged', () => {
    expect(exportsOf(KIT_FACADE).filter(e => !KIT_ADDED_SINCE.has(e))).toEqual(before.kit)
  })

  it('composes the same relations: every table, field, target and column', () => {
    expect(relationsNow()).toEqual(before.relations)
  })

  it('puts every kit table file in exactly one slice, the one its package owns', () => {
    const map = compileMap({ repoRoot: REPO_ROOT })
    const sliceOf = new Map<string, string>()
    for (const [slice, sliceFile] of Object.entries(SLICES)) {
      const source = readFileSync(path.join(REPO_ROOT, sliceFile), 'utf8')
      // A slice re-exports each file whole: `export *`, or every name written out (kit-core's).
      for (const [, specifier] of source.matchAll(/^export (?:\*|\{[^}]*\}) from '([^']+)'$/gm)) {
        const file = importTarget(sliceFile, specifier as string) as string
        expect(file, `${sliceFile}: ${specifier} names a file`).toBeTruthy()
        expect(sliceOf.has(file), `${file} is in two slices`).toBe(false)
        const own = reader.exportsOf(file).map(e => e.name)
        const sliced = new Set(reader.exportsOf(sliceFile).map(e => e.name))
        expect(
          own.filter(n => !sliced.has(n)),
          `${file}: names the slice leaves out`
        ).toEqual([])
        sliceOf.set(file, slice)
        // The slice's package owns the file (the package map in scripts/lib/kit-packages.mjs).
        const owner = classifyFile(file, { map, domains: [] })
        expect('group' in owner ? owner.group : owner, file).toBe(
          SLICE_PACKAGE[slice as keyof typeof SLICES]
        )
      }
    }
    // A floor: 50 files (48 table files and the two helpers) when it was set. A folder that
    // stopped matching would leave both sides empty and equal.
    expect(tableFiles().length).toBeGreaterThan(40)
    expect([...sliceOf.keys()].sort()).toEqual(tableFiles())
  })

  it('composes the kit relation parts in `relations.ts`, writing no kit field inline', () => {
    const source = readFileSync(path.join(REPO_ROOT, RELATIONS), 'utf8')
    // Every field of a kit table's `relations()` call comes from a part (`pkg/*-relations.ts`).
    expect(source).not.toMatch(/helpers\.(many|one)\(/)
    const spreads = [...source.matchAll(/\.\.\.(\w+)\(helpers\)/g)].map(m => m[1])
    // kit-ai's parts are one per unit, so an app that leaves a unit out drops its spreads.
    expect(spreads).toEqual([
      'coreUserRelations',
      'chatUserRelations',
      'knowledgeUserRelations',
      'agentsUserRelations',
      'coreTenantRelations',
      'aiBaseTenantRelations',
      'chatTenantRelations',
      'knowledgeTenantRelations',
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
          e.to === BARREL && e.fromGroup?.startsWith('kit-')
      )
      .map((e: { from: string }) => e.from)
      .sort()
    expect(importers).toEqual([])
  })

  it('reaches no table file directly from the barrel: it composes the slices', () => {
    const source = readFileSync(path.join(REPO_ROOT, BARREL), 'utf8')
    const lines = [...source.matchAll(/^export \* from '([^']+)'$/gm)].map(m => m[1] as string)
    // What each line names, wherever the slices are: by a relative path in place, by package name
    // once they move, which Biome sorts before the relative lines.
    expect(lines.map(spec => importTarget(BARREL, spec))).toEqual([
      SLICES.agents,
      SLICES.aiChat,
      SLICES.aiKnowledge,
      SLICES.aiModels,
      SLICES.core,
      SLICES.integrations,
      SLICES.mcp,
      'apps/web/src/app-schema.ts',
      'apps/web/src/plugins/schema.ts',
      RELATIONS,
    ])
  })
})
