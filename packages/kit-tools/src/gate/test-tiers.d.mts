/**
 * Hand-written types for `test-tiers.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/test-tiers.test.ts` typechecks against this.
 */
type Env = Record<string, string | undefined>

export const SEALED_TESTS_ENV: 'TEST_SEALED_PACKAGES'
export const OWNERSHIP_MODES: readonly ['copy-out', 'patch', 'eject']
export const TESTED_MODES: readonly ['patch', 'eject']
export const TYPECHECK_PROGRAMS: readonly { config: string; kinds: readonly string[] }[]
export const BIOME_CONFIG: string

export interface TestTiers {
  repository: 'kit' | 'app'
  packages: string[]
  owned: { id: string; mode: 'patch' | 'eject' }[]
  forced: string[]
  collected: string[]
  sealed: string[]
  skipped: string[]
}

export function kitPackages(root: string): string[]
export function tieredPackages(root: string, options: { kit: boolean; extra?: readonly string[] }): string[]
export function ownershipProblems(ownership: unknown, packages: string[]): string[]
export function ownedPackages(
  ownership: unknown,
  packages: string[]
): { id: string; mode: 'patch' | 'eject' }[]
export function sealedOverride(value: string | undefined, packages: string[]): string[]
export function readManifestFile(root: string): unknown
export function testTiers(
  root: string,
  options?: { env?: Env; manifest?: unknown; plugins?: readonly string[] }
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
