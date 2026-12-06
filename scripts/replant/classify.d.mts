/** Hand-written types for `classify.mjs` (the workspace has no `allowJs`). */

export type FileClass =
  | 'identical'
  | 'own'
  | 'edited'
  | 'test'
  | 'guidance'
  | 'regenerated'
  | 'carry'
  | 'plugin'
  | 'deleted'
export const CLASSES: readonly FileClass[]
export const REPLANT_FROM: string
export const GENERATED: readonly string[]
export const MACHINERY: readonly string[]
export const GUIDANCE: readonly string[]
export type CarrySeam = 'migrations' | 'tomls' | 'brand' | 'theme' | 'runtime-names' | 'hooks'
export const CARRIES: readonly { seam: CarrySeam; always: boolean; paths: readonly string[] }[]
export const SEAM_TAGS: readonly { tag: string; paths: readonly string[] }[]

export function isTestPath(p: string): boolean
export function isGuidancePath(p: string): boolean
export function regeneratedKind(p: string): 'generated' | 'machinery' | null
export function carryOf(p: string): { seam: CarrySeam; always: boolean } | null
export function seamTagsOf(p: string): string[]
export type OwnKind = 'code' | 'test' | 'docs' | 'config'
export function ownKind(p: string): OwnKind
export function editedArea(p: string): 'code' | 'config'
export function itemId(cls: string, p: string): string
export function textHash(text: string | null | undefined): string | null

export type HomeKind =
  | { kind: 'sealed'; package: string; module: string | null }
  | { kind: 'plugin-package'; package: string }
  | { kind: 'scaffold' }
  | { kind: 'gone' }
export function homeKindOf(path: string | null): HomeKind
export function tierOf(
  module: string | null,
  exportsKeys: readonly string[] | null
): 'public' | 'kit-internal' | 'private' | null

export interface GitHome {
  status: 'unchanged' | 'modified' | 'renamed' | 'deleted'
  to: string | null
  score?: number | null
}
export interface Disagreement {
  git: string | null
  layout: string | string[]
  trusted: 'git' | 'layout'
}
export interface ResolvedHome {
  path: string | null
  source: 'git' | 'layout'
  score: number | null
  split?: string[]
  disagreement?: Disagreement
}
export function resolveHome(
  git: GitHome,
  layout: string | readonly string[] | null | undefined,
  exists: (path: string) => boolean
): ResolvedHome

export const SMALL_KIT_CHANGE: number
export function isSmallKitChange(
  change: { added: number; removed: number; binary: boolean } | null
): boolean
export function surfaceOf(
  p: string,
  surfaces: readonly { id: string; kind: string; paths?: readonly string[] }[] | undefined
): { id: string; kind: string } | null
export function pluginUpstreamPath(p: string, id: string, subdir: string): string
export function pluginOf<S extends { paths?: readonly string[] }>(p: string, plugins: readonly S[]): S | null
export function repoKey(url: string | null | undefined): string | null
/** Where an installed plugin came from: the kit, the app itself, or elsewhere. */
export function pluginOrigin(
  surface: { id?: string; source?: { repo?: string | null } | null } | null | undefined,
  opts: { kitRepo?: string | null; pinPluginIds?: ReadonlySet<string>; copyRepos?: readonly string[] }
): 'kit' | 'app' | 'external'
/** The `repoKey` of each remote in `git remote -v` output. */
export function remoteKeysOf(gitOut: string | null | undefined): string[]
export function localRemoteDir(url: string | null | undefined, dir: string): string | null
export function copyRepoKeys(
  dir: string,
  remotesOf: (dir: string) => string | null,
  depth?: number
): string[]
