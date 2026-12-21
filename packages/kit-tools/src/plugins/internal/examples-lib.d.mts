/** Hand-written types for `examples-lib.mjs` (the workspace has no `allowJs`). */

/** One edit to a file an example does not own: exactly one of the six kinds. */
export type ExampleEdit = { file: string } & (
  | { lines: string[] }
  | { from: string; to: string }
  | { statements: string[] }
  | { specifiers: string[] }
  | { entries: string[]; in: string }
  | { routes: string[] }
)

/** A surface's `remove` recipe in `.rocketflare.json`. */
export interface RemoveRecipe {
  keep?: string
  edits?: ExampleEdit[]
  run?: string[]
  steps?: string[]
  /** A feature's tables, which a kit package defines: dropped by the migration step. */
  tables?: string[]
  /** The feature flag keys it registers: their rows are deleted by a migration `--apply` writes. */
  flags?: string[]
}

export interface ExampleSurface {
  id: string
  kind: string
  label?: string
  anchor: string
  paths?: string[]
  registries?: string[]
  requires?: { surfaces?: string[] }
  remove?: RemoveRecipe
}

export interface ExampleRow {
  id: string
  kind: string
  label: string
  state: 'present' | 'removed' | 'keep'
  needs: string[]
  neededBy: string[]
  keep: string | null
  recipe: boolean
}

export interface EditResult {
  surface: string
  edit: ExampleEdit
  found: string[]
}

export interface PlannedWrite {
  file: string
  gone: boolean
  before: string | null
  after: string | null
  results: EditResult[]
}

export interface RemovalPlan {
  ids: string[]
  /** The optional features among `ids`. */
  features: string[]
  plugins: string[]
  absent: string[]
  kept: { id: string; reason: string }[]
  refused: string[]
  deletes: string[]
  writes: PlannedWrite[]
  tables: string[]
  /** The feature flags the removed surfaces registered (`remove.flags`), sorted. */
  flags: string[]
  run: string[]
  steps: string[]
}

export const EDIT_KINDS: readonly string[]
export const MIGRATION_NAME: string
export function migrationName(plan: Pick<RemovalPlan, 'features'>): string
export const MIGRATIONS_DIR: string
export function flagMigrationName(plan: Pick<RemovalPlan, 'features'>): string
/** The SQL that deletes these flags' overrides and platform rows. Throws on a malformed key. */
export function flagCleanupSql(flags: readonly string[]): string
/**
 * Write the plan's flag cleanup as the next migration (SQL, journal entry, copied snapshot), as
 * `drizzle-kit generate --custom` would. The file written (repo-relative), or null when there is
 * nothing to write or it is already there.
 */
export function writeFlagMigration(
  root: string,
  plan: Pick<RemovalPlan, 'features' | 'flags'>,
  options?: { now?: number; uuid?: () => string }
): string | null
export function exampleSurfaces(manifest: unknown): ExampleSurface[]
export function removableSurfaces(manifest: unknown): ExampleSurface[]
export function requiredBy(surface: unknown): string[]
export function recipeProblems(surface: unknown): string[]
export function editProblems(edit: unknown, at?: string): string[]
export function namesOf(manifest: unknown): object | null
/** `names` is `deriveNames`' result (`rename-lib.mjs`), or null in the kit. */
export function translateEdit<E extends object>(edit: E, names: object | null): E
export function applyEdit(
  file: string,
  text: string,
  edit: ExampleEdit | Record<string, unknown>
): { text: string; found: string[] }
export function dropOrphanImports(file: string, before: string, after: string): string
export function keepModule(file: string, text: string): string
export function filesMatching(root: string, globs: readonly string[]): string[]
export function listExamples(root: string, manifest: unknown): ExampleRow[]
export function renderList(rows: readonly ExampleRow[]): string
export function planRemoval(
  root: string,
  manifest: unknown,
  request: { ids?: readonly string[]; all?: boolean }
): RemovalPlan
export function describeEdit(edit: ExampleEdit): string
export function renderPlan(
  root: string,
  plan: RemovalPlan,
  options?: { applied?: boolean; verbose?: boolean }
): string
export function writePlan(root: string, plan: RemovalPlan): string[]
