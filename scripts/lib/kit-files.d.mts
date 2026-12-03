/** Where each kit package's files sit before it moves: `[folder, subpath prefix]` pairs. */
export const IN_PLACE_ROOTS: Readonly<Record<string, ReadonlyArray<readonly [string, string]>>>
/** `'kit-core/db/client'` → `{ id: 'kit-core', subpath: 'db/client' }`. */
export function parseKitKey(key: string): { id: string; subpath: string }
/** True when package `id` has its own folder with a `package.json`. */
export function kitPackageMoved(id: string, options?: { repoRoot?: string }): boolean
/** The folders a key may be under, repo-relative, before probing. */
export function kitCandidates(
  id: string,
  subpath: string,
  options?: { repoRoot?: string }
): string[]
/** The repo-relative file a key names; throws on none. */
export function kitFile(key: string, options?: { repoRoot?: string }): string
/** The repo-relative folder a key names; throws on none. */
export function kitDir(key: string, options?: { repoRoot?: string }): string
/** Every file under the folder a key (or each key) names, repo-relative and sorted. */
export function kitFiles(
  key: string | readonly string[],
  options?: { repoRoot?: string; match?: RegExp | ((file: string) => boolean) }
): string[]
/** The text of the file a key names. */
export function readKitFile(key: string, options?: { repoRoot?: string }): string
/** The repo-relative file `specifier` names from `importer`, or null (third-party, or no file). */
export function importTarget(
  importer: string,
  specifier: string,
  options?: { repoRoot?: string }
): string | null
/** A kit key's file, or a repo-relative app path checked to exist. */
export function fileOf(entry: string, options?: { repoRoot?: string }): string
