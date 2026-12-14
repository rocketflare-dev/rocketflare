/**
 * Hand-written types for `driver-dedupe.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */

/** The drivers kit-core takes as peers. */
export const DRIVER_PACKAGES: readonly string[]

/** The config a plugin's `config` hook returns: the drivers deduped. */
export function driverDedupe(): { resolve: { dedupe: string[] } }

/** The real folder of `name` as Node resolves it from `fromDir` upwards, or null. */
export function resolvedPackageRoot(name: string, fromDir: string): string | null

/** One line per driver the bundle holds from another folder than the app resolves. */
export function driverPinProblems(moduleIds: Iterable<string>, webDir: string): string[]
