/**
 * Hand-written types for `deploy-startup.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */
import type { ChildProcess } from 'node:child_process'

/** An environment: `process.env`, or any map of names to values. */
export type Env = Record<string, string | undefined>

export const STARTUP_LIMIT_MS: number
export const WARN_SHARE: number
export const HISTORY_WINDOW: number
export const HISTORY_KEEP: number
export const HISTORY_FILE: string

export interface StartupEntry {
  at: string
  ms: number
}
export type StartupHistory = Record<string, StartupEntry[]>

export function readDeployOutput(
  output: string,
  code: number
): { ms: number | null; refused: boolean }
export function workerOf(args: string[], cwd: string): string
export function readHistory(file: string): StartupHistory
export function appendHistory(
  history: StartupHistory,
  worker: string,
  entry: StartupEntry,
  keep?: number
): StartupHistory
export function writeHistory(file: string, history: StartupHistory): void
export function startupVerdict(
  samples: number[],
  options?: { limit?: number; share?: number; window?: number }
): { warn: boolean; line: string }
export function refusedLine(limit?: number): string
export function reportDeploy(options: {
  output: string
  code: number
  args?: string[]
  cwd?: string
  env?: Env
  now?: () => Date
  log?: (line: string) => void
}): string[]

export type TeeRunner = (
  cmd: string,
  args: string[],
  options: { cwd?: string; env?: Env; onSpawn?: (child: ChildProcess) => void }
) => Promise<{ code: number; signal: NodeJS.Signals | null; output: string }>
export const teeCommand: TeeRunner
export function deployWithStartup(options: {
  args: string[]
  cwd?: string
  env?: Env
  run?: TeeRunner
  wrangler?: string
  log?: (line: string) => void
  now?: () => Date
  onSpawn?: (child: ChildProcess) => void
}): Promise<{ code: number; signal: NodeJS.Signals | null }>
