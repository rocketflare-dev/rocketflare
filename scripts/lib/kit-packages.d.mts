/**
 * Hand-written types for `kit-packages.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-boundaries*.test.ts` typecheck against this.
 */

/** A context inside a package: folders (ending in `/`) and files of its tree under `src/`. */
export interface MapContext {
  id: string
  folders: readonly string[]
}

/** A group of the map: `files` are anchored globs, a `!glob` removes what the group matched. */
export interface MapGroup {
  id: string
  files: readonly string[]
  /** Ordered sub-groups inside a package, lowest first; each package file falls in exactly one. */
  contexts?: readonly MapContext[]
}

export interface SplitEntry {
  file: string
  into: readonly string[]
  plan: string
  reason: string
}

export const SCOPE: readonly string[]
export const IGNORED: readonly string[]
export const PROTOCOL_ROUTERS: Readonly<Record<string, string>>
export const KIT_PACKAGES: readonly MapGroup[]
export const SHELL: MapGroup
export const SPLIT: readonly SplitEntry[]
/** The declared plugin API entries that are shell files over the SDK; a plugin may import them. */
export const PLUGIN_SHELL_ENTRIES: readonly string[]
/** Where kit-ui's files sit today. */
export const KIT_UI_ROOT: string
/** kit-ui's public modules: paths under `KIT_UI_ROOT` without extension (`components/shared`). */
export const KIT_UI_ENTRIES: readonly string[]
/** kit-ui's stylesheet, under `KIT_UI_ROOT`. */
export const KIT_UI_STYLESHEET: string
/** Per package: `[from, to]` pairs, a folder today and the folder under its future `src/`. */
export type PackageRoots = Readonly<Record<string, readonly (readonly [string, string])[]>>
/** Per package: modules as subpaths without `./` (`org/members`; `.` is the root). */
export type EntryLists = Readonly<Record<string, readonly string[]>>
/** A listed module's tier: `public` (the app, its domains, its plugins) or `kit-internal`. */
export type EntryTier = 'public' | 'kit-internal'
/** One listed module of a package, as the ledger and the Phase B codemod read it. */
export interface PackageEntry {
  /** The subpath: `./org/members`, `.`; the key of `exports` and of the ledger's rows. */
  subpath: string
  tier: EntryTier
  /** The module's file today, repo-relative. */
  file: string
}
/** A published plugin's recorded import past the entries (the plugin side's baseline). */
export interface PluginCrossingRecord {
  plugin: string
  /** The module's file today. */
  target: string
  /** The last release of the plugin known to make it; a later release is held to the rule. */
  through: string
  reason: string
}

/** The folder roots of the packages not placed by `LAYOUT` (kit-tools, kit-testkit, kit-evals). */
export const PACKAGE_ROOTS: PackageRoots
/**
 * Where a file at an old path of package `id` goes when the package moves (`packages/<id>/src/…`),
 * or null: by `roots[id]` when the package has roots, else by `LAYOUT`. The one seam.
 */
export function movedPathOf(id: string, oldPath: string, roots?: PackageRoots): string | null
/**
 * A file's subpath in package `id` (`./org/members`, `.`), or null if the package cannot hold
 * it: read under `packages/<id>/src/` for a moved file, through `movedPathOf` for one not moved.
 */
export function subpathOf(id: string, file: string, roots?: PackageRoots): string | null
/** A file's path under its package's `src/` (`org/members.ts`), moved or not, or null. */
export function placeInPackage(id: string, file: string, roots?: PackageRoots): string | null
/** Each package's public modules: the shell, its domains and its plugins may import these. */
export const PACKAGE_ENTRIES: EntryLists
/** Each package's kit-internal modules: only another kit package may import these. */
export const INTERNAL_ENTRIES: EntryLists
/** Published plugins' recorded imports past the entries. */
export const PUBLISHED_PLUGIN_CROSSINGS: readonly PluginCrossingRecord[]
/** An entry as a subpath: `'hooks/useAuth'` → `'./hooks/useAuth'`; `'.'` stays. */
export function entrySubpath(entry: string): string
/** The tier of `file` in package `id`, or null when it is on neither list (private). */
export function entryTier(
  id: string,
  file: string,
  lists?: { entries?: EntryLists; internal?: EntryLists; roots?: PackageRoots }
): EntryTier | null
/** The lists and roots a reader of the map may inject, for fixtures. */
export interface MapLists {
  packages?: readonly MapGroup[]
  entries?: EntryLists
  internal?: EntryLists
  roots?: PackageRoots
}
/** The tier of subpath `sub` in package `id`, or null when it is on neither list. */
export function subpathTier(
  id: string,
  sub: string,
  lists?: { entries?: EntryLists; internal?: EntryLists }
): EntryTier | null
/**
 * Package `id`'s listed modules, sorted by subpath, each with its tier and its file in the
 * checkout at `repoRoot` (under `packages/<id>/src/` once moved). Throws when an entry names no
 * file of the package, or more than one.
 */
export function packageEntries(
  id: string,
  options?: { repoRoot?: string } & MapLists
): PackageEntry[]
/** `packages/<id>/`. */
export function packageFolder(id: string): string
/** `packages/<id>/src/`. */
export function packageSrc(id: string): string
/** True when `packages/<id>/package.json` exists in the checkout at `repoRoot`. */
export function isMoved(id: string, repoRoot: string): boolean
/** The ids of `packages` (default `KIT_PACKAGES`) that have moved in the checkout. */
export function movedPackages(repoRoot: string, packages?: readonly MapGroup[]): Set<string>
/** `exports` keys that are not modules (kit-ui's `./styles.css`), per package. */
export const EXTRA_EXPORTS: Readonly<Record<string, Readonly<Record<string, string>>>>
/** What moved package `id`'s `exports` must be: its listed modules plus `EXTRA_EXPORTS`. */
export function expectedExports(
  id: string,
  options: { repoRoot: string; extra?: Record<string, Record<string, string>> } & MapLists
): Record<string, string>
/** How moved package `id`'s `exports` differs from its lists, a line each; empty if not moved. */
export function exportsDrift(
  id: string,
  options: { repoRoot: string; extra?: Record<string, Record<string, string>> } & MapLists
): string[]
/** The app's composers, the timeline file and the two barrels of `packages/shared/src`: shell. */
export const APP_CONTRACT_FILES: readonly string[]
/** Where a plugin's seeded host files live (`@/host/<id>/…`): shell, importable by that plugin. */
export const PLUGIN_HOST_DIR: string
/** True when `file` is in plugin `pluginId`'s own seeded host directory. */
export function isOwnHostFile(pluginId: string, file: string): boolean
