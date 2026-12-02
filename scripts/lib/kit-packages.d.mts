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
/** Per package with a list: where its files sit and its public modules under that root. */
export const PACKAGE_ENTRIES: Readonly<
  Record<string, { root: string; entries: readonly string[] }>
>
/** The app's composers, the timeline file and the two barrels of `packages/shared/src`: shell. */
export const APP_CONTRACT_FILES: readonly string[]
/** Where a plugin's seeded host files live (`@/host/<id>/…`): shell, importable by that plugin. */
export const PLUGIN_HOST_DIR: string
/** True when `file` is in plugin `pluginId`'s own seeded host directory. */
export function isOwnHostFile(pluginId: string, file: string): boolean
