/**
 * Hand-written types for `plugin-sort.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `packages/kit-tools/tests/config/plugin-check-sort.test.ts` typechecks against this.
 */

export type SortKind =
  | 'unsorted'
  | 'manifest-key'
  | 'scaffold-outside-paths'
  | 'scaffold-unmatched'
  | 'mount'
  | 'assembly'
  | 'no-assembly'
  | 'engine-imports-scaffold'
  | 'scaffold-imports-engine'
  | 'test-sort'
  | 'entry'

export const SORT_KINDS: readonly SortKind[]
export const SCAFFOLD_KEYS: readonly string[]
export const MOUNT_KEYS: readonly string[]
export const ASSEMBLY_KEYS: readonly string[]
export const ENTRY_KEYS: readonly string[]

export function isTestFile(file: string): boolean
export function isUiTest(file: string): boolean
/** A file under the tests tree that defines no test (not `*.test.*`, no `describe` / `it` call). */
export function isTestSupport(file: string, text: string): boolean

/** The paths a test file requests (hands to a call that is not an assertion), with their lines. */
export function requestedPaths(text: string, file?: string): { path: string; line: number }[]
export function underMount(path: string, prefix: string): boolean
export function mountTable(
  pluginId: string,
  manifest: unknown,
  sources: { file: string; text: string }[],
  context: {
    fileSet: Set<string>
    byModule: Map<string, string>
    sortClass: Map<string, 'engine' | 'scaffold'>
  }
): { prefix: string; sort: 'engine' | 'scaffold'; router: string | null }[]
export function isSorted(manifest: unknown): boolean

export interface SortManifestProblem {
  field: string
  problem: string
  fix: string
}
export function sortManifestProblems(manifest: Record<string, unknown>): SortManifestProblem[]

export function classify(
  manifest: Record<string, unknown>,
  files: string[]
): Map<string, 'engine' | 'scaffold'>

/** The declared assembly as `[key, file]`: `server`, `ui`, `cli`. Empty for the older shape. */
export function assemblyOf(manifest: unknown): [string, string][]
export function assemblyFiles(manifest: unknown): string[]
/** Whether a plugin declares an assembly, so its engine may import no scaffold file. */
export function hasAssembly(manifest: unknown): boolean

export interface SortProblem {
  kind: SortKind
  file: string
  line: number | null
  problem: string
  fix: string
}

export function sortProblems(
  pluginId: string,
  manifest: unknown,
  sources: { file: string; text: string }[],
  options?: { anchor?: string | null }
): SortProblem[]

export function scaffoldHashes(
  manifest: unknown,
  files: string[],
  read: (file: string) => string | Uint8Array
): Record<string, string> | null

export function withScaffoldHashes<T>(manifest: T, hashes: Record<string, string> | null): T
