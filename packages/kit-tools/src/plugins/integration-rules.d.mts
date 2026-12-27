/**
 * Hand-written types for `integration-rules.mjs` (the workspace has no `allowJs`). Keep in step with
 * its exports.
 */
import type { IntegrationFacts } from '../dev/integration-facts'

export interface PluginSource {
  file: string
  text: string
}
export interface PluginModules {
  files: Map<string, { file: string; text: string; program: unknown }>
  resolve: (from: string, specifier: string) => string | null
}
export function pluginModules(
  sources: readonly PluginSource[],
  at?: { packageDir?: string; packageJson?: { name?: string; exports?: Record<string, unknown> } }
): PluginModules
export function sealedCredentials(
  modules: PluginModules
): { file: string; line: number; name: string }[]
export function unguardedTools(
  modules: PluginModules
): { file: string; table: string; subjects: string[] }[]
export function connectTabs(modules: PluginModules): { file: string; line: number; by: string }[]
export function integrationFindings(input: {
  id: string
  manifest: unknown
  modules: PluginModules
  facts: readonly IntegrationFacts[] | null
  opinion: 'fail' | 'warn'
  anchor: string
}): {
  findings: {
    severity: 'fail' | 'warn'
    key: string
    file: string
    line?: number
    problem: string
    fix: string
  }[]
  notes: string[]
}
