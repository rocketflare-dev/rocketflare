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
/** The app's composers, the timeline file and the two barrels of `packages/shared/src`: shell. */
export const APP_CONTRACT_FILES: readonly string[]
/** Where a plugin's seeded host files live (`@/host/<id>/…`): shell, importable by that plugin. */
export const PLUGIN_HOST_DIR: string
/** True when `file` is in plugin `pluginId`'s own seeded host directory. */
export function isOwnHostFile(pluginId: string, file: string): boolean
