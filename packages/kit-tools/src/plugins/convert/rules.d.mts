/**
 * Hand-written types for `plugin-convert.mjs` (no `allowJs`). Keep in step with its exports.
 */

type Manifest = Record<string, unknown> & { id?: string }

export {
  DEFAULT_SCOPE,
  pluginDocsRoot,
  pluginPackageDir,
  pluginPackageName,
  pluginSourceDirs,
  pluginTrees,
} from './places.mjs'

export const PLUGIN_SUBPATHS: readonly (readonly [subpath: string, file: string])[]
export function subpathOfPackageFile(file: string, present?: ReadonlySet<string> | null): string | null
export function pluginExports(packageFiles: readonly string[]): Record<string, string>

/** Where one file of a tree plugin goes. */
export type ConvertRole =
  | 'manifest'
  | 'skill'
  | 'guidance'
  | 'engine'
  | 'engine-test'
  | 'scaffold'
  | 'scaffold-test'
export interface Placement {
  role: ConvertRole
  /** The path it is written at (a scaffold file also stays at its app path); null for guidance. */
  to: string | null
  copy?: boolean
  /** A Node script from the web tree's `scripts/`, placed at the package's `scripts/`. */
  script?: boolean
}
export function placeFile(
  file: string,
  options: { id: string; manifest: Manifest; scaffold?: ((file: string) => boolean) | null }
): Placement | null
export function sortFiles(
  files: readonly string[],
  options: { id: string; manifest: Manifest }
): {
  placed: (Placement & { from: string })[]
  outside: string[]
  clashes: [to: string, from: string[]][]
}

export interface OwnEnd {
  role: ConvertRole
  to: string
  from: string
}
export function ownImport(options: {
  importer: OwnEnd
  target: OwnEnd
  specifier: string
  packageName: string
  subpaths: ReadonlySet<string>
}): { specifier: string; kind: string }

/** Every kind of item left for the author, with what to do about it. */
export const LEFT_KINDS: Readonly<Record<string, string>>
export const HOST_SHARED_LIBRARIES: readonly string[]
export function externalName(specifier: string): string
export function isPlatformModule(specifier: string, builtins?: readonly string[]): boolean

export interface DerivedDependencies {
  dependencies: Record<string, string>
  peerDependencies: Record<string, string>
  devDependencies: Record<string, string>
  /** The scaffold's libraries, by the host package that compiles them. */
  scaffold: Record<string, Record<string, string>>
  ambiguous: { library: string; reason: string; ranges?: string[] }[]
  /** Libraries the tree manifest declared and no file imports, kept as the package's. */
  declaredOnly: string[]
}
export function deriveDependencies(options: {
  uses: {
    engine: Map<string, Set<string>>
    tests: Map<string, Set<string>>
    scaffold: Map<string, Set<string>>
  }
  kitPackages: { engine: Set<string>; tests: Set<string> }
  ranges: Map<string, { range: string; from: string }[]>
  typescriptRange?: string | null
  /** The tree manifest's `dependencies`, by library: the host packages that declared it. */
  declared?: Map<string, Set<string>>
}): DerivedDependencies
/** The `dev` block with its paths moved into the package; what could not move is left. */
export function remapDevBlock(
  dev: unknown,
  options: {
    id: string
    byFrom: Map<string, { to?: string | null; role: string }>
    pkgDir: string
    file: string
  }
): { dev: unknown; left: { file: string; to: string; kind: string; line: number; specifier: string; detail: string }[] }
export function hostPackageOf(file: string): string | null

export function pluginPackageJson(options: {
  name: string
  version: string
  license?: string | null
  exports: Record<string, string>
  deps: DerivedDependencies
}): Record<string, unknown>
export function pluginTsconfig(options?: { jsx?: boolean }): Record<string, unknown>
export function pluginRegistrySource(options: {
  sharedExport: string | null
  hasSchema: boolean
  peers?: readonly { packageName: string; sharedExport: string | null; hasSchema: boolean }[]
}): string
export const REGISTRY_PACKAGES: readonly string[]

export const README_HEADINGS: readonly string[]
export function pluginReadme(options: {
  name: string
  label?: string | null
  kitPackages: readonly string[]
  folders: readonly string[]
  exports: Record<string, string>
  scaffold: readonly string[]
  guidance: readonly { file: string; text: string }[]
}): string

export const DROPPED_MANIFEST_KEYS: readonly string[]
export function packageManifest(
  manifest: Manifest,
  options: {
    packageName: string
    uses: Record<string, string[]>
    hashes: Record<string, string>
    hashesFrom: string | null
    scaffoldDeps: Record<string, Record<string, string>>
  }
): Manifest

export function packageBarrelSpecifier(
  kind: 'server' | 'ui' | 'schema' | 'worker' | 'shared' | 'cli',
  options: {
    id?: string
    manifest: Manifest
    packageName: string
    subpaths: ReadonlySet<string>
    barrelFile: string
  }
): string | null
export function repointBarrelLine(text: string, from: string, to: string): string
export function packageSurface(
  surface: Record<string, unknown>,
  options: {
    id: string
    packageName: string
    appPaths: readonly string[]
    registries: unknown
  }
): Record<string, unknown>
export function isDeclaredScaffold(manifest: Manifest, file: string): boolean
export const PLUGIN_JSON_FORMAT: 1
