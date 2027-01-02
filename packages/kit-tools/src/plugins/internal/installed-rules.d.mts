/**
 * Hand-written types for `installed-rules.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */

export interface InstalledPluginFinding {
  severity: 'fail' | 'warn'
  /** One the app may have decided: the gate warns about it in an app. */
  choice: boolean
  /** `<plugin id>:<rule>…`, or the rule alone for the app's own file. */
  key: string
  others: string[]
  file: string
  line: number | null
  problem: string
  fix: string
}

export function installedPluginFindings(root: string): InstalledPluginFinding[]
export function installRefusals(
  root: string,
  pluginJson: { id: string; [field: string]: unknown },
  options?: { allowedSecretNames?: readonly string[]; kitManifest?: unknown }
): string[]
