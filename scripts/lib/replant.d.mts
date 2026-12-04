/**
 * Hand-written types for `replant.mjs` (the workspace has no `allowJs`). Keep in step with the
 * module; `apps/web/tests/kit-only/upgrade-replant.test.ts` typechecks against this.
 */

/** The variable the copy's upgrader names its checkout in. */
export const UPGRADE_ROOT_ENV: string
/** Set on a handed-over run, so it never hands over again. */
export const UPGRADE_DELEGATED_ENV: string
/** The release a copy replants onto rather than ports. */
export const REPLANT_RELEASE: string
/** Where a copy learns how to replant. */
export const REPLANT_GUIDE: string

/** -1, 0 or 1, comparing two `X.Y.Z` versions. */
export function compareVersions(a: string, b: string): number
/** The line a copy below the replant release is on (`0.x`). */
export function preReplantLine(): string
/** The newest `X.Y.Z` in `tags` below the replant release, or null. */
export function newestBeforeReplant(tags: readonly string[] | null | undefined): string | null
/** The value of `--to` among the forwarded flags, or null. */
export function targetOf(argv: readonly string[]): string | null
/** The names a provenance file may have: `.<name>.json` at a checkout's root. */
export const PROVENANCE_NAME: RegExp
/** The provenance file among `candidates`, found by its shape, or null. */
export function pickProvenance(
  candidates: readonly { name: string; text: string }[]
): { name: string; data: any; version: string | null; isKit: boolean } | null
/** The checkout's provenance file, found by its shape, or null. */
export function readProvenance(root: string): { version: string | null; isKit: boolean } | null
/** The release tags of the copy's kit mirror, or []. */
export function mirrorTags(root: string): string[]
/** The refusal to cross the replant release, as lines. */
export function replantRefusal(args: {
  from: string
  to: string
  newestOld?: string | null
}): string[]
/** The whole run: always exit 1, the lines for stderr, nothing written. */
export function refuse(args: { argv?: readonly string[]; root: string }): {
  code: number
  lines: string[]
}
