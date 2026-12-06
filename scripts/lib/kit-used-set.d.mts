/** Hand-written types for `kit-used-set.mjs` (no `allowJs`). */
type Lists = Readonly<Record<string, readonly string[]>>
type Deliberate = Readonly<Record<string, Readonly<Record<string, string>>>>
type Uses = Record<string, Record<string, Record<string, Set<string>>>>

export function sourceFilesIn(dir: string): string[]
export function usesInSource(
  source: string,
  fileName: string,
  options?: { paths?: boolean }
): { pkg: string; subpath: string; how: 'import' | 'path' }[]
export function consumerGroups(repoRoot: string, pluginDirs?: string[]): Record<string, string[]>
export function usedSet(groups: Record<string, string[]>): { imports: Uses; paths: Uses }
export interface UsedSetRow {
  public: string[]
  used: string[]
  deliberate: string[]
  unused: string[]
  notPublic: { subpath: string; tier: 'kit-internal' | 'private'; groups: string[] }[]
  staleDeliberate: string[]
}
export function compareUsedSet(
  uses: { imports: Uses; paths: Uses },
  lists?: { entries?: Lists; internal?: Lists; deliberate?: Deliberate }
): Record<string, UsedSetRow>
