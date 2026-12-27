/**
 * Hand-written types for `new-integration.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */

export const AUTH_KINDS: readonly ['apikey', 'oauth2']

export class ScaffoldError extends Error {}

export interface PlannedFile {
  path: string
  content: string
}

export interface IntegrationPlan {
  id: string
  auth: 'apikey' | 'oauth2'
  unit: string
  dir: string
  files: PlannedFile[]
  /** Lines to add to a file that is there, once: a new domain's two lists, or the unit's own files. */
  edits: { path: string; marker: string; update: (source: string) => string }[]
  devVars: { path: string; append: string; marker: string } | null
  notes: string[]
}

export function devVarsBlock(id: string, title?: string): string
export interface UnitPlaces {
  kind: 'domain' | 'plugin'
  dir: string
  server: string
  contracts: string
  contractsImport: (file: string) => string
  tests: string
  testkit: { vendor: string; app: string }
  fromTest: { integration: (id: string) => string; contracts: (file: string) => string }
}
export function placesOf(
  unit: string,
  exists: (rel: string) => boolean,
  options?: { create?: boolean }
): UnitPlaces
export function addProperty(
  source: string | null,
  step: { importLine: string; anchor: RegExp; property: string }
): string | null
export function planIntegration(input: {
  id: string
  auth?: string
  unit: string
  exists: (rel: string) => boolean
  /** A file's text, null when it is not there: what the unit declares already, and where a line fits. */
  read?: (rel: string) => string | null
  /** Create the domain `unit` when it does not exist. */
  newDomain?: boolean
  /** Create the plugin `unit`, a package of the app's own, when it does not exist. */
  newPlugin?: boolean
  title?: string
  host?: string
  loginHost?: string
}): IntegrationPlan
export function addToList(
  source: string,
  entry: { list: string; importLine: string; entry: string }
): string
export function formatWritten(
  files: string[],
  options: {
    cwd: string
    run: (command: string, args: string[], options: { cwd: string }) => unknown
    args?: string[]
  }
): string
export function writePlan(
  plan: IntegrationPlan,
  root: string,
  fs: Pick<typeof import('node:fs'), 'mkdirSync' | 'writeFileSync' | 'existsSync' | 'readFileSync'>
): string[]
