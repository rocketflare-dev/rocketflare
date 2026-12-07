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
export interface DevHost {
  /** Vite's `server.host`: `127.0.0.1` unless `DEV_HOST` names more; `true` is every interface. */
  host: string | true
  /** Whether anything off this machine can reach the server. */
  network: boolean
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
export function resolveDevHost(
  env?: Record<string, string | undefined>,
  devVars?: Record<string, string | undefined>
): DevHost
export function readDevVarsFile(file?: string): Record<string, string>
export function devPort(options?: DevPortsOptions): DevPort
export function devHost(options?: DevPortsOptions): DevHost
export function devAllowedHosts(options?: DevPortsOptions): string[]
