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
  /** Lines to add to an app-owned list, once (a new domain's two). */
  edits: { path: string; marker: string; update: (source: string) => string }[]
  devVars: { path: string; append: string; marker: string } | null
  notes: string[]
}

export function devVarsBlock(id: string, title?: string): string
export function unitDirOf(unit: string, exists: (rel: string) => boolean): string
export function planIntegration(input: {
  id: string
  auth?: string
  unit: string
  exists: (rel: string) => boolean
  /** Create the domain `unit` when it does not exist. */
  newDomain?: boolean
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
