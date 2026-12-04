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

export interface Lock {
  $purpose?: string
  format: number
  hash: 'sha256'
  kit: { version: string | null; [key: string]: unknown }
  /** sha256 of `packages/kit-tools/release.json`'s bytes. */
  manifest: string
  packages: Record<string, LockPackage>
  scaffold: FileHashes
  [key: string]: unknown
}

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
export function formatReleaseManifest(manifest: ReleaseManifest): string
export function readReleaseManifest(
  root: string
): { manifest: ReleaseManifest; text: string } | RecordError
export function scaffoldFiles(root: string): string[]
export function scaffoldHash(rel: string, bytes: Uint8Array): string
export function hashScaffold(root: string, files?: string[]): FileHashes
export function buildLock(input: {
  manifest: ReleaseManifest
  manifestText: string
  packages: Record<string, LockPackage>
  scaffold: FileHashes
  extra?: Record<string, unknown>
}): Lock
export function shippedPackages(manifest: ReleaseManifest): Record<string, LockPackage>
export function formatLock(lock: Lock): string
export function readLock(root: string): { lock: Lock; text: string } | RecordError
export function setLockPackages(
  root: string,
  changes: Record<string, { patched: string | null }>
): { written: string | null } | RecordError
export function bornLock(root: string): Lock
export function readKitManifest(root: string): Record<string, unknown> | null
export function isKitRepository(kitManifest: unknown): boolean
export const KIT_MANIFEST_FORMAT: number
export function kitManifestProblem(kitManifest: unknown): string | null
