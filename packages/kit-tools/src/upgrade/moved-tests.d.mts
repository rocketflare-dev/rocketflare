/** Types for `moved-tests.mjs` (no `allowJs`); `packages/kit-tools/tests/config/upgrade-moved-tests.test.ts` typechecks against this. */

/** The app's inputs to the kit checks, repo-relative. */
export const KIT_CHECKS_FILE: 'apps/web/src/kit-checks.ts'

/** Where a kept copy declares its entries: a `const NAME = { … }`, or a `name: { … }` property. */
export interface InputSource {
  constant?: string
  property?: string
}

/** One test file 1.6 took out of an app's scaffold. */
export interface MovedTest {
  from: string
  to: string[]
  as: 'check' | 'kit-only' | 'package' | 'harness'
  input?: { key: string; from: InputSource[] }
}

export interface Exemption {
  name: string
  value: string | Record<string, string>
}

export const MOVED_TESTS: readonly MovedTest[]
export function movedTest(rel: string): MovedTest | null
export function movedTestWhy(rel: string, options: { kept: boolean }): string | null
export function ownExemptions(
  row: MovedTest,
  appText: string,
  baseText: string | null
):
  | { key: string; entries: Exemption[]; error?: undefined }
  | { key: string; error: string; entries?: undefined }
  | null
export function withKitChecks(
  text: string,
  moves: readonly { key: string; from: string; entries: readonly Exemption[] }[]
): { text: string } | { error: string }
export function kitChecksEntries(
  text: string,
  key: string
): Record<string, string | Record<string, string>> | null
