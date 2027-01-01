/** Hand-written types for `running-postgres.mjs` (the workspace has no `allowJs`). */
export interface ServerFacts {
  version: number
  connections: number
  extensions: string[]
  /** May create databases and roles. */
  creates: boolean
}

export const MIN_SERVER: number
export const EXTENSIONS: readonly string[]
export function isLocalUrl(url: string): boolean
export function serverProblems(facts: ServerFacts): string[]
export function serverNote(facts: ServerFacts): string | null
export function failureKind(error: unknown): 'absent' | 'refused' | 'unready'
export function runningPostgres(
  url: string,
  options?: {
    facts?: (url: string) => Promise<ServerFacts>
    patienceMs?: number
    retryMs?: number
  }
): Promise<{ absent: true } | { server: string; note: string | null } | { problem: string }>
