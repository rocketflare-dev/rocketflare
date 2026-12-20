/**
 * Hand-written types for `rename-lib.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there; `apps/web/tests/kit-only/rename-lib.test.ts` is what typechecks against this.
 */

export interface KitNames {
  readonly slug: string
  readonly upper: string
  readonly display: string
  readonly domains: readonly string[]
  /** Global: `rocketflare-dev` or `rocketflare-dev/<repo>` — upstream, never renamed. */
  readonly preservedPattern: RegExp
  /** Global: the kit's own website, the apex `rocketflare.dev` with no subdomain or `@` before it. */
  readonly sitePattern: RegExp
  readonly preserved: readonly string[]
  /** The kit's names in every app, kept verbatim as whole names, like `preserved`. */
  readonly fixed: readonly string[]
  /** The kit's attribute and symbol namespace (`rocketflare.<x>`): the name kept, the rest translated. */
  readonly fixedPatterns: readonly RegExp[]
}
export const KIT: KitNames

export const SLUG_RE: RegExp
/** A block from this marker to `RENAME_ON` is never rewritten by the pass. */
export const RENAME_OFF: string
export const RENAME_ON: string
export const HEX_COLOUR_RE: RegExp

export function validateSlug(slug: unknown): string | null
export function titleCase(slug: string): string

export interface DeriveOptions {
  domain?: string
  colour?: string
}
export interface Names {
  readonly slug: string
  readonly snake: string
  readonly upper: string
  readonly display: string
  readonly domain: string
  /** `<snake>_` — the API-key prefix as stored. */
  readonly prefix: string
  readonly colour: string | null
}
export function deriveNames(slug: string, display?: string, options?: DeriveOptions): Names

export type ClassId =
  | 'scope'
  | 'env'
  | 'domain'
  | 'cfgdir'
  | 'dbuser'
  | 'snake'
  | 'kebab'
  | 'display'
  | 'bare'
export interface ReplacementClass {
  id: ClassId
  label: string
  pattern: RegExp
  replacement: string
}
export function buildReplacements(names: Names): ReplacementClass[]
export const CLASS_IDS: readonly ClassId[]

export interface ReplacementResult {
  /** The same string instance as the input when nothing matched. */
  text: string
  counts: Record<ClassId, number>
  total: number
  /** Occurrences of `KIT.preservedPattern` and the `KIT.preserved` / `KIT.fixed` literals protected. */
  preserved: number
}
export function applyReplacements(text: string, names: Names): ReplacementResult
/** What the pass would rewrite that looks like an outside system's name: listed for a person (row l). */
export function outsideNameHits(text: string, names: Names): string[]

export const EXCLUDED_DIRS: readonly string[]
export const EXCLUDED_PATHS: readonly string[]
export const EXCLUDED_PREFIXES: readonly string[]
export const OPT_IN_IGNORED_PATHS: readonly string[]
export function isLicenceFile(relPath: string): boolean
/** A sealed package's folder (`packages/kit-<name>/`): never translated. */
export const SEALED_PACKAGE_PATH: RegExp
export function isExcluded(relPath: string): boolean
export function isBinary(buffer: Uint8Array): boolean

export const CLI_TS: string
export interface CliNamesLiteral {
  bin: string
  envPrefix: string
  configDir: string
  apiKeyPrefix: string
}
export function readCliNames(source: string): CliNamesLiteral | null
export function cliNamesFor(names: Names): CliNamesLiteral
export function cliNameMismatches(
  source: string,
  names: Names
): { field: keyof CliNamesLiteral; got: string | null; want: string }[]

export function hexToRgb(hex: string): string
export function designTagline(designJson: unknown): string | null
export function applyTagline(source: string, tagline: string): string | null
export const BRAND_TS: string
export function applyBrand(
  source: string,
  fields: { slug?: string; name?: string; tagline?: string; devAccountDomain?: string }
): { source: string; missing: string[] }
export function colourProblem(colour: string): string | null
export interface ColourResult {
  tokensCss: string
  themeCss: string
  html: string
  /** The hue the palette was on, and the hue it was turned to (degrees). */
  from: number
  to: number
  /** The new light primary as hex, also written to `<meta name="theme-color">`. */
  primary: string | null
  cssReplacements: number
  htmlReplaced: boolean
  manual: string[]
}
export function applyColour(
  files: { tokensCss: string; themeCss: string; html: string },
  colour: string
): ColourResult

export const APP_START_VERSION: string
export const APP_CHANGELOG: string
export interface RestartedVersion {
  packageJson: string
  from: string
  to: string
  changelog: string
}
export function restartAppVersion(
  packageJson: string,
  kitVersion: string | null | undefined
): RestartedVersion | null

/** The root `package.json` describing the copy, or null when it no longer holds the kit's description. */
export function appDescription(packageJson: string, display: string): string | null

export const USAGE: string
export interface ParsedArgs {
  dryRun: boolean
  force: boolean
  skipInstall: boolean
  verbose: boolean
  domain: string | undefined
  colour: string | undefined
  slug: string
  display: string | undefined
}
export function parseArgs(
  argv: string[]
): ParsedArgs | { lock: true } | { error: string } | { help: true }
