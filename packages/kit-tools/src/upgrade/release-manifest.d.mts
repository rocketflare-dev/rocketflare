/**
 * Hand-written types for `release-manifest.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `packages/kit-tools/tests/config/release-manifest.test.ts` typechecks against
 * this.
 */

export const FORMAT: number
export const HASH_ALGORITHM: 'sha256'
export const PACKAGES_DIR: string
export const SEALED_PACKAGE_RE: RegExp
export const RELEASE_MANIFEST: string
/** `release.json`: a plugin package's own manifest, at its root. */
export const PLUGIN_RELEASE_FILE: string
/** `scaffold`: inside a plugin package, the files laid into the app at their path below it. */
export const PLUGIN_SCAFFOLD_DIR: string
export const LOCK_FILE: string
export const KIT_MANIFEST: string
export const PATCHES_DIR: string
export const WALK_SKIP: readonly string[]
export const GENERATED_FILES: readonly string[]
export const SCAFFOLD_EXCLUDED: { readonly files: readonly string[]; readonly prefixes: readonly string[] }
export function isScaffoldPath(rel: string): boolean

/** `{ [path]: sha256 }`, keys in byte order. */
export type FileHashes = Record<string, string>

export interface ReleasePackage {
  name: string
  version: string
  /** sha256 of the package's `<hash>  <path>\n` listing in byte order. */
  digest: string
  /** What the package runs on in any app: its dependencies, optional and peer ones, name → resolved version (`pnpm-lock.yaml`). */
  dependencies: Record<string, string>
  /** The rest of what its importer resolves: test runner, compiler, types. */
  devDependencies: Record<string, string>
  files: FileHashes
  [key: string]: unknown
}

export interface ReleaseManifest {
  $purpose?: string
  format: number
  hash: 'sha256'
  kit: { name: string | null; version: string | null; [key: string]: unknown }
  packages: Record<string, ReleasePackage>
  [key: string]: unknown
}

export interface LockPackage {
  shipped: string
  patched?: string
  [key: string]: unknown
}

/** One installed plugin's row in the lock, keyed by its id (`orders`). */
export interface LockPlugin {
  version: string
  source: { repo: string | null; commit: string | null; [key: string]: unknown }
  /** sha256 of `packages/plugin-<id>/release.json`'s bytes. */
  manifest: string
  /** The package's digest as shipped. */
  shipped: string
  /** The package's digest as patched, once a patch is saved. */
  patched?: string
  /** The scaffold files as born: app path → sha256. */
  scaffold: FileHashes
  [key: string]: unknown
}

/** A plugin release's manifest: the kit manifest's format, `plugin` in place of `kit`. */
export interface PluginReleaseManifest {
  $purpose?: string
  format: number
  hash: 'sha256'
  plugin: { id: string; name: string; version: string; [key: string]: unknown }
  /** Exactly one package, `plugin-<id>`. */
  packages: Record<string, ReleasePackage>
  /** App path → sha256 of the package's `scaffold/<app path>`. */
  scaffold: FileHashes
  [key: string]: unknown
}

export interface Lock {
  $purpose?: string
  format: number
  hash: 'sha256'
  kit: { version: string | null; [key: string]: unknown }
  /** sha256 of `packages/kit-tools/release.json`'s bytes. */
  manifest: string
  packages: Record<string, LockPackage>
  /** Installed plugins, by id: absent until one is installed. A kit upgrade carries it as it is. */
  plugins?: Record<string, LockPlugin>
  scaffold: FileHashes
  /** Package files the app holds against a release (a conflicted merge), with that release. */
  held?: Record<string, HeldRecord>
  [key: string]: unknown
}

/** One held package file: the release it was last merged from, and why the app keeps its own. */
export interface HeldRecord {
  base: string
  reason: string
}
export function sortedHeld(held: Record<string, HeldRecord>): Record<string, HeldRecord>

export type RecordError = { error: 'missing' | 'unreadable' | 'format'; message: string }

export interface Listing {
  lister: 'git' | 'walk'
  packages: Record<string, string[]>
}

export function hashBytes(bytes: Uint8Array): string
export function hashPath(abs: string): string | null
export function byteOrder(a: string, b: string): number
export function sortedHashes(hashes: FileHashes): FileHashes
export function packageDigest(files: FileHashes): string
export function sealedPackageOf(rel: string): { id: string; file: string } | null
export function packageKindOf(id: string): 'kit' | 'plugin' | null
export function pluginIdOf(id: string): string | null
export function pluginPackageId(pluginId: string): string
export function ownManifestOf(id: string): string | null
export function isGitCheckout(root: string): boolean
export function sealedPackageFolders(root: string): string[]
export function listSealedFiles(root: string, options?: { lister?: 'git' | 'walk'; ignored?: boolean }): Listing
export function hashSealedFiles(root: string, listing: Listing): Record<string, FileHashes>
export interface LockfileEntry {
  version: string
  section: 'dependencies' | 'devDependencies' | 'optionalDependencies'
}
export function lockfileEntries(root: string): Record<string, Record<string, LockfileEntry>> | null
export function lockfileImporters(root: string): Record<string, Record<string, string>> | null
export function splitDependencies(
  entries: Record<string, LockfileEntry> | undefined,
  peers?: string[]
): { dependencies: Record<string, string>; devDependencies: Record<string, string> }
export function buildReleaseManifest(
  root: string,
  options?: { lister?: 'git' | 'walk'; listing?: Listing }
): ReleaseManifest
export function formatReleaseManifest(manifest: ReleaseManifest | PluginReleaseManifest): string
export function readReleaseManifest(
  root: string
): { manifest: ReleaseManifest; text: string } | RecordError
export function scaffoldPathProblem(rel: string): string | null
export function pluginScaffoldRoots(pluginId: string): string[]
export function pluginScaffoldPathProblem(pluginId: string, rel: string): string | null
export function listPackageFiles(
  dir: string,
  options?: { lister?: 'git' | 'walk' }
): { lister: 'git' | 'walk'; files: string[] }
export function buildPluginRelease(
  dir: string,
  options?: { id?: string; dependencies?: Record<string, LockfileEntry>; lister?: 'git' | 'walk' }
): PluginReleaseManifest
export function pluginManifestProblem(value: unknown, id: string, root?: string | null): string | null
export function readPluginReleaseManifest(
  root: string,
  id: string
): { manifest: PluginReleaseManifest; text: string } | RecordError
/** The package ids the kit's release manifest at `root` lists; none when it cannot be read. */
export function kitPackageIds(root: string): string[]
export function kitPluginRemoved(kitManifest: unknown, id: string): boolean
export function classifyPluginFolders(
  root: string,
  options?: { kitIds?: string[]; lock?: Lock | null }
): { kit: string[]; sealed: string[]; appOwned: string[] }
export function scaffoldFiles(root: string): string[]
export function scaffoldHash(rel: string, bytes: Uint8Array): string
export function hashScaffold(root: string, files?: string[]): FileHashes
export function buildLock(input: {
  manifest: ReleaseManifest
  manifestText: string
  packages: Record<string, LockPackage>
  /** The plugins half, carried as given; absent: `extra.plugins`; null: none. */
  plugins?: Record<string, LockPlugin> | null
  scaffold: FileHashes
  /** The held files; absent: `extra.held`. Written only when one is held. */
  held?: Record<string, HeldRecord>
  extra?: Record<string, unknown>
}): Lock
export function shippedPackages(manifest: ReleaseManifest): Record<string, LockPackage>
export function formatLock(lock: Lock): string
export function readLock(root: string): { lock: Lock; text: string } | RecordError
export function setLockPackages(
  root: string,
  changes: Record<string, { patched: string | null }>
): { written: string | null } | RecordError
export function orderPluginRow(row: Record<string, unknown>): LockPlugin
export function pluginLockRow(input: {
  manifest: PluginReleaseManifest
  text: string
  source?: { repo: string | null; commit: string | null }
  scaffold?: Record<string, string>
}): LockPlugin
export function lockPluginRow(lock: Lock | null | undefined, id: string): LockPlugin | null
export function lockPatchedOf(lock: Lock | null | undefined, id: string): string | null
export function setLockPlugin(
  root: string,
  pluginId: string,
  row: LockPlugin | null
): { written: string | null } | RecordError
export function lockTextWithPlugin(lock: Lock, pluginId: string, row: LockPlugin | null): string
export function bornLock(root: string): Lock
export function readKitManifest(root: string): Record<string, unknown> | null
export function isKitRepository(kitManifest: unknown): boolean
export const KIT_MANIFEST_FORMAT: number
export function kitManifestProblem(kitManifest: unknown): string | null
export const KIT_APP_ROLE: 'rocketflare_app'
export const LEGACY_ROLE_RE: RegExp
export const REPLANTED_NOTE: string
/** `.rocketflare.json` `replanted`: the record a replant from 0.x leaves. */
export interface Replanted {
  /** The 0.x release the app was replanted from. */
  from: string
  /** The date of the replant, YYYY-MM-DD. */
  at: string
  /** The app's 0.x database role, `<snake>_app`, which the role phase renames to `rocketflare_app`. */
  legacyRole: string
  [field: string]: unknown
}
export function legacyRoleProblem(role: unknown): string | null
export function replantedProblems(replanted: unknown): string[]
export function readReplanted(kitManifest: unknown): {
  replanted: Replanted | null
  problems: string[]
}
