/**
 * Hand-written types for `test-db.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/test-db.test.ts` typechecks against this.
 */
type Env = Record<string, string | undefined>

export const CHECKOUT_ROOT: string
export const ENV_TEST_FILE: string
export const COMMENT_PREFIX: string
export function checkoutPath(root?: string): string
export function checkoutHash(realPath: string): string
export function expandVars(text: string, env?: Env): string
export function envTestDatabaseUrl(envTestText: string | null | undefined, env?: Env): string | null
/** The value `.env.test` gives `name`, expanded from `env`, or null. */
export function envTestValue(envTestText: string | null | undefined, name: string, env?: Env): string | null
export function envTestDatabaseName(envTestText: string | null | undefined, env?: Env): string | null
export const KIT_APP_DATABASE_SUFFIX: '_kit'
export function checkoutDatabaseName(base: string, realPath: string, suffix?: string): string
export function rewriteDatabaseUrl<T extends string | undefined>(url: T, base: string, name: string): T
export function applyCheckoutDatabase(
  env: Env,
  options?: { root?: string; envTestText?: string; suffix?: string }
): { base: string; name: string; path: string } | null
export function checkoutComment(realPath: string): string
export function parseCheckoutComment(comment: string | null | undefined): string | null
export function planPrune(
  databases: { name: string; comment: string | null }[],
  exists: (path: string) => boolean
): {
  live: { name: string; checkout: string }[]
  stale: { name: string; checkout: string }[]
}
