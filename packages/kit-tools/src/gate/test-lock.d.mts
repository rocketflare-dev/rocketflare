/**
 * Hand-written types for `test-lock.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there; `packages/kit-tools/tests/config/test-lock.test.ts` typechecks against this.
 */
type Env = Record<string, string | undefined>

export interface LockHolder {
  pid: number
  checkout: string
  command: string
  token?: string
  since: string
}

export const LOCK_TOKEN_ENV: 'RF_TEST_LOCK_TOKEN'
export const LOCK_SWITCH_ENV: 'RF_TEST_LOCK'
export function lockFile(port: number, dir?: string): string
export function isAlive(pid: number): boolean
export function readHolder(file: string): LockHolder | null
export function tryAcquire(
  file: string,
  me: { pid: number; checkout: string; command: string; token: string; since?: string },
  options?: { inherited?: string; alive?: (pid: number) => boolean }
): { acquired: true } | { reentrant: LockHolder } | { held: LockHolder }
export function release(file: string, token: string): boolean
export function describeHolder(holder: LockHolder, now?: number): string
export function acquireTestLock(options: {
  file: string
  checkout: string
  command: string
  wait?: boolean
  env?: Env
  log?: (line: string) => void
  pollMs?: number
  alive?: (pid: number) => boolean
}): Promise<
  | { token: string | null; release: () => void; skipped: boolean; reentrant?: boolean }
  | { error: string }
>
