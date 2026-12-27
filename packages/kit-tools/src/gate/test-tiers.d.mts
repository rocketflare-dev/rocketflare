/**
 * Hand-written types for `test-tiers.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/test-tiers.test.ts` typechecks against this.
 */
type Env = Record<string, string | undefined>

/** The kit packages whose tests run over the test kit's fixture app, never the checkout's. */
export const FIXTURE_APP_PACKAGES: readonly string[]
export const NESTED_TEST_PACKAGES: readonly string[]
export function packageKindDirs(root: string, id: string, kind: string): string[]
/** Whether `id`'s tests run over the fixture app. */
export function runsOverFixtureApp(id: string): boolean
/** The variable that adds kit packages' tests to one run: a comma list of ids, or `all`. */
export const KIT_TESTS_ENV: 'TEST_KIT_PACKAGES'
/** `pnpm test`'s flag for the same switch: `--kit <id>[,<id>…]|all`. */
export const KIT_TESTS_FLAG: '--kit'
/** `pnpm test --kit <ids>`: packages' own tests over this app. */
export function kitTestsCommand(ids: string | readonly string[]): string
/** `pnpm test`'s arguments without `--kit`, and its value (null when absent). */
export function takeKitFlag(
  argv: readonly string[]
): { argv: string[]; kit: string | null } | { error: string }
export const TYPECHECK_PROGRAMS: readonly {
  config: string
  kinds: readonly string[]
  over?: 'app' | 'fixture'
  always?: boolean
}[]
export const BIOME_CONFIG: string

export interface TestTiers {
  repository: 'kit' | 'app'
  /** Every kit package and installed plugin package. */
  packages: string[]
  /** The app's own plugin packages, collected and typechecked always (none in the kit). */
  own: string[]
  /** The packages `TEST_KIT_PACKAGES` added for this run. */
  forced: string[]
  /**
   * The packages `kit:verify` lists an edit to (a Markdown file aside): none in the kit. Said, with
   * `pnpm test --kit <ids>`, never collected by the gate.
   */
  edited?: string[]
  /**
   * Whose tests the app's projects collect: every package in the kit not over the fixture app;
   * the requested and the own in an app.
   */
  collected: string[]
  /** Whose tests the package projects collect over the test kit's fixture app. */
  fixture?: string[]
  /** Not collected. */
  skipped: string[]
  /** The variable the request was read from, or null. */
  variable: 'TEST_KIT_PACKAGES' | null
  /** The kit checks' folders every run collects, in the kit and in every app. */
  always?: AlwaysDir[]
  /** The platform factory `src/kit.ts` calls when it is not the kit's Cloudflare one, else null. */
  platform?: string | null
  /** The files of a check's code `kit:verify` lists an edit to (an app only; each a warning). */
  alwaysEdited?: string[]
}

/** One always-tier folder: `dir` repo-relative, `kind` the web projects that collect it. */
export interface AlwaysDir {
  kind: string
  dir: string
}

/** Whether the driver seam is harm here: two drivers (or the kit) fail, one warns. */
export interface DriverSeam {
  drivers: string[]
  deployed: { file: string; driver: string }[]
  suite: string
  severity: 'fail' | 'warn'
}

export type KitChecksInputs = Record<string, number> | { error: string } | null

/** The always tier as `pnpm gate --list --json` gives it. */
export interface KitChecksSummary {
  dirs: string[]
  files: number
  inputs: KitChecksInputs
  edited: string[]
  drivers: string[]
  driverSeam: 'fail' | 'warn'
  lines: string[]
}

export const ALWAYS_PACKAGE: 'kit-testkit'
export const ALWAYS_KINDS: readonly string[]
export const KIT_PLATFORM: string
export const KIT_CHECKS_FILE: string
export function platformOf(root: string): string | null
export function alwaysDirs(root: string, kind: string, tiers?: TestTiers): string[]
export function kitChecksInputs(root: string): Promise<KitChecksInputs>
export function alwaysLines(
  tiers: Pick<TestTiers, 'repository' | 'always' | 'platform' | 'alwaysEdited'>,
  options: { root: string; inputs: KitChecksInputs }
): string[]
export function kitChecksSummary(
  tiers: Pick<TestTiers, 'repository' | 'always' | 'platform' | 'alwaysEdited'>,
  options: {
    root: string
    inputs: KitChecksInputs
    seam: { drivers: string[]; severity: 'fail' | 'warn' }
  }
): KitChecksSummary
export function driverSeam(root: string, env?: Env): DriverSeam

export function kitPackages(root: string): string[]
export function tieredPackages(root: string, options: { kit: boolean; extra?: readonly string[] }): string[]
export function sealedOverride(
  value: string | undefined,
  packages: string[],
  name?: string
): string[]
/** What `--kit <ids>` asks for: `kit` for `KIT_TESTS_ENV`, `only` the plugins' test folders to run alone. */
export function kitRequest(
  root: string,
  value: string,
  tiers: Pick<TestTiers, 'packages' | 'own'>
): { kit: string | null; only: string[] } | { error: string }
export function readManifestFile(root: string): unknown
export function testTiers(
  root: string,
  options?: {
    env?: Env
    manifest?: unknown
    plugins?: readonly string[]
    own?: readonly string[]
    /** false: skip reading the app's edits (`edited`, `alwaysEdited` empty); collection is the same. */
    edits?: boolean
  }
): TestTiers
export function tiersLine(tiers: TestTiers): string
export function packageTestDirs(root: string, kind: string, tiers?: TestTiers): string[]
/** The folders of one kind of test the package projects collect, over the fixture app. */
export function fixtureTestDirs(root: string, kind: string, tiers?: TestTiers): string[]
export function typecheckIncludes(
  root: string,
  program: {
    config: string
    kinds: readonly string[]
    over?: 'app' | 'fixture'
    always?: boolean
  },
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
