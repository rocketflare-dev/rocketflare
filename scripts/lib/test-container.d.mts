/** Types for `test-container.mjs`. */
export const CONTAINER_SWITCH: 'TEST_CONTAINER'
export const REPORTS_DIR: string
export function wantsContainer(host?: {
  platform?: string
  env?: Record<string, string | undefined>
}): boolean
export function insideUrl(url: string | null | undefined, port: number): string
export function dockerfile(versions: { node: string; pnpm: string }): string
export function staleVolumes(volumes: string, exists?: (path: string) => boolean): string[]
export interface TestContainer {
  workers: number
  close(): void
  wrap(command: string[], options: { cwd: string; env?: Record<string, string> }): string[]
}
export function openTestContainer(options: {
  root: string
  postgres: string
  proxy: string
  proxyPort: number
  databaseUrl: string
  appDatabaseUrl?: string
  log?: (line: string) => void
}): TestContainer | { why: string }
