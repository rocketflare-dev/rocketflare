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
  devVars: { path: string; append: string; marker: string } | null
  notes: string[]
}

export function devVarsBlock(id: string): string
export function unitDirOf(unit: string, exists: (rel: string) => boolean): string
export function planIntegration(input: {
  id: string
  auth?: string
  unit: string
  exists: (rel: string) => boolean
}): IntegrationPlan
export function writePlan(
  plan: IntegrationPlan,
  root: string,
  fs: Pick<typeof import('node:fs'), 'mkdirSync' | 'writeFileSync' | 'existsSync' | 'readFileSync'>
): string[]
