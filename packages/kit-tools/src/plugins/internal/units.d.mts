/**
 * Hand-written types for `units.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/units-lib.test.ts` typechecks against this.
 */

export type UnitKind = 'plugin' | 'domain'

export interface TableDefinition {
  name: string
  exportName: string | null
  file: string
  line: number
}

export interface UnitProblem {
  file: string
  line: number | null
  problem: string
  fix: string
}

export interface Unit {
  kind: UnitKind
  id: string
  trees: string[]
  files: string[]
  /**
   * A plugin whose manifest declares `scaffold.assembly`: its assembly files and every file sorted
   * engine or scaffold. Absent or `null` otherwise (a domain, a plugin of the older shape).
   */
  assembly?: { files: Set<string>; classOf: Map<string, 'engine' | 'scaffold'> } | null
  dependsOn: string[]
  tablePrefix: string
  tables: string[] | null
  definedTables: TableDefinition[]
  example: boolean
  problems: UnitProblem[]
}

export interface UnitFinding {
  severity: 'fail' | 'warn'
  unit: string
  kind: string
  file: string
  line: number | null
  /** The other units in a collision (a table two units define), when there are any. */
  others?: string[]
  /** The table a table finding is about. */
  table?: string
  problem: string
  fix: string
}

export interface DomainDefinitionRead {
  found: boolean
  dependsOn: string[]
  tablePrefix: string | null
  tables: string[] | null
  publicSites: { hostsVar: string | null } | null
  problems: Array<{ property: string; line: number; problem: string }>
}

export const RESERVED_UNIT_IDS: readonly string[]
export const UNIT_ID_RE: RegExp
export const APP_LISTS: Readonly<{ web: string; ui: string; schema: string; shared: string; cli: string }>
export const DOMAIN_ROOTS: readonly string[]
export const KIT_ROOT_NAMES: readonly string[]

export function sourceFilesUnder(repoRoot: string, dir: string): string[]
export function appDomainIds(repoRoot: string, listFile?: string): string[]
export function pluginIds(repoRoot: string): string[]
export function readDomainDefinition(source: string, file?: string): DomainDefinitionRead
/** The domains that declare `publicSites`; `hostsVar` null when it is no literal there. */
export function domainPublicSites(
  repoRoot: string
): Array<{ id: string; entry: string; hostsVar: string | null }>
export function tableDefinitions(repoRoot: string, files: readonly string[]): TableDefinition[]
export function unitTrees(kind: UnitKind, id: string): string[]
export function unitOfPath<U extends Pick<Unit, 'trees'>>(repoPath: string, units: readonly U[]): U | null
export function defaultTablePrefix(id: string): string
export function inNamespace(unit: Pick<Unit, 'tables' | 'tablePrefix'>, table: string): boolean
export function exampleIdsOf(manifest: unknown): Set<string>
export function readUnits(repoRoot: string, options?: { manifest?: unknown }): Unit[]
export function unitIdProblem(id: string, kind?: UnitKind): string | null
export function identityFindings(repoRoot: string, units: readonly Unit[]): UnitFinding[]
export function dependencyCycles(domains: ReadonlyArray<Pick<Unit, 'id' | 'dependsOn'>>): string[][]
/** The kit's own tables: every `pgTable` call in a kit package's non-test source. */
export function kitTableDefinitions(repoRoot: string): TableDefinition[]
export function tableFindings(
  units: readonly Unit[],
  options?: { kitTables?: readonly TableDefinition[] }
): UnitFinding[]
export function isDomainPublicEntry(target: string, id: string): boolean
export function isDomainUiDoor(target: string, id: string): boolean
export function isDomainBlocksEntry(target: string, id: string): boolean
export function appOwnedPartOf(file: string): 'app' | 'support' | null
export function mayImportDomain(file: string, target: string, id: string): boolean
export function domainIdOfPath(target: string): string | null
export function appFolderFix(id: string): string
export function browserImportFindings(repoRoot: string, units: readonly Unit[]): UnitFinding[]
export function isPluginPublishedEntry(target: string, id: string): boolean
export function importFindings(
  repoRoot: string,
  units: readonly Unit[],
  options?: { coreFiles?: readonly string[] | null }
): UnitFinding[]
export function sectionFindings(repoRoot: string, units: readonly Unit[]): UnitFinding[]
export function publicDoorOf(repoRoot: string, unit: Pick<Unit, 'kind' | 'id'>): string | null
export function unwrappedPublicExports(
  repoRoot: string,
  file: string,
  options?: { objects?: boolean }
): Array<{ name: string; line: number; what: 'function' | 'object of functions' | 'export *' }>
export function publicDoorExports(
  repoRoot: string,
  file: string,
  options?: { objects?: boolean }
): Array<{
  name: string
  line: number
  what: 'function' | 'object of functions' | 'export *' | 'public'
}>
export interface UnitPublicFunctions {
  unit: string
  kind: Unit['kind']
  file: string
  functions: Array<{ name: string; callers: string[] }>
}
export function publicFunctions(repoRoot: string, units: readonly Unit[]): UnitPublicFunctions[]
export const UNIT_DOORS_FILE: string
export function publicFunctionsJson(
  repoRoot: string,
  options?: { manifest?: unknown; units?: readonly Unit[] | null }
): string
export function publicDoorFindings(repoRoot: string, units: readonly Unit[]): UnitFinding[]
/** Each declared `outsideMounts` entry, as a `warn` (`outside-mount`) naming path and reason. */
export function outsideMountFindings(repoRoot: string, units: readonly Unit[]): UnitFinding[]
export function coreSourceFiles(repoRoot: string, units: readonly Unit[]): string[]
/** A resolved module path inside a kit package's `internal/`. */
export function isKitInternalPath(target: string): boolean
/** The app's own folders read for kit-internal imports beside the units' files. */
export const APP_CODE_DIRS: readonly string[]
/** One `warn` per import of a kit-internal module from the app's code, a domain or a plugin. */
export function kitInternalFindings(repoRoot: string, units: readonly Unit[]): UnitFinding[]
export function unitFindings(
  repoRoot: string,
  options?: { manifest?: unknown; units?: readonly Unit[] | null }
): UnitFinding[]
export function incomingPluginFindings(
  repoRoot: string,
  manifest: unknown,
  options?: { kitManifest?: unknown }
): UnitFinding[]
