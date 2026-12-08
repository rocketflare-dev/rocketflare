/**
 * Hand-written types for `test-tiers.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/test-tiers.test.ts` typechecks against this.
 */
type Env = Record<string, string | undefined>

/** The variable that adds kit packages' tests to one run: a comma list of ids, or `all`. */
export const KIT_TESTS_ENV: 'TEST_KIT_PACKAGES'
export const TYPECHECK_PROGRAMS: readonly { config: string; kinds: readonly string[] }[]
export const BIOME_CONFIG: string

export interface TestTiers {
  repository: 'kit' | 'app'
  /** Every kit package and installed plugin package. */
  packages: string[]
  /** The app's own plugin packages, collected and typechecked always (none in the kit). */
  own: string[]
  /** The packages `TEST_KIT_PACKAGES` added for this run. */
  forced: string[]
  /** The packages `kit:verify` lists an edit to (a Markdown file aside): none in the kit. */
  edited?: string[]
  /** Whose tests this run collects: every package in the kit; the edited and requested in an app. */
  collected: string[]
  /** Not collected. */
  skipped: string[]
  /** The variable the request was read from, or null. */
  variable: 'TEST_KIT_PACKAGES' | null
}

export function kitPackages(root: string): string[]
export function tieredPackages(root: string, options: { kit: boolean; extra?: readonly string[] }): string[]
export function sealedOverride(
  value: string | undefined,
  packages: string[],
  name?: string
): string[]
export function readManifestFile(root: string): unknown
export function testTiers(
  root: string,
  options?: { env?: Env; manifest?: unknown; plugins?: readonly string[]; own?: readonly string[] }
): TestTiers
export function tiersLine(tiers: TestTiers): string
export function packageTestDirs(root: string, kind: string, tiers?: TestTiers): string[]
export function typecheckIncludes(
  root: string,
  program: { config: string; kinds: readonly string[] },
  tiers: TestTiers,
  hasTests?: (id: string, kind: string) => boolean
): string[]
export function biomeSkips(tiers: TestTiers): string[]
export function writtenFormEdits(
  root: string,
  tiers: TestTiers,
  options?: {
    read?: (rel: string) => string | null
    hasTests?: (id: string, kind: string) => boolean
  }
): { file: string; text: string; now: string[]; want: string[] }[]
