export interface WorkspacePackage {
  kind: 'kit' | 'plugin'
  name: string
  id: string
  dir: string
  packageName: string
}
export const APP_SOURCE: string
export const PACKAGES_DIR: string
export const PACKAGE_KINDS: Readonly<{ kit: string; plugin: string }>
/** The plugin package subpaths that are Node programs (`build`, `cli`). */
export const PLUGIN_NODE_SUBPATHS: readonly string[]
export const PACKAGE_SCOPE: string
export const PACKAGE_GLOBS: readonly string[]
export const CONTRACT_PACKAGES: readonly string[]
export const UI_PACKAGES: readonly string[]
/** The libraries the app and its UI packages share, which must be one installed copy. */
export const UI_SHARED_LIBRARIES: readonly string[]
/** The real folder `name` is installed in as seen from `fromDir`, or null. */
export function installedCopy(fromDir: string, name: string): string | null
/** Why a shared library would load twice: one line per problem, `[]` when each has one copy. */
export function singleCopyProblems(
  repoRoot: string,
  options?: { libraries?: readonly string[]; appDir?: string }
): string[]
export const APP_ALIASES: readonly string[]
export function packageOfPath(rel: unknown): WorkspacePackage | null
export function listPackages(
  repoRoot: string,
  options?: { kinds?: Array<'kit' | 'plugin'> }
): WorkspacePackage[]
export function sourceRoots(
  repoRoot: string,
  options?: { kinds?: Array<'kit' | 'plugin'> }
): string[]
export function packageSpecifierTarget(specifier: unknown): string | null
export function isAppAlias(specifier: unknown): boolean
export function isPackageTest(rel: string): boolean
export function packageImportProblem(importer: string, specifier: unknown): string | null
export function importSpecifiers(
  code: string,
  fileName?: string
): Array<{ specifier: string; line: number }>
export function packageTypecheckProblems(repoRoot: string, pkg: WorkspacePackage): string[]
export function allPackageTypecheckProblems(repoRoot: string): string[]
export function packageBoundaryPlugin(repoRoot: string): {
  name: string
  enforce: 'pre'
  transform(code: string, id: string): null
}
