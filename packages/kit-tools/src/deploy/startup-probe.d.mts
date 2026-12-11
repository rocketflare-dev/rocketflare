/**
 * Hand-written types for `startup-probe.mjs` (the workspace has no `allowJs`). Keep in step with
 * the exports there.
 */

export type Registry = 'current' | 'new' | 'legacy'
export type Runner = (
  cmd: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv }
) => Promise<{ code: number; output: string }>

export const NEW_REGISTRY_DATE: string
export const REGISTRY_FLAGS: Readonly<{ new: string; legacy: string }>
export const PROBE_KEEP: readonly string[]

export function parseStartupArgs(
  argv: string[]
):
  | { cloud: boolean; runs: number; registry: Registry; help?: undefined; error?: undefined }
  | { help: true; error?: undefined }
  | { error: string; help?: undefined }
export function probeName(workerName: string | undefined): string
export function probeConfig(
  built: Record<string, unknown>,
  options?: { registry?: Registry }
): Record<string, unknown> & { name: string; compatibility_flags?: string[] }
export function parseStartupTime(output: string): number | null
export function isStartupFailure(output: string): boolean
export function redactedErrors(output: string, max?: number): string[]
export function median(values: number[]): number | null
export const runCommand: Runner

export interface CloudProbeResult {
  name: string
  samples: number[]
  failures: number
  median: number | null
  max: number | null
  deleted: boolean
  aborted: string[] | null
  interrupted: boolean
}
export function runCloudProbe(options: {
  apiDir: string
  webDir: string
  runs?: number
  registry?: Registry
  run?: Runner
  log?: (line: string) => void
  onInterrupt?: (fn: () => void) => () => void
  tmp?: string
}): Promise<CloudProbeResult>

export function decodeMappings(mappings: string): [number, number][][]
export function sourceAt(
  map: { sources: string[] },
  decoded: [number, number][][],
  line: number,
  column: number
): string | null
export function chunkOfUrl(url: string | undefined): string | null

export interface ProfileFigures {
  total: number
  active: number
  idle: number
  gc: number
  byUnit: Record<string, number>
}
export interface CpuProfile {
  nodes: {
    id: number
    callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }
  }[]
  samples: number[]
  timeDeltas: number[]
}
export function readProfile(
  profile: CpuProfile,
  resolve: (chunk: string, line: number, column: number) => string
): ProfileFigures
export function unitResolver(apiDir: string): (chunk: string, line: number, column: number) => string
export function runLocalProbe(options: {
  apiDir: string
  webDir: string
  runs?: number
  registry?: Registry
  run?: Runner
  log?: (line: string) => void
  tmp?: string
  readFile?: (file: string) => string
}): Promise<{ profiles: ProfileFigures[]; failed: string[] | null }>
export function describeLocal(profiles: ProfileFigures[], options?: { top?: number }): string[]
