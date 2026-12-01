/**
 * Hand-written types for `kit-packages.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/kit-boundaries*.test.ts` typecheck against this.
 */

/** A group of the map: `files` are anchored globs, a `!glob` removes what the group matched. */
export interface MapGroup {
  id: string
  files: readonly string[]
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
export const VENDORED_PLUGINS: readonly string[]
