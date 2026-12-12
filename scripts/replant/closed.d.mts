/** Hand-written types for `closed.mjs` (the workspace has no `allowJs`). Keep in step with it. */
import type { ReplantState } from './state.mjs'

/** A close that changed no file, recorded in `closed.json` until a commit carries it. */
export interface ClosedRecord {
  id: string
  note: string
  rung?: string
  nothing?: true
  testsFailing?: string
  /** The commit that holds its change (`done --made-in`). */
  madeIn?: string
  /** The rule that closed it (`auto-close.mjs`, or the tests step's `test-mechanical`). */
  auto?: string
  /** How many files the commit carrying it changed for it; absent, none. */
  files?: number
  /** The decision it was closed with (an `--also` item). */
  with?: string
}
export interface PendingCommit {
  sha: null
  pending: true
  subject: string
  trailers: Record<string, string[]>
}

export const CLOSED_TRAILER: 'Replant-Closed'
export const CLOSED_FORMAT: number
export function closedPathOf(wt: string, version: string): string
export function readClosed(wt: string, version: string): ClosedRecord[]
export function addClosed(wt: string, version: string, records: readonly ClosedRecord[]): void
export function dropClosed(wt: string, version: string, ids: readonly string[]): void
export function clearClosed(wt: string, version: string): void
export function closedRecord(fields: {
  id: string
  note?: string
  rung?: string | null
  nothing?: boolean
  testsFailing?: string | null
  madeIn?: string | null
  auto?: string | null
  files?: number
  with?: string | null
}): ClosedRecord
export function closedTrailers(records: readonly ClosedRecord[]): string[]
export function closedLine(record: ClosedRecord): string
export function closedOf(trailers: Record<string, string[]> | undefined): Record<string, ClosedRecord>
export function pendingCommit(records: readonly ClosedRecord[]): PendingCommit | null
export function foldClosed(message: string, records: readonly ClosedRecord[]): string
export function commitCarrying<T>(
  wt: string,
  version: string,
  message: string,
  commit: (message: string) => T
): T
export function applyClosed(state: ReplantState, records: readonly ClosedRecord[]): string[]
