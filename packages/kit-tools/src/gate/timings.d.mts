/** Hand-written types for `timings.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { StepTiming } from './test-record.mjs'

type Env = Record<string, string | undefined>

export const TIMINGS_VERSION: 1
export const TIMINGS_FILE: string
export const TIMINGS_FILE_ENV: 'RF_TIMINGS_FILE'
export const TIMINGS_PARENT_ENV: 'RF_TIMINGS_PARENT'
export const SLOWEST_TESTS: number
export const TEXT_LIMIT: number

export type TimingKind = 'gate' | 'step' | 'package' | 'suite' | 'phase' | 'file' | 'test'
export type TimingResult = 'passed' | 'failed' | 'skipped'

/** What a line may also carry. */
export interface TimingExtra {
  file?: string
  message?: string
  tests?: number
  files?: number
  ran?: 'all' | 'some' | 'none'
  kit?: string
}

/** One line of the file. */
export interface TimingLine extends TimingExtra {
  v: 1
  key: string
  parent: string | null
  kind: TimingKind
  name: string
  /** Epoch milliseconds. */
  start: number
  seconds: number
  result: TimingResult
}

/** A part before it is a line: both ends in epoch milliseconds, its text not yet cleaned. */
export interface TimingPart extends TimingExtra {
  key: string
  parent: string | null
  kind: TimingKind
  name: string
  started: number
  ended: number
  result: TimingResult
}

export interface Timings {
  parent: string | null
  key(): string
  write(parts: TimingPart[]): void
  startFresh(): void
  envFor(key: string): Record<string, string>
  begin(
    part: { kind: TimingKind; name: string; parent?: string; started?: number } & TimingExtra
  ): { key: string; end(result: TimingResult, extra?: TimingExtra): void }
}

export function textCleaner(env: Env): (text: unknown) => string
export function openTimings(root: string, env?: Env): Timings
export function firstError(output: unknown): string | undefined
export function packageWatcher(
  script: string,
  onPart: (part: Omit<TimingPart, 'key' | 'parent'>) => void
): { data(chunk: Uint8Array, now?: number): void; end(now?: number): void }
export function suiteParts(input: {
  suite: string
  report: unknown
  root: string
  key: () => string
  timing: Pick<StepTiming, 'startup' | 'setup' | 'files'>
  started: number
  ended: number
}): {
  parts: TimingPart[]
  tests: Omit<TimingPart, 'key'>[]
  counts: { tests: number; files: number }
}
export function slowestTests(tests: Omit<TimingPart, 'key'>[], key: () => string): TimingPart[]
