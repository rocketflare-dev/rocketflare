/**
 * Hand-written types for `kit-packages.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-boundaries*.test.ts` typecheck against this.
 */

/** A group of the map: `files` are anchored globs, a `!glob` removes what the group matched. */
export interface MapGroup {
  id: string
  files: readonly string[]
  /** Ordered sub-groups inside a package, lowest first; each package file falls in exactly one. */
  contexts?: readonly MapGroup[]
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
/** Per package: modules as future subpaths without `./` (`services/jobs`; `.` is the root). */
export type EntryLists = Readonly<Record<string, readonly string[]>>
/** A listed module's tier: `public` (the app, its domains, its plugins) or `kit-internal`. */
export type EntryTier = 'public' | 'kit-internal'
/** One listed module of a package, as the ledger and the Phase B codemod read it. */
export interface PackageEntry {
  /** The future subpath: `./services/jobs`, `.`; the key of `exports` and of the ledger's rows. */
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

/** Where each package's files go in Phase B: the one subpath mapping. */
export const PACKAGE_ROOTS: PackageRoots
/** A file's future subpath in package `id` (`./services/jobs`, `.`), or null if no root holds it. */
export function subpathOf(id: string, file: string, roots?: PackageRoots): string | null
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
/**
 * Package `id`'s listed modules, sorted by subpath, each with its tier and today's file. Throws
 * when an entry names no file of the package, or more than one.
 */
export function packageEntries(id: string, options?: { repoRoot?: string }): PackageEntry[]
/** The app's composers, the timeline file and the two barrels of `packages/shared/src`: shell. */
export const APP_CONTRACT_FILES: readonly string[]
/** Where a plugin's seeded host files live (`@/host/<id>/…`): shell, importable by that plugin. */
export const PLUGIN_HOST_DIR: string
/** True when `file` is in plugin `pluginId`'s own seeded host directory. */
export function isOwnHostFile(pluginId: string, file: string): boolean
