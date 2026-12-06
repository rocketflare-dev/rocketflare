/**
 * Hand-written types for `dev-ports.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there.
 */
export interface DevPort {
  port: number
  /** Lines for the caller to print: the `DEV_UI_PORT` alias, a retired `DEV_API_PORT`. */
  notes: string[]
}
export interface DevPortsOptions {
  env?: Record<string, string | undefined>
  devVarsFile?: string
}
export const DEFAULT_DEV_PORT: 3000
export function resolveDevPort(
  env?: Record<string, string | undefined>,
  devVars?: Record<string, string | undefined>
): DevPort
export function resolveDevAllowedHosts(
  env?: Record<string, string | undefined>,
  devVars?: Record<string, string | undefined>
): string[]
export function readDevVarsFile(file?: string): Record<string, string>
export function devPort(options?: DevPortsOptions): DevPort
export function devAllowedHosts(options?: DevPortsOptions): string[]
